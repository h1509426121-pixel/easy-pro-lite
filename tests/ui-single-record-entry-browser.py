"""Official-mode single recording entry for planned and free movements."""
import os, runpy, unittest
from pathlib import Path
from playwright.sync_api import expect
from ux_first_launch import seed_legacy, legacy_document
Shell=runpy.run_path(str(Path(__file__).with_name('fix-shell-ui.test.py')))['TestShell']
def btn(p,n):return p.get_by_role('button',name=n,exact=True)
def rows(p):return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
class SingleEntry(unittest.TestCase):
    setUpClass=classmethod(Shell.setUpClass.__func__)
    tearDownClass=classmethod(Shell.tearDownClass.__func__)
    def test_normal_and_new_user(self):
        widths=[375] if os.getenv('REPEAT_RED') else [320,375,390,430]
        themes=['light'] if os.getenv('REPEAT_RED') else ['light','dark']
        for width in widths:
            for theme in themes:
                for planned in [True,False]:
                    with self.subTest(width=width,theme=theme,planned=planned):
                        p=self.browser.new_page(viewport={'width':width,'height':844},is_mobile=True,has_touch=True,color_scheme=theme,timezone_id='Asia/Shanghai')
                        p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(self.url) else r.abort())
                        p.clock.set_fixed_time('2026-12-28T09:00:00+08:00')
                        p.set_default_timeout(3000)
                        if planned:
                            doc=legacy_document('何')
                            doc['profiles'][0]['gymMode']='generic'
                            doc['plans'][0]['days']['1']['moves']=[{'id':'preset:bench-press','name':'平板杠铃卧推','target':'3 组 × 8–12 次'}]
                            seed_legacy(p,doc)
                        try:
                            p.goto(self.url)
                            name='平板杠铃卧推'
                            if planned:btn(p,name+'，记一组').click()
                            else:
                                btn(p,'添加动作').click()
                                p.get_by_role('searchbox').fill(name)
                                p.locator('.movement-picker-body').get_by_role('button',name=name,exact=False).first.click()
                            form=p.locator('.record-set-sheet');expect(form).to_be_visible()
                            form.get_by_role('spinbutton',name='重量').fill('20')
                            form.get_by_role('spinbutton',name='次数').fill('10')
                            form.locator('.set-save').click();expect(form).not_to_be_visible()
                            one=rows(p);self.assertEqual(len(one),1)
                            if os.getenv('SCREENSHOT_DIR') and width==375 and theme=='light':
                                p.screenshot(path=str(Path(os.environ['SCREENSHOT_DIR'])/('planned' if planned else 'free'))+'.png',animations='disabled')
                            expect(btn(p,name+'，再记一组与刚才相同')).to_have_count(0,timeout=900)
                            expect(btn(p,name+'，记一组')).to_have_count(1)
                            btn(p,name+'，记一组').click()
                            expect(form.get_by_role('spinbutton',name='重量')).to_have_value('20')
                            expect(form.get_by_role('spinbutton',name='次数')).to_have_value('10')
                            self.assertEqual(rows(p),one)
                            form.get_by_role('spinbutton',name='次数').fill('8')
                            form.locator('.set-save').click();expect(form).not_to_be_visible()
                            two=rows(p);self.assertEqual(len(two),2);self.assertEqual(two[0],one[0])
                            self.assertEqual(two[1]['reps'],8);self.assertEqual(two[1]['weight'],20)
                            for key in ['profileId','movementId','mode','equipmentId','loadContext','planSlotId']:
                                self.assertEqual(two[1].get(key),one[0].get(key))
                            expect(btn(p,'撤销')).to_be_visible()
                            btn(p,'撤销').click();self.assertEqual(rows(p),one)
                            p.reload();expect(btn(p,name+'，记一组')).to_be_visible();self.assertEqual(rows(p),one)
                            self.assertTrue(p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'))
                        finally:p.close()
del Shell
if __name__=='__main__': unittest.main()
