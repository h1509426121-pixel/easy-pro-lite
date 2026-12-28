"""Visual and functional verification for the approved training UI; synthetic data, no network."""
import copy, runpy, unittest, os
from pathlib import Path
from playwright.sync_api import expect
from ux_first_launch import seed_legacy, legacy_document
Shell=runpy.run_path(str(Path(__file__).with_name('fix-shell-ui.test.py')))['TestShell']
def doc_of(page):
    return page.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
def fixture():
    doc=legacy_document('玉'); doc['profiles'].append({'id':'fixture-other','name':'何'})
    plan=doc['plans'][0]; plan['name']='玉 · 每周四练'
    items=[('bench-press','平板杠铃卧推','3 组 × 8–10 次'),('lat-pulldown','高位下拉','3 组 × 8–12 次'),('seated-cable-row','坐姿绳索划船','2 组 × 10–12 次'),('machine-reverse-fly','反向飞鸟','2 组 × 8–12 次'),('cable-lateral-raise','绳索侧平举','2 组 × 12–15 次')]
    plan['days']['1'].update(title='上肢训练',manualTitle='上肢训练',note='组间充分休息。',moves=[{'id':'preset:'+key,'name':name,'target':target} for key,name,target in items])
    other=copy.deepcopy(plan);other.update(id='scheme:fixture:alternate',name='玉 · 每周三练',active=False);doc['plans'].append(other)
    return doc
def track(toggle):
    return toggle.evaluate("""e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e,'::before');return [Math.round(r.width*100)/100,Math.round(r.height*100)/100,parseFloat(s.height),s.borderTopWidth,s.backgroundColor]}""")
def no_overflow(page,locator):
    assert locator.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
class Refine(unittest.TestCase):
    setUpClass=classmethod(Shell.setUpClass.__func__)
    tearDownClass=classmethod(Shell.tearDownClass.__func__)
    def test_three_surfaces_and_switches(self):
        widths=(375,) if os.environ.get('REFINE_RED') else (320,375,390,430)
        themes=('light',) if os.environ.get('REFINE_RED') else ('light','dark')
        for width in widths:
            for theme in themes:
                with self.subTest(width=width,theme=theme):
                    p=self.browser.new_page(viewport={'width':width,'height':817},device_scale_factor=2,is_mobile=True,has_touch=True,color_scheme=theme)
                    p.set_default_timeout(4500)
                    p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(self.url) else r.abort())
                    errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
                    try:
                        p.clock.install(time='2026-12-28T12:00:00')
                        seed_legacy(p,fixture());p.goto(self.url)
                        p.get_by_role('tab',name='周计划').click()
                        scheme=p.locator('.week-scheme')
                        expect(scheme).to_have_text('每周四练')
                        expect(scheme).to_have_attribute('title','玉 · 每周四练')
                        before=doc_of(p); no_overflow(p,p.locator('.week-calendar'))
                        if width==375 and os.environ.get('SCREENSHOT_DIR'):
                            p.screenshot(path=str(Path(os.environ['SCREENSHOT_DIR'])/f'week-{theme}.png'),animations='disabled')
                        p.get_by_role('button',name='编辑 周一').click()
                        editor=p.get_by_role('dialog',name='编辑计划')
                        expect(editor.locator('.plan-cols')).to_have_count(0)
                        expect(editor.locator('.sets-input')).to_have_count(5)
                        expect(editor.locator('.sets-unit')).to_have_count(5)
                        no_overflow(p,editor)
                        for button in editor.locator('.step-btn, .plan-drop').all():
                            rect=button.bounding_box()
                            self.assertGreaterEqual(rect['width'],44);self.assertGreaterEqual(rect['height'],44)
                        toggle=editor.get_by_role('switch',name='自由日')
                        expect(toggle).to_have_attribute('aria-checked','false')
                        t=track(toggle.locator('.experience-toggle'))
                        self.assertEqual(t[:4],[44,44,26,'0px'])
                        if width==375:
                            self.assertTrue(editor.locator('.week-editor-body').evaluate('e=>e.scrollHeight<=e.clientHeight+1'))
                            if os.environ.get('SCREENSHOT_DIR'):p.screenshot(path=str(Path(os.environ['SCREENSHOT_DIR'])/f'editor-{theme}.png'),animations='disabled')
                        count=editor.get_by_role('spinbutton',name='平板杠铃卧推 目标组数')
                        count.fill('99');expect(count).to_have_value('99')
                        expect(editor.get_by_role('button',name='增加 平板杠铃卧推 组数')).to_be_disabled()
                        count.fill('3')
                        editor.get_by_role('button',name='增加 平板杠铃卧推 组数').click();expect(count).to_have_value('4')
                        toggle.click();expect(toggle).to_have_attribute('aria-checked','true')
                        toggle.click();expect(toggle).to_have_attribute('aria-checked','false');expect(count).to_have_value('4')
                        editor.get_by_role('button',name='保存计划').click();expect(editor).not_to_be_visible()
                        saved=doc_of(p)
                        self.assertEqual(saved['profiles'],before['profiles'])
                        self.assertEqual(saved['sets'],before['sets'])
                        plan=next(x for x in saved['plans'] if x['id']==before['plans'][0]['id'])
                        self.assertEqual(plan['name'],'玉 · 每周四练')
                        self.assertEqual(plan['days']['1']['moves'][0]['target'],'4 组 × 8–10 次')
                        p.get_by_role('tab',name='今日训练').click()
                        p.get_by_role('button',name='记其他运动').click()
                        sport=p.get_by_role('dialog',name='记其他运动');expect(sport).to_be_visible()
                        chips=sport.locator('.chips--sports')
                        self.assertEqual(len(chips.evaluate("e=>getComputedStyle(e).gridTemplateColumns.split(' ')")),3)
                        expect(chips.locator('.chip')).to_have_count(9)
                        for btn in chips.locator('.chip').all():
                            self.assertGreaterEqual(btn.bounding_box()['height'],43.99)
                            self.assertGreaterEqual(btn.evaluate("e=>parseFloat(getComputedStyle(e).minHeight)"),44)
                        sport.get_by_text('羽毛球',exact=True).click()
                        expect(sport.get_by_placeholder('可不填')).to_have_count(2)
                        no_overflow(p,sport); no_overflow(p,sport.locator('.sport-fields'))
                        if width==375 and os.environ.get('SCREENSHOT_DIR'):p.screenshot(path=str(Path(os.environ['SCREENSHOT_DIR'])/f'sport-{theme}.png'),animations='disabled')
                        # duration is intentionally optional
                        sport.get_by_role('button',name='保存',exact=True).click()
                        expect(sport).not_to_be_visible()
                        self.assertEqual(doc_of(p)['sports'][-1]['sportName'],'羽毛球')
                        p.get_by_role('button',name='设置',exact=True).click()
                        p.get_by_role('button',name='反馈建议',exact=True).click()
                        feedback=p.get_by_role('switch',name='每周发送使用及报错统计')
                        expect(feedback).to_be_visible()
                        self.assertEqual(track(feedback)[:4],[44,44,26,'0px'])
                        self.assertEqual(errors,[])
                    finally:p.close()
del Shell
if __name__=='__main__':unittest.main()
