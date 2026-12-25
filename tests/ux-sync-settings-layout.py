"""Synthetic mobile sync settings UX at actual build. CHROMIUM_PATH available.
Set SYNC_UI_SCREENSHOTS for screenshot output; external fetch is intercepted.
"""
from pathlib import Path
from os import environ
import unittest
import runpy
from playwright.sync_api import expect
fixture=runpy.run_path(str(Path(__file__).with_name("ux-sync-privacy-ui.py")))["TestSyncPrivacy"]

class SyncSettingsLayout(unittest.TestCase):
    setUpClass=fixture.__dict__["setUpClass"]
    tearDownClass=fixture.__dict__["tearDownClass"]
    setUp=fixture.setUp
    tearDown=fixture.tearDown
    open_sync=fixture.open_sync
    advanced=fixture.advanced
    no_rpc=fixture.no_rpc

    def shared(self):
        p=self.page
        self.advanced()
        p.get_by_role("button",name="加入原共享空间").click()
        confirm=p.get_by_role("group",name="确认同步范围")
        confirm.get_by_role("button",name="确认合并并同步").click()
        p.wait_for_function("window.fixtureRpcCalls>0")
        expect(p.get_by_text("当前使用旧共享空间",exact=False)).to_be_visible()

    def scope(self):
        return self.page.evaluate("""()=>{
          const state=JSON.parse(localStorage.getItem('easy-pro-cloud-v1')||'{}');
          return [state.endpoint,state.anonKey,state.roomKey,state.offline]
        }""")

    def test_shared_primary_has_clear_actions_and_switch_remains_explicit(self):
        p=self.page
        self.open_sync();self.shared()
        # Once joined, developer fields must collapse and primary actions stay visible.
        expect(p.get_by_label("同步地址")).not_to_be_visible()
        expect(p.get_by_label("公开客户端密钥")).not_to_be_visible()
        expect(p.get_by_text("其他使用者可能读取或修改",exact=False)).to_be_visible()
        expect(p.get_by_role("button",name="立即同步",exact=True)).to_have_count(1)
        switch=p.get_by_role("button",name="切换个人同步",exact=True)
        expect(switch).to_be_visible()
        expect(p.get_by_role("button",name="关闭同步",exact=False)).to_be_visible()
        old_scope=self.scope()
        p.wait_for_timeout(250)
        calls=p.evaluate("window.fixtureRpcCalls")
        switch.click()
        phrase=p.get_by_label("个人同步口令")
        expect(phrase).to_be_visible()
        phrase.fill("synthetic private phrase, never a real credential")
        expect(p.get_by_label("同步地址")).not_to_be_visible()
        p.get_by_role("button",name="用个人口令同步").click()
        confirm=p.get_by_role("group",name="确认同步范围")
        expect(confirm).to_contain_text("知道同一口令的人")
        expect(confirm).to_contain_text("合并")
        self.assertEqual(self.scope(),old_scope)
        self.assertEqual(p.evaluate("window.fixtureRpcCalls"),calls)
        confirm.get_by_role("button",name="取消",exact=True).click()
        expect(confirm).to_have_count(0)
        self.assertEqual(self.scope(),old_scope)
        self.assertEqual(p.evaluate("window.fixtureRpcCalls"),calls)
        data=p.evaluate("localStorage.getItem('easy-pro-store-v1')")
        p.get_by_role("button",name="关闭同步",exact=False).click()
        p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).offline===true")
        self.assertEqual(p.evaluate("localStorage.getItem('easy-pro-store-v1')"),data)
        expect(p.get_by_role("button",name="用个人口令同步")).to_be_visible()

    def layout_matrix(self,state,actions):
        p=self.page
        screens=environ.get("SYNC_UI_SCREENSHOTS")
        for width,height in [(320,760),(375,812),(430,932)]:
            for theme in ("light","dark"):
                p.set_viewport_size({"width":width,"height":height})
                p.emulate_media(color_scheme=theme)
                p.wait_for_function("(theme)=>document.documentElement.dataset.theme===theme",arg=theme)
                p.wait_for_timeout(200)
                body=p.locator(".drawer-body")
                actual=body.evaluate("""el=>({width:el.clientWidth,scroll:el.scrollWidth})""")
                self.assertLessEqual(actual["scroll"],actual["width"]+1,(state,width,theme,actual))
                for action in actions:
                    expect(action).to_be_visible()
                    bounds=action.bounding_box()
                    self.assertGreaterEqual(bounds["x"],0)
                    self.assertLessEqual(bounds["x"]+bounds["width"],width+1)
                    self.assertGreaterEqual(bounds["height"],44)
                expect(p.get_by_label("同步地址")).not_to_be_visible()
                expect(p.get_by_label("公开客户端密钥")).not_to_be_visible()
                if screens:
                    Path(screens).mkdir(parents=True,exist_ok=True)
                    p.screenshot(path=str(Path(screens)/f"{state}-{width}-{theme}.png"))

    def test_six_mobile_sizes_modes_are_simple_and_do_not_clip(self):
        p=self.page
        self.open_sync()
        expect(p.get_by_text("仅本机",exact=True)).to_be_visible()
        self.layout_matrix("local",[p.get_by_role("button",name="用个人口令同步")])
        self.no_rpc()
        self.shared()
        self.layout_matrix("shared",[p.get_by_role("button",name="立即同步",exact=True),
                                     p.get_by_role("button",name="切换个人同步",exact=True),
                                     p.get_by_role("button",name="关闭同步",exact=False)])
        p.get_by_role("button",name="切换个人同步",exact=True).click()
        self.layout_matrix("switch",[p.get_by_role("button",name="用个人口令同步")])
        expect(p.get_by_role("group",name="确认同步范围")).to_have_count(0)

del fixture
if __name__=="__main__":unittest.main()
