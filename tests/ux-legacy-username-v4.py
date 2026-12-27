"""Real V4 built app, isolated fixture, shared/local old profiles, API username registration.
Loads synthetic transport definitions only (not the original test's execution).
"""
from pathlib import Path
fixture=Path(__file__).with_name('ux-account-sync-v4-browser.py')
exec(compile(fixture.read_text().split('\ntry:\n    with sync_playwright() as pw:')[0],str(fixture),'exec'))
ROOM='easy-pro-cloud-v1'
base_fulfill=fulfill
def fulfill(route):
    if route.request.method=='POST' and route.request.url.endswith('/easy_stage2_buddy_capability'):
        return route.fulfill(status=404,json={'code':'PGRST202','message':'RPC unavailable'},headers=headers)
    return base_fulfill(route)
def close_return(p,view):
    expect(p.locator('[data-settings-view='+view+']')).to_be_visible(timeout=30000)
    p.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
    expect(p.get_by_role('button',name='给谁记，当前：自己',exact=True).or_(p.get_by_role('button',name=f'我的账号：{NAME}',exact=True))).to_be_visible(timeout=30000)
def logout_current(p):
    p.get_by_role('button',name='设置',exact=True).click()
    p.get_by_text('账号与备份',exact=True).click()
    p.get_by_text('我的账号',exact=True).click()
    p.get_by_role('button',name='退出登录').click()

cloud={'endpoint':'https://legacy.test.invalid','anonKey':'synthetic-public','roomKey':'a'*64,'cursor':0,'stamps':{},'lastPushAt':''}
def test(browser,shared):
    global registered,revision
    registered=False;revision=0;history.clear();receipts.clear();calls.clear();unknown.clear()
    ctx, p=context_page(browser)
    ctx.route('https://legacy.test.invalid/**',lambda r:r.abort())
    old=legacy_document('甲')
    old['profiles'].append({'id':'synthetic-legacy-b','name':'乙'})
    old['sets']=[{'id':'legacy-private-test','createdAt':'2026-12-23T08:00:00.000Z','updatedAt':'2026-12-23T08:00:00.000Z','profileId':old['profiles'][0]['id'],'day':'2026-12-23','movementId':'preset:machine-curl','movementName':'器械弯举','equipmentId':'eq-07','mode':'total','weight':17,'reps':8,'perSide':False,'note':'synthetic'}]
    try:
        seed_legacy(p,old)
        if shared:p.add_init_script('if(!localStorage.getItem('+json.dumps(ROOM)+'))localStorage.setItem('+json.dumps(ROOM)+','+json.dumps(json.dumps(cloud))+')')
        p.goto(URL)
        expect(p.get_by_role('button',name='切换训练人，当前：甲')).to_be_visible()
        original=raw(p, DB); old_cloud=raw(p,ROOM)
        p.get_by_role('button',name='设置',exact=True).click()
        p.get_by_role('button',name='训练搭子',exact=False).click()
        p.get_by_role('button',name='添加搭子',exact=False).click()
        evidence=environ.get('SETTINGS_160_EVIDENCE')
        if evidence:
            out=Path(evidence);out.mkdir(parents=True,exist_ok=True)
            if shared:p.screenshot(path=str(out/'buddy-shared-choice.png'),animations='disabled')
        if shared:
            assert raw(p,ROOM)==old_cloud and raw(p,DB)==original and not calls
            expect(p.get_by_text('暂不能添加新搭子',exact=True)).to_be_visible()
            expect(p.get_by_role('button',name='改用个人账号',exact=False)).to_have_count(0)
            assert raw(p,ROOM)==old_cloud and not calls and raw(p,DB)==original
            # An explicit, separate synchronization-management action remains
            # available for owners who really want to stop their old room.
            p.get_by_role('button',name='查看同步设置',exact=True).click()
            p.get_by_role('button',name='关闭同步',exact=True).click()
            p.get_by_role('button',name='取消',exact=True).click()
            assert raw(p,ROOM)==old_cloud and raw(p,DB)==original
            p.get_by_role('button',name='关闭同步',exact=True).click()
            p.get_by_role('button',name='确认关闭',exact=True).click()
            assert doc(p,ROOM)['roomKey']==''
            p.get_by_role('button',name='返回',exact=True).click()
            p.get_by_role('button',name='训练搭子',exact=False).click()
            p.get_by_role('button',name='添加搭子',exact=False).click()
        expect(p.get_by_label('账号名',exact=True)).to_have_attribute('placeholder','输入账号名')
        assert not calls and raw(p,DB)==original
        if evidence and not shared:p.screenshot(path=str(out/'buddy-username-login.png'),animations='disabled')
        p.get_by_role('button',name='没有账号？注册').click()
        p.get_by_label('账号名',exact=True).fill('12345678901')
        p.get_by_label('密码',exact=True).fill(PASSWORD)
        expect(p.get_by_role('button',name='注册')).to_be_disabled()
        p.get_by_label('账号名',exact=True).fill(NAME)
        p.get_by_role('button',name='注册').click()
        expect(p.get_by_role('heading',name='进入个人账号？')).to_be_visible()
        assert registered and raw(p,DB)==original and not count_rpc('easy_v4_lite_sync_push')
        p.get_by_role('button',name='进入账号',exact=True).click()
        close_return(p,'buddies')
        assert raw(p,DB)==original and doc(p,scoped())['sets']==[] and cloud_sets()=={}
        logout_current(p)
        expect(p.get_by_role('button',name='切换训练人，当前：甲')).to_be_visible()
        assert raw(p,DB)==original and raw(p,SESSION) is None
        p.get_by_role('button',name='切换训练人，当前：甲').click()
        expect(p.get_by_role('button',name='切换训练人，当前：乙')).to_be_visible()
        assert raw(p,DB)==original and not unknown and not page_errors,(unknown,page_errors)
        push_count=count_rpc('easy_v4_lite_sync_push')
        scoped_original=raw(p,scoped())
        def login_and_check():
            assert raw(p,DB)==original and raw(p,scoped())==scoped_original
            assert count_rpc('easy_v4_lite_sync_push')==push_count and cloud_sets()=={}
        p.get_by_role('button',name='设置',exact=True).click()
        p.get_by_role('button',name='训练搭子',exact=False).click()
        p.get_by_role('button',name='添加搭子',exact=False).click()
        expect(p.get_by_label('账号名',exact=True)).to_have_attribute('placeholder','输入账号名')
        p.get_by_label('账号名',exact=True).fill(NAME)
        p.get_by_label('密码',exact=True).fill(PASSWORD)
        p.get_by_role('button',name='登录').click()
        close_return(p,'buddies')
        login_and_check()
        logout_current(p)
        expect(p.get_by_role('button',name='切换训练人，当前：乙')).to_be_visible()
        p.get_by_role('button',name='设置',exact=True).click()
        p.get_by_role('button',name='账号与备份',exact=False).click()
        p.get_by_role('button',name='登录账号',exact=False).click()
        expect(p.get_by_placeholder('输入账号名')).to_be_visible()
        p.get_by_placeholder('输入账号名').fill(NAME)
        p.locator('input[type=password]').fill(PASSWORD)
        p.get_by_role('button',name='登录').click()
        close_return(p,'backup')
        login_and_check()
        assert not unknown and not page_errors,(unknown,page_errors)
        print('PASS', 'shared' if shared else 'local', 'username registration, numeric registration rejected, explicit transition, no legacy upload, logout restores two profiles, username relogin and backup username login preserve bytes',flush=True)
    finally:ctx.close()
try:
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
        for shared in (False,True):test(browser,shared)
        browser.close()
finally:server.shutdown();server.server_close()
