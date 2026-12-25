"""Build with npm run build, run CHROMIUM_PATH=... python tests/ux-sync-privacy-ui.py.
All RPC calls are synthetic browser-local responses; all other nonlocal requests blocked.
"""
from importlib.util import spec_from_file_location, module_from_spec
from pathlib import Path
import unittest
from playwright.sync_api import expect

spec = spec_from_file_location("shell_fixture", Path(__file__).with_name("fix-shell-ui.test.py"))
fixture = module_from_spec(spec)
spec.loader.exec_module(fixture)

class TestSyncPrivacy(unittest.TestCase):
    setUpClass = classmethod(fixture.TestShell.setUpClass.__func__)
    tearDownClass = classmethod(fixture.TestShell.tearDownClass.__func__)
    tearDown = fixture.TestShell.tearDown
    def setUp(self):
        fixture.TestShell.setUp(self)
        self.page.set_viewport_size({"width": 360, "height": 820})
        self.page.set_default_timeout(3500)
        self.page.add_init_script("""(() => {
            window.fixtureRpcCalls=0
            const original=window.fetch.bind(window)
            window.fetch=async (url,opts={}) => {
                if(!String(url).includes('/rest/v1/rpc/')) return original(url,opts)
                window.fixtureRpcCalls++
                const body=JSON.parse(opts.body)
                return {ok:true,json:async()=>String(url).endsWith('_pull')?[]:{applied:body.p_items.length,kept:0}}
            }
        })()""")
        self.page.goto(self.url)
        expect(self.page.get_by_role("button", name="设置", exact=True)).to_be_visible()
    def open_sync(self):
        self.page.get_by_role("button",name="设置",exact=True).click()
        self.page.get_by_role("button",name="数据与同步",exact=False).click()
    def no_rpc(self):
        self.assertEqual(0,self.page.evaluate("window.fixtureRpcCalls"))
    def no_confirmation(self):
        expect(self.page.get_by_role("group",name="确认同步范围")).to_have_count(0)
    def advanced(self):
        self.page.get_by_text("高级设置",exact=True).click()

    def test_initial_primary_connection_uses_private_phrase_and_needs_consent(self):
        p=self.page
        self.open_sync()
        personal=p.get_by_role("button",name="用个人口令同步")
        expect(personal).to_be_visible()
        expect(p.get_by_role("button",name="加入原共享空间")).not_to_be_visible()
        p.get_by_label("个人同步口令").fill("a unique synthetic private phrase long enough")
        personal.click()
        confirm=p.get_by_role("group",name="确认同步范围")
        expect(confirm).to_contain_text("知道同一口令的人")
        self.no_rpc()
        self.assertIsNone(p.evaluate("localStorage.getItem('easy-pro-cloud-v1')"))
        confirm.get_by_role("button",name="取消",exact=True).click()
        self.no_confirmation()
        self.no_rpc()
        personal.click()
        confirm.get_by_role("button",name="确认合并并同步").click()
        p.wait_for_function("window.fixtureRpcCalls>0")
        self.assertTrue(p.evaluate("Boolean(JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).roomKey)"))
        expect(p.get_by_text("当前使用旧共享空间",exact=False)).to_have_count(0)

    def test_old_shared_space_needs_explicit_confirmation_and_is_not_forcibly_disconnected(self):
        p=self.page
        self.open_sync()
        self.advanced()
        join=p.get_by_role("button",name="加入原共享空间")
        join.click()
        confirm=p.get_by_role("group",name="确认同步范围")
        expect(confirm).to_contain_text("旧共享空间")
        expect(confirm).to_contain_text("其他使用者可能读取或修改")
        self.no_rpc()
        confirm.get_by_role("button",name="取消",exact=True).click()
        self.no_confirmation()
        self.no_rpc()
        join.click()
        confirm.get_by_role("button",name="确认合并并同步").click()
        p.wait_for_function("window.fixtureRpcCalls>0")
        warning=p.get_by_text("当前使用旧共享空间",exact=False)
        expect(warning).to_be_visible()
        # Store only a one-way local comparison in JS, do not log configuration values.
        p.evaluate("""sessionStorage.setItem('roomCheck',JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).roomKey)""")
        p.reload()
        self.open_sync()
        expect(warning).to_be_visible()
        p.wait_for_function("window.fixtureRpcCalls>0")
        self.assertTrue(p.evaluate("""JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).roomKey===sessionStorage.getItem('roomCheck')"""))

    def test_legacy_invalid_settings_are_not_reflected_and_no_network_runs(self):
        p=self.page
        invalid={"endpoint":"https://synthetic-user:synthetic-password@unsafe.invalid","anonKey":"sb_secret_synthetic-not-real","roomKey":"synthetic-room","cursor":5,"lastPushAt":"","stamps":{}}
        p.evaluate("(v)=>localStorage.setItem('easy-pro-cloud-v1',JSON.stringify(v))",invalid)
        p.reload()
        self.open_sync()
        self.no_rpc()
        self.advanced()
        expect(p.get_by_label("同步地址")).to_have_value("")
        key=p.get_by_label('公开客户端密钥')
        expect(key).to_have_value("")
        self.assertFalse(p.evaluate("document.body.textContent.includes('synthetic-password')||document.body.textContent.includes('sb_secret_synthetic-not-real')"))
        self.assertTrue(p.evaluate("(v)=>JSON.stringify(JSON.parse(localStorage.getItem('easy-pro-cloud-v1')))===JSON.stringify(v)",invalid))

    def test_new_invalid_endpoint_and_server_secret_cannot_reach_confirmation(self):
        p=self.page
        self.open_sync()
        p.get_by_label("个人同步口令").fill("synthetic test phrase")
        self.advanced()
        p.get_by_label("同步地址").fill("http://unsafe.invalid")
        p.get_by_role("button",name="用个人口令同步").click()
        expect(p.get_by_text("同步地址须使用有效的 HTTPS 地址",exact=False)).to_be_visible()
        self.no_confirmation()
        self.no_rpc()
        p.get_by_label("同步地址").fill("https://fixture.invalid")
        p.get_by_label("公开客户端密钥").fill("sb_secret_synthetic-not-real")
        p.get_by_role("button",name="用个人口令同步").click()
        expect(p.get_by_text("不要使用服务器私密密钥",exact=False)).to_be_visible()
        self.no_confirmation()
        self.no_rpc()
        expect(p.get_by_label("公开客户端密钥")).to_have_attribute("type","password")
        expect(p.get_by_label("公开客户端密钥")).to_have_value("")
        self.assertIsNone(p.evaluate("localStorage.getItem('easy-pro-cloud-v1')"))

if __name__=="__main__":
    unittest.main()
