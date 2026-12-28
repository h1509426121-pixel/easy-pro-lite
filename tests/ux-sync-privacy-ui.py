"""Build with npm run build, run CHROMIUM_PATH=... python tests/ux-sync-privacy-ui.py.
All RPC calls are synthetic browser-local responses; all other nonlocal requests blocked.
The previously supported room-activation UI is intentionally retired in v1.0.50.
"""
from importlib.util import spec_from_file_location, module_from_spec
from pathlib import Path
import unittest
import json
from playwright.sync_api import expect
from ux_first_launch import complete_first_launch, seed_legacy, DB_KEY

spec = spec_from_file_location('shell_fixture', Path(__file__).with_name('fix-shell-ui.test.py'))
fixture = module_from_spec(spec); spec.loader.exec_module(fixture)
CLOUD='easy-pro-cloud-v1'
LEGACY={'endpoint':'https://fixture.invalid','anonKey':'synthetic-publishable','roomKey':'synthetic-existing-room','cursor':1,'lastPushAt':'2026-12-01T00:00:00Z','stamps':{}}

class TestSyncPrivacy(unittest.TestCase):
    setUpClass=classmethod(fixture.TestShell.setUpClass.__func__)
    tearDownClass=classmethod(fixture.TestShell.tearDownClass.__func__)
    tearDown=fixture.TestShell.tearDown
    def setUp(self):
        fixture.TestShell.setUp(self)
        self.page.set_viewport_size({'width':360,'height':820})
        self.page.set_default_timeout(3500)
        self.page.add_init_script("""(() => {
            window.fixtureRpcCalls=0;
            const original=window.fetch.bind(window);
            window.fetch=async (url,opts={}) => {
                if(!String(url).startsWith('https://fixture.invalid/rest/v1/rpc/')) return original(url,opts);
                window.fixtureRpcCalls++;
                const body=JSON.parse(opts.body);
                return {ok:true,json:async()=>String(url).endsWith('_pull')?[]:{applied:body.p_items.length,kept:0}};
            }
        })()""")
    def start_local(self):
        self.page.goto(self.url);complete_first_launch(self.page)
    def start_legacy(self, config=LEGACY):
        p=self.page;seed_legacy(p)
        raw=json.dumps(config,separators=(',',':'))
        p.add_init_script("""if(location.hostname==='127.0.0.1'&&localStorage.getItem('%s')===null)localStorage.setItem('%s',%s);""" % (CLOUD,CLOUD,json.dumps(raw)))
        p.goto(self.url);expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
    def open_settings(self): self.page.get_by_role('button',name='设置',exact=True).click()
    def open_sync(self):
        self.open_settings();self.page.get_by_role('button',name='数据与同步',exact=False).click()
    def no_rpc(self): self.assertEqual(0,self.page.evaluate('window.fixtureRpcCalls'))
    def retired_controls_absent(self):
        p=self.page
        for text in ['加入原共享空间','用个人口令同步','切换个人同步','高级设置']:
            expect(p.get_by_text(text,exact=True)).to_have_count(0)
        for label in ['个人同步口令','同步地址','公开客户端密钥']:
            expect(p.get_by_label(label,exact=True)).to_have_count(0)
        expect(p.get_by_role('group',name='确认同步范围')).to_have_count(0)
    def test_new_guest_never_offers_old_room_or_passphrase(self):
        self.start_local();self.open_settings();p=self.page
        expect(p.get_by_role('button',name='数据与同步',exact=False)).to_have_count(0)
        p.get_by_role('button',name='账号与备份',exact=False).click()
        expect(p.get_by_role('heading',name='账号与备份')).to_be_visible()
        expect(p.get_by_role('button',name='导出备份')).to_be_visible()
        self.retired_controls_absent();self.no_rpc()
        self.assertTrue(p.evaluate("!JSON.parse(localStorage.getItem('easy-pro-cloud-v1')||'{}').roomKey"))
    def test_active_legacy_retains_sync_until_explicit_stop(self):
        self.start_legacy();p=self.page
        p.wait_for_function('window.fixtureRpcCalls>0')
        before=p.evaluate('k=>localStorage.getItem(k)',DB_KEY)
        self.open_sync()
        self.retired_controls_absent()
        expect(p.locator('.sync-settings-state')).to_have_text('已同步')
        expect(p.get_by_role('button',name='导出备份',exact=True)).to_have_count(0)
        expect(p.get_by_role('button',name='关闭同步',exact=False)).to_be_visible()
        p.get_by_role('button',name='返回',exact=True).click()
        p.get_by_role('button',name='账号与备份',exact=False).click()
        expect(p.get_by_role('button',name='导出备份',exact=False)).to_be_visible()
        p.get_by_role('button',name='返回',exact=True).click()
        p.get_by_role('button',name='数据与同步',exact=False).click()
        self.assertEqual(p.evaluate('k=>JSON.parse(localStorage.getItem(k)).roomKey',CLOUD),LEGACY['roomKey'])
        p.reload();expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible();self.open_sync()
        p.wait_for_function('window.fixtureRpcCalls>0')
        self.assertEqual(p.evaluate('k=>JSON.parse(localStorage.getItem(k)).roomKey',CLOUD),LEGACY['roomKey'])
        p.get_by_role('button',name='关闭同步',exact=True).click()
        expect(p.get_by_role('group',name='确认关闭同步')).to_be_visible()
        self.assertEqual(p.evaluate('k=>JSON.parse(localStorage.getItem(k)).roomKey',CLOUD),LEGACY['roomKey'])
        p.get_by_role('button',name='取消',exact=True).click()
        expect(p.get_by_role('group',name='确认关闭同步')).to_have_count(0)
        p.get_by_role('button',name='关闭同步',exact=True).click()
        p.get_by_role('button',name='确认关闭',exact=True).click()
        p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).offline===true")
        self.assertEqual(p.evaluate('k=>localStorage.getItem(k)',DB_KEY),before)
        # Closing sync returns to main settings, or user can explicitly go back.
        if p.get_by_role('heading',name='数据与同步',exact=True).is_visible():
            p.get_by_role('button',name='返回',exact=True).click()
        expect(p.get_by_role('button',name='数据与同步',exact=False)).to_have_count(0)
        expect(p.get_by_role('button',name='账号与备份',exact=False)).to_be_visible()
        self.retired_controls_absent()
    def test_legacy_invalid_settings_not_reflected_and_not_replaced(self):
        invalid={'endpoint':'https://synthetic-user:synthetic-password@unsafe.invalid','anonKey':'sb_secret_synthetic-not-real','roomKey':'synthetic-room','cursor':5,'lastPushAt':'','stamps':{}}
        self.start_legacy(invalid);self.open_sync();p=self.page
        self.no_rpc();self.retired_controls_absent()
        expect(p.get_by_role('button',name='导出备份',exact=True)).to_be_visible()
        self.assertFalse(p.evaluate("document.body.textContent.includes('synthetic-password')||document.body.textContent.includes('sb_secret_synthetic-not-real')"))
        self.assertEqual(p.evaluate('k=>JSON.parse(localStorage.getItem(k))',CLOUD),invalid)
    def test_unconfigured_legacy_cannot_reconnect_old_room(self):
        self.start_legacy({'roomKey':'','offline':True});self.open_settings();p=self.page
        expect(p.get_by_role('button',name='数据与同步',exact=False)).to_have_count(0)
        p.get_by_role('button',name='账号与备份',exact=False).click();self.retired_controls_absent();self.no_rpc()

if __name__=='__main__': unittest.main()
