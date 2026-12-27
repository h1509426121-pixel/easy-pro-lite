"""Restore through the actual file picker, then register/login, no real traffic.
An imported document with even the same guest profile ID cannot be silently
claimed. Reuse the account transport fixture and check complete source bytes."""
from pathlib import Path
fixture=Path(__file__).with_name('ux-account-sync-v4-browser.py')
exec(compile(fixture.read_text().split('\ntry:\n    with sync_playwright() as pw:')[0],str(fixture),'exec'))
from tempfile import TemporaryDirectory
base_fulfill=fulfill
def fulfill(route):
    if route.request.method=='POST' and route.request.url.endswith('/easy_stage2_buddy_capability'):
        return route.fulfill(status=404,json={'code':'PGRST202','message':'RPC unavailable'},headers=headers)
    return base_fulfill(route)

def button(p,name):return p.get_by_role('button',name=name,exact=True)
def backup_settings(p):
    button(p,'设置').click()
    p.get_by_role('button',name='账号与备份',exact=False).click()
def logout(p):
    backup_settings(p)
    p.get_by_text('我的账号',exact=True).click()
    button(p,'退出登录').click()
    expect(button(p,'设置')).to_be_visible(timeout=30000)

def restored_guest(browser,register):
    ctx,p=context_page(browser,375,'light')
    try:
        p.goto(URL);expect(button(p,'设置')).to_be_visible()
        origin=doc(p,GUEST)
        assert origin and origin['profileId']
        source=doc(p,DB)
        pid=source['profiles'][0]['id']
        source['profiles'][0]['name']=NAME
        # Same ID, same nickname: still an imported file, NOT proof.
        source['sets']=[{'id':'file-' + str(uuid.uuid4()),'profileId':pid,'day':'2026-12-27','movementId':'preset:bench-press','movementName':'平板杠铃卧推','equipmentId':'eq-29','mode':'total','weight':43,'reps':7,'perSide':False,'note':'synthetic file','createdAt':'2026-12-27T03:00:00Z','updatedAt':'2026-12-27T03:00:00Z'}]
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'fixture.json';path.write_text(json.dumps(source,ensure_ascii=False))
            backup_settings(p)
            p.locator('input[type=file]').set_input_files(str(path))
            expect(p.get_by_text('恢复前请确认',exact=True)).to_be_visible()
            button(p,'确认替换本机数据').click()
            expect(p.get_by_role('dialog',name='设置')).to_have_count(0)
        restored=raw(p,DB);assert doc(p,DB)['sets']==source['sets'];assert raw(p,GUEST) is None
        backup_settings(p);p.get_by_text('登录账号',exact=True).click()
        expect(p.locator('.settings-auth-form')).to_contain_text('本机旧记录不会自动转入账号')
        if register:button(p,'没有账号？注册').click()
        enter_credentials(p,NAME,PASSWORD)
        button(p,'注册' if register else '登录').click()
        expect(p.get_by_role('heading',name='进入个人账号？')).to_be_visible(timeout=30000)
        expect(p.get_by_text('本机记录保留。',exact=False)).to_contain_text('退出登录后仍可继续本机训练')
        assert raw(p,DB)==restored and cloud_sets()=={}
        with p.expect_download() as info:button(p,'先导出本机备份').click()
        exported=Path(info.value.path())
        assert info.value.suggested_filename=='easy-pro-local-training-backup.json'
        assert json.loads(exported.read_text())['sets']==source['sets']
        # Cancel before entering account; local data must survive even after authorization.
        button(p,'返回本机训练').click();expect(button(p,'设置')).to_be_visible(timeout=30000)
        assert raw(p,DB)==restored and cloud_sets()=={}
        backup_settings(p);p.get_by_text('登录账号',exact=True).click()
        enter_credentials(p,NAME,PASSWORD);button(p,'登录').click()
        expect(p.get_by_role('heading',name='进入个人账号？')).to_be_visible(timeout=30000)
        button(p,'进入账号').click()
        expect(button(p,'设置')).to_be_visible(timeout=30000)
        assert doc(p,scoped())['sets']==[] and cloud_sets()=={} and raw(p,DB)==restored
        p.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
        logout(p);assert raw(p,DB)==restored and cloud_sets()=={}
        print('PASS restored file', 'registration' if register else 'login', 'source unchanged, real local export, cancel and logout retain record, not auto claimed',flush=True)
    finally:ctx.close()
try:
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
        restored_guest(browser,True)
        restored_guest(browser,False)
        assert not unknown and not page_errors,(unknown,page_errors)
        browser.close()
finally:server.shutdown();server.server_close()
