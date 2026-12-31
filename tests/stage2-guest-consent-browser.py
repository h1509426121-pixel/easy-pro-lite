"""Actual app and synthetic V4 backend; explicit guest consent on both register/login."""
import runpy
from pathlib import Path
from os import environ
from playwright.sync_api import sync_playwright,expect
base=runpy.run_path(str(Path(__file__).with_name('ux-friend-trial-stage1.py')))
f=base['f']; btn=base['btn']; rows=base['sets']; raw=base['raw']; scope=f['scoped']()
contexts=[]
def guest(browser):
    c,p=base['ctx_page'](browser);contexts.append(c);p.goto(base['URL'])
    first=base['save_first'](p)
    return p,first,raw(p)
def credentials(p,register):
    if register:
        btn(p,'设置').click();p.get_by_text('账号与备份',exact=True).click();p.get_by_text('登录账号',exact=True).click()
        p.get_by_text('没有账号？注册',exact=True).click()
    else:base['entry'](p)
    base['form_heading'](p,register)
    f['enter_credentials'](p,f['NAME'],f['PASSWORD'])
    p.locator('.settings-auth-form button[type=submit]').click()
def review(p,source,choice,expected_before):
    expect(p.get_by_role('heading',name='带上本机训练记录？',exact=True)).to_be_visible(timeout=45000)
    assert raw(p)==source and f['cloud_sets']()==expected_before
    btn(p,choice).click()
    expect(btn(p,'设置')).to_be_visible(timeout=45000)
    view=p.locator('[data-settings-view=buddies], [data-settings-view=backup]')
    expect(view).to_be_visible(timeout=45000)
    if view.get_attribute('data-settings-view')=='buddies':
        expect(view.get_by_text('训练搭子邀请尚未开放，本机训练照常。',exact=True)).to_be_visible()
    p.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
def logout(p):
    btn(p,'设置').click();p.get_by_text('账号与备份',exact=True).click()
    backup=p.locator('[data-settings-view=backup]')
    expect(backup).to_be_visible()
    # The preflight exercises both the previous account drawer and the current
    # simplified drawer. Assert the correct route in each before actual logout.
    if backup.get_attribute('data-simple-sharing')=='true':
        expect(backup.get_by_text('我的账号',exact=True)).to_have_count(0)
        expect(btn(backup,'退出登录')).to_be_visible()
    else:
        account=backup.get_by_text('我的账号',exact=True)
        expect(account).to_be_visible()
        expect(btn(backup,'退出登录')).to_have_count(0)
        account.click()
        expect(p.get_by_role('heading',name='我的账号',exact=True)).to_be_visible()
        expect(btn(p.locator('[data-settings-view=profiles]'),'退出登录')).to_be_visible()
    btn(p,'退出登录').click()
    expect(btn(p,'退出登录')).to_have_count(0,timeout=45000)
    expect(btn(p,'设置')).to_be_visible(timeout=45000)
def restore(p,expected,source=None):
    base['entry'](p)
    login_link=p.get_by_text('已有账号？登录',exact=True)
    if login_link.is_visible():login_link.click()
    base['form_heading'](p,False);f['enter_credentials'](p,f['NAME'],f['PASSWORD'])
    p.locator('.settings-auth-form button[type=submit]').click()
    # Existing archive already has a scoped account document, so may return
    # directly; independent fresh contexts show explicit restore.
    restore_btn=btn(p,'恢复账号记录')
    expect(p.get_by_role('heading',name='进入已有账号？',exact=True).or_(btn(p,'设置'))).to_be_visible(timeout=45000)
    if restore_btn.is_visible():restore_btn.click(timeout=45000)
    f['wait_until'](p,lambda:f['local_sets'](p)==expected,'restored account exact rows')
    expect(p.locator('[data-settings-view=backup]')).to_be_visible(timeout=45000)
    p.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
    if source is not None:assert raw(p)==source
def assert_exact(p,expected,source):
    f['wait_until'](p,lambda:f['local_sets'](p)==expected,'local account rows')
    f['wait_until'](p,lambda:f['cloud_sets']()==expected,'cloud exact rows')
    assert raw(p)==source
def main(browser):
    p,declined,source=guest(browser);credentials(p,True)
    review(p,source,'暂不合并',{})
    assert_exact(p,{},source)
    # Account's own data distinct from declined local guest.
    base['select_machine_curl'](p)
    sheet=p.locator('.record-set-sheet')
    sheet.get_by_role('spinbutton',name='重量',exact=True).fill('20')
    sheet.get_by_role('spinbutton',name='次数',exact=True).fill('10')
    sheet.locator('.set-save').click();base['wait_count'](p,1,scope)
    own=next(iter(rows(p,scope).values()));expected={own['id']:own}
    assert own['profileId']==f['A'] and own['id']!=declined['id']
    assert_exact(p,expected,source)
    logout(p);assert raw(p)==source
    restore(p,expected,source)
    print('PASS register no: no guest data uploaded; account own record and retained local archive independently restored after logout/login',flush=True)

    q,new,source2=guest(browser);credentials(q,False)
    review(q,source2,'带过去',expected)
    merged={**expected,new['id']:{**new,'profileId':f['A']}}
    assert_exact(q,merged,source2)
    q.reload();expect(btn(q,'设置')).to_be_visible(timeout=45000)
    assert_exact(q,merged,source2)
    assert len(merged)==2 and declined['id'] not in merged
    print('PASS login yes: additive merge retains both exact IDs and all fields, no repeat on reload',flush=True)

    r,refused,source3=guest(browser);credentials(r,False)
    review(r,source3,'暂不合并',merged)
    assert_exact(r,merged,source3)
    logout(r);assert raw(r)==source3
    restore(r,merged,source3)
    assert refused['id'] not in f['cloud_sets']() and declined['id'] not in f['cloud_sets']()
    assert len([x for x in f['calls'] if x.get('action')=='register'])==1
    assert not f['unknown'] and not f['page_errors']
    print('PASS login no: cloud unchanged, local archive exact retained, later login restores account only (not auto merge)',flush=True)
try:
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
        try:main(b)
        finally:
            for c in contexts:c.close()
            b.close()
finally:f['server'].shutdown();f['server'].server_close()
