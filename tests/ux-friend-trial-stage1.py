"""Stage 1 acceptance. All non-loopback traffic intercepted by prior V4 fixture.

Use TRIAL_DIST to point at the immutable recovered deployment, otherwise dist/.
No backend traffic leaves the fixture. Account IDs and credentials are synthetic.
"""
from pathlib import Path
from os import environ
from datetime import datetime, timedelta, timezone
from playwright.sync_api import expect,sync_playwright

HERE=Path(__file__).resolve().parent
previous=HERE/'ux-account-sync-v4-browser.py'
f={'__file__':str(previous),'__name__':'stage1_synthetic_fixture'}
fixture=previous.read_text().split('\ndef main(browser):',1)[0].replace(
    "directory=str(ROOT / 'dist')","directory=str(Path(environ.get('TRIAL_DIST', ROOT / 'dist')).resolve())")
exec(compile(fixture,str(previous),'exec'),f)
URL=f['URL'];DB=f['DB'];GUEST=f['GUEST']
ctx_page=f['context_page'];original_fulfill=f['fulfill']
fault={'drop_next_ack':False,'observed':0}
capability_calls=[]
screens=Path(environ.get('STAGE1_SCREENSHOTS','/tmp/easypro-stage1-recovered-evidence'));screens.mkdir(parents=True,exist_ok=True)

class DropAckRoute:
    def __init__(self,route):self._route=route;self.request=route.request
    def fulfill(self,**kw):
        if kw.get('status')==200 and kw.get('json',{}).get('status')=='applied':
            fault['drop_next_ack']=False;fault['observed']+=1
            return self._route.abort('failed')
        return self._route.fulfill(**kw)

def fulfill(route):
    if route.request.url.startswith(URL):return route.continue_()
    if route.request.method=='POST' and route.request.url.endswith('/easy_stage2_buddy_capability'):
        # Current old backend has no new Stage 2 RPC. Explicitly emulate that
        # known unsupported capability, not an unknown/unreviewed endpoint.
        assert route.request.headers.get('authorization')=='Bearer test-access-'+f['A']
        capability_calls.append(True)
        return route.fulfill(status=404,json={'code':'PGRST202','message':'RPC unavailable'},headers=f['headers'])
    if fault['drop_next_ack'] and route.request.method=='POST' and route.request.url.endswith('/easy_v4_lite_sync_push'):
        return original_fulfill(DropAckRoute(route))
    return original_fulfill(route)
f['fulfill']=fulfill

def btn(page,name):return page.get_by_role('button',name=name,exact=True)
def raw(p,k=DB):return f['raw'](p,k)
def local(p,k=DB):return f['doc'](p,k)
def sets(p,k=DB):return {r['id']:r for r in local(p,k)['sets']}
def wait_count(p,n,k=DB):
    p.wait_for_function('([k,n])=>JSON.parse(localStorage.getItem(k))?.sets.length===n',arg=[k,n])
def check_today_page(p):
    v=p.evaluate("""()=>{
      const a=document.querySelector('.page'),b=document.querySelector('[data-screen=today]');
      return {scroll:a.scrollLeft,dx:b.getBoundingClientRect().x-a.getBoundingClientRect().x}
    }""")
    assert v['scroll']==0 and abs(v['dx'])<=1,f'active training panel shifted: {v}'
def screenshot(p,name):
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    p.screenshot(path=str(screens/(name+'.png')),full_page=True,animations='disabled')
def no_network():
    assert not f['calls'] and not f['unknown'],(f['calls'],f['unknown'])

def select_machine_curl(p):
    btn(p,'添加动作').click()
    p.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill('器械弯举')
    p.locator('.movement-picker-body').get_by_role('button',name='器械弯举',exact=False).first.click()
def save_first(p):
    select_machine_curl(p)
    edit=p.locator('.record-set-sheet');expect(edit).to_be_visible()
    expect(edit.get_by_role('spinbutton',name='重量',exact=True)).to_be_visible()
    expect(edit.get_by_role('spinbutton',name='次数',exact=True)).to_be_visible()
    expect(edit.locator('.metric-unit').filter(has_text='总重')).to_be_visible()
    edit.locator('.more-options summary').click()
    for mode,unit in [('单侧挂片','每侧'),('每只哑铃','每只'),('重量','总重')]:
        btn(p,'计重方式').click()
        p.locator('.list-row').filter(has_text=mode).first.click()
        expect(edit.locator('.metric-unit').filter(has_text=unit)).to_be_visible()
    edit.locator('.more-options summary').click()
    screenshot(p,'02-record-first')
    edit.get_by_role('spinbutton',name='重量',exact=True).fill('20')
    edit.get_by_role('spinbutton',name='次数',exact=True).fill('10')
    edit.locator('.set-save').click();wait_count(p,1)
    first=next(iter(sets(p).values()))
    assert first['weight']==20 and first['reps']==10 and first['mode']=='total'
    assert first['movementId']=='preset:machine-curl'
    return first
def reopen_group(p):
    repeat=btn(p,'器械弯举，再记一组与刚才相同')
    expect(repeat).to_be_visible();repeat.click()
def manual_offline_group(p):
    # No active workout after finish/restore: stage two intentionally hides
    # quick-repeat; '+' starts a new record without reusing untagged context.
    btn(p,'器械弯举，记一组').click()
    edit=p.locator('.record-set-sheet')
    edit.get_by_role('spinbutton',name='重量',exact=True).fill('20')
    edit.get_by_role('spinbutton',name='次数',exact=True).fill('10')
    edit.locator('.set-save').click()
def owner_settings(p):
    btn(p,'给谁记，当前：自己').click()
    selector=p.get_by_role('dialog',name='给谁记')
    expect(selector).to_be_visible()
    assert selector.locator('.list-title').all_text_contents()==['自己']
    selector.get_by_role('button',name='关闭',exact=True).click()
    btn(p,'设置').click()
    main=p.locator('[data-settings-view=main]')
    expect(main).to_be_visible()
    assert main.locator('.list-row .list-title').all_text_contents()==['账号与备份','训练搭子','外观','帮助与反馈']
    expect(main.get_by_text(f['NAME'],exact=True)).to_be_visible()
    p.get_by_text('账号与备份',exact=True).click()
    expect(p.get_by_text('我的账号',exact=True)).to_be_visible()
    expect(p.get_by_text('导出备份文件',exact=True)).to_be_visible()
    p.get_by_text('我的账号',exact=True).click()
    expect(p.get_by_role('heading',name='我的账号',exact=True)).to_be_visible()
    expect(p.get_by_text(f['NAME'],exact=True)).to_be_visible()
    p.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
    btn(p,'设置').click()
    p.get_by_text('训练搭子',exact=True).click()
    p.get_by_text('添加训练搭子',exact=True).click()
    expect(p.get_by_text('训练搭子邀请尚未开放，本机训练照常。',exact=True)).to_be_visible()
    assert not p.get_by_label('对方账号',exact=True).count()
    assert not btn(p,'发送邀请').count() and not btn(p,'生成我的邀请码').count()
    assert capability_calls and not f['unknown']
    p.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
def entry(p):
    btn(p,'设置').click()
    p.get_by_text('账号与备份',exact=True).click()
    p.get_by_text('登录账号',exact=True).click()
def form_heading(p,register=True):
    # Approved UI01 form uses 注册账号; baseline source before UI01 used 创建你的账号.
    heading=p.get_by_role('heading',name='注册账号' if register else '登录账号',exact=True)
    expect(heading).to_be_visible()
def signup(p):
    entry(p);p.get_by_text('没有账号？注册',exact=True).click();form_heading(p)
    f['enter_credentials'](p,f['NAME'],f['PASSWORD'])
    fault['drop_next_ack']=True
    # The accepted UI template may use a labelled submit; do not depend on old copy.
    p.locator('.settings-auth-form button[type=submit]').click()
    expect(p.get_by_role('heading',name='带上本机训练记录？',exact=True)).to_be_visible(timeout=45000)
    assert not f['cloud_sets']() and f['count_rpc']('easy_v4_lite_sync_push')==0
    btn(p,'带过去').click()
def fresh_login(p):
    entry(p);form_heading(p,False)
    f['enter_credentials'](p,f['NAME'],f['PASSWORD'])
    p.locator('.settings-auth-form button[type=submit]').click()
    btn(p,'恢复账号记录').click(timeout=45000)
    expect(p.locator('[data-settings-view=backup]')).to_be_visible(timeout=45000)
    p.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()

def main(browser):
    ca,a=ctx_page(browser);cb=None
    try:
        now=datetime(2026,12,27,8,0,tzinfo=timezone.utc)
        a.clock.set_fixed_time(now)
        a.goto(URL);expect(btn(a,'添加动作')).to_be_visible();check_today_page(a);no_network()
        assert local(a)['profiles'][0]['name']=='我' and raw(a,GUEST) and local(a)['sets']==[]
        assert a.get_by_role('heading',name='注册账号',exact=True).count()==0
        screenshot(a,'01-guest-first-launch')
        first=save_first(a);check_today_page(a)
        reopen_group(a);wait_count(a,2);check_today_page(a)
        after=sets(a);second=next(v for k,v in after.items() if k!=first['id'])
        assert after[first['id']]==first
        for k in ['profileId','movementId','equipmentId','mode','weight','reps','perSide']:
            assert second.get(k)==first.get(k)
        screenshot(a,'03-repeat-and-undo')
        btn(a,'撤销').click();wait_count(a,1);check_today_page(a)
        assert sets(a)=={first['id']:first};no_network()
        print('PASS 1: no account/map prerequisite, first record, all 3 weight modes, quick repeat and undo',flush=True)

        ca.set_offline(True);a.wait_for_function('navigator.onLine===false')
        reopen_group(a);wait_count(a,2);saved_guest=sets(a)
        ca.set_offline(False);a.reload()
        expect(a.get_by_text('上次训练还没结束',exact=True)).to_have_count(0)
        after_four=now+timedelta(hours=4,milliseconds=1)
        a.clock.set_fixed_time(after_four)
        a.reload();expect(a.get_by_text('上次训练还没结束',exact=True)).to_have_count(0)
        screenshot(a,'04-reopen-unfinished')
        expect(btn(a,'继续记录')).to_have_count(0);assert sets(a)==saved_guest;no_network()
        expect(btn(a,'结束训练')).to_have_count(0);expect(a.get_by_text('注册后换手机也不丢',exact=True)).to_have_count(0)
        screenshot(a,'05-after-workout')
        assert sets(a)==saved_guest;no_network()
        print('PASS 2: offline recording preserved, session elapsed without reminder, no signup interruption',flush=True)

        source_raw=raw(a);signup(a)
        # Either a visible failure or a quick automatic receipt reconciliation
        # is valid; require the injected fault and exact preserved source in both.
        expect(a.get_by_role('heading',name='训练记录待保存',exact=True).or_(btn(a,'设置')).first).to_be_visible(timeout=45000)
        assert fault['observed']==1 and raw(a)==source_raw and sets(a)==saved_guest
        screenshot(a,'06-adoption-retry')
        retry=btn(a,'重试')
        if retry.is_visible():retry.click(timeout=5000)
        expect(btn(a,'设置')).to_be_visible(timeout=45000)
        expect(a.locator('[data-settings-view=backup]')).to_be_visible(timeout=45000)
        a.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
        expected={rid:{**r,'profileId':f['A']} for rid,r in saved_guest.items()}
        f['wait_until'](a,lambda:f['cloud_sets']()==expected,'adoption cloud equality')
        assert f['local_sets'](a)==expected
        print('PASS 3: real synthetic lost write ACK, exact guest bytes retained, stable record IDs and owner rewrite',flush=True)

        cb,b=ctx_page(browser,430,'dark');b.clock.set_fixed_time(after_four);b.goto(URL);fresh_login(b)
        f['wait_until'](b,lambda:f['local_sets'](b)==expected,'fresh device restore')
        assert f['cloud_sets']()==expected and len(f['cloud_sets']())==2
        assert len([c for c in f['calls'] if c.get('action')=='register'])==1
        screenshot(b,'07-fresh-login-restored-dark')
        owner_settings(b);assert f['local_sets'](b)==expected
        ca.set_offline(True);cb.set_offline(True)
        a.wait_for_function('navigator.onLine===false');b.wait_for_function('navigator.onLine===false')
        manual_offline_group(a);manual_offline_group(b);scope=f['scoped']()
        wait_count(a,3,scope);wait_count(b,3,scope)
        combined={**sets(a,scope),**sets(b,scope)}
        assert len(combined)==4 and f['cloud_sets']()==expected
        ca.set_offline(False);cb.set_offline(False)
        f['wait_until'](a,lambda:f['cloud_sets']()==combined,'two-device convergence')
        f['wait_until'](a,lambda:f['local_sets'](a)==combined,'device A exact rows')
        f['wait_until'](b,lambda:f['local_sets'](b)==combined,'device B exact rows')
        print('PASS 4: fresh verified login restored exact sets; both devices offline, then exact-once merge',flush=True)
    finally:
        if cb:cb.close()
        ca.close()
    f['old_pair'](browser)
    assert not f['unknown'] and not f['page_errors'],(f['unknown'],f['page_errors'])
    print('PASS 5: legacy pair byte-for-byte, one-tap switching, reload, no account RPCs',flush=True)

if __name__=='__main__':
    try:
        with sync_playwright() as pw:
            b=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
            try:main(b)
            finally:b.close()
    finally:f['server'].shutdown();f['server'].server_close()
