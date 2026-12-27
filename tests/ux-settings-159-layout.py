"""Verify the actual compact settings under mobile zoom, both themes and legacy pair."""
from pathlib import Path
from os import environ
from importlib.util import spec_from_file_location,module_from_spec
import json,uuid,unittest
from playwright.sync_api import expect
from ux_first_launch import legacy_document,seed_legacy,DB_KEY
spec=spec_from_file_location('privacy_fixture',Path(__file__).with_name('ux-sync-privacy-ui.py'))
fixture=module_from_spec(spec);spec.loader.exec_module(fixture)
class SettingsLayout(unittest.TestCase):
    setUpClass=fixture.TestSyncPrivacy.setUpClass.__func__
    setUpClass=classmethod(setUpClass)
    tearDownClass=classmethod(fixture.TestSyncPrivacy.tearDownClass.__func__)
    setUp=fixture.TestSyncPrivacy.setUp
    tearDown=fixture.TestSyncPrivacy.tearDown
    def test_compact_three_pages(self):
        p=self.page
        d=legacy_document('何');d['profiles'].append({'id':'test-yu','name':'玉'})
        seed_legacy(p,d)
        cloud=json.dumps(fixture.LEGACY,separators=(',',':'))
        generation=str(uuid.uuid4())
        p.add_init_script("if(location.hostname==='127.0.0.1'){if(!localStorage.getItem('easy-pro-cloud-v1'))localStorage.setItem('easy-pro-cloud-v1',"+json.dumps(cloud)+");if(!localStorage.getItem('easypro.experience.consent.v1'))localStorage.setItem('easypro.experience.consent.v1',"+json.dumps(generation)+")}")
        p.goto(self.url);expect(p.get_by_role('button',name='切换训练人，当前：何')).to_be_visible()
        original=p.evaluate("localStorage.getItem('easy-pro-store-v1')")
        for w,h in [(320,760),(375,812),(430,932)]:
            for theme in ('light','dark'):
                p.set_viewport_size({'width':w,'height':h});p.emulate_media(color_scheme=theme)
                p.wait_for_function('(t)=>document.documentElement.dataset.theme===t',arg=theme)
                p.get_by_role('button',name='设置',exact=True).click()
                for name,view in [('反馈建议','feedback'),('数据与同步','sync'),('训练搭子','buddies')]:
                    p.get_by_role('button',name=name,exact=False).first.click()
                    el=p.locator(f'[data-settings-view={view}]');expect(el).to_be_visible()
                    for scale in (1,1.5,2):
                        p.evaluate("(s)=>document.documentElement.style.fontSize=s+'px'",16*scale)
                        p.wait_for_timeout(100)
                        self.assertTrue(el.evaluate('e=>e.scrollWidth<=e.clientWidth+1'),(w,theme,view,scale))
                        self.assertTrue(p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'))
                        sizes=el.locator('button').evaluate_all('els=>els.filter(e=>!e.hidden).map(e=>({label:e.innerText||e.getAttribute("aria-label"),height:e.getBoundingClientRect().height,width:e.getBoundingClientRect().width,right:e.getBoundingClientRect().right}))')
                        self.assertTrue(all(x['height']>=43.5 and x['right']<=w+1 for x in sizes),(w,theme,view,scale,sizes))
                        if view=='feedback':
                            expect(el.get_by_role('switch',name='每周发送使用及报错统计')).to_have_attribute('aria-checked','true')
                            expect(el.get_by_text('隐私说明')).to_have_count(0)
                        elif view=='buddies':
                            expect(el.get_by_text('玉',exact=True)).to_be_visible()
                            expect(el.get_by_text('共享中',exact=True)).to_be_visible()
                        if environ.get('SETTINGS_159_SCREENSHOTS'):
                            dest=Path(environ['SETTINGS_159_SCREENSHOTS']);dest.mkdir(parents=True,exist_ok=True)
                            p.screenshot(path=str(dest/f'{view}-{w}-{theme}-{int(scale*100)}.png'),animations='disabled')
                    p.evaluate("document.documentElement.style.fontSize=''")
                    p.get_by_role('button',name='返回',exact=True).click()
                p.get_by_role('button',name='关闭',exact=True).click()
                self.assertEqual(original,p.evaluate("localStorage.getItem('easy-pro-store-v1')"))
if __name__=='__main__':unittest.main()
