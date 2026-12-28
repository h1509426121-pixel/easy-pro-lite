"""Synthetic mobile sync settings UX at actual build. CHROMIUM_PATH available.
Set SYNC_UI_SCREENSHOTS for screenshot output; external fetch is intercepted.
"""
from pathlib import Path
from os import environ
import unittest
import runpy
from playwright.sync_api import expect
fixture=runpy.run_path(str(Path(__file__).with_name('ux-sync-privacy-ui.py')))['TestSyncPrivacy']

class SyncSettingsLayout(unittest.TestCase):
    setUpClass=fixture.__dict__['setUpClass'];tearDownClass=fixture.__dict__['tearDownClass']
    setUp=fixture.setUp;tearDown=fixture.tearDown
    start_local=fixture.start_local;start_legacy=fixture.start_legacy
    open_settings=fixture.open_settings;open_sync=fixture.open_sync
    retired_controls_absent=fixture.retired_controls_absent;no_rpc=fixture.no_rpc

    def layout_matrix(self,state,actions):
        p=self.page;screens=environ.get('SYNC_UI_SCREENSHOTS')
        for width,height in [(320,760),(375,812),(430,932)]:
            for theme in ('light','dark'):
                p.set_viewport_size({'width':width,'height':height});p.emulate_media(color_scheme=theme)
                p.wait_for_function('(theme)=>document.documentElement.dataset.theme===theme',arg=theme)
                p.wait_for_timeout(200)
                body=p.locator('.drawer-body')
                actual=body.evaluate('el=>({width:el.clientWidth,scroll:el.scrollWidth})')
                self.assertLessEqual(actual['scroll'],actual['width']+1,(state,width,theme,actual))
                for action in actions:
                    expect(action).to_be_visible();bounds=action.bounding_box()
                    self.assertGreaterEqual(bounds['x'],0)
                    self.assertLessEqual(bounds['x']+bounds['width'],width+1)
                    self.assertGreaterEqual(bounds['height'],44)
                self.retired_controls_absent()
                if screens:
                    Path(screens).mkdir(parents=True,exist_ok=True);p.screenshot(path=str(Path(screens)/f'{state}-{width}-{theme}.png'))
    def test_six_mobile_size_modes_local_backup_has_no_legacy_controls(self):
        self.start_local();self.open_settings();p=self.page
        expect(p.get_by_role('button',name='数据与同步',exact=False)).to_have_count(0)
        p.get_by_role('button',name='账号与备份',exact=False).click()
        self.layout_matrix('local',[p.get_by_role('button',name='导出备份')]);self.no_rpc()
    def test_six_mobile_size_modes_existing_legacy_status_can_export_and_stop(self):
        self.start_legacy();self.open_sync();p=self.page
        expect(p.locator('.sync-settings-state')).to_have_text('已同步')
        expect(p.get_by_role('button',name='导出备份',exact=True)).to_have_count(0)
        self.layout_matrix('legacy',[p.get_by_role('button',name='立即同步'),p.get_by_role('button',name='关闭同步',exact=False)])
        before=p.evaluate("localStorage.getItem('easy-pro-store-v1')")
        p.get_by_role('button',name='关闭同步',exact=True).click()
        p.get_by_role('button',name='确认关闭',exact=True).click()
        p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).offline===true")
        self.assertEqual(before,p.evaluate("localStorage.getItem('easy-pro-store-v1')"))

del fixture
if __name__=='__main__':unittest.main()
