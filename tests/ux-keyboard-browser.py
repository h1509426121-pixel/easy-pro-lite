"""Actual recording-entry keyboard and save safeguards. Build before running;
CHROMIUM_PATH=/path/to/chromium python tests/ux-keyboard-browser.py.
Uses synthetic records and a loopback-only browser fixture."""
import runpy
import unittest
from pathlib import Path
from playwright.sync_api import expect
from ux_first_launch import seed_legacy

entry = runpy.run_path(str(Path(__file__).with_name('entry-integration-review.py')))['EntryIntegration']

class TestKeyboardEntry(unittest.TestCase):
    setUpClass = entry.__dict__['setUpClass']
    tearDownClass = entry.__dict__['tearDownClass']
    setUp = entry.setUp
    tearDown = entry.tearDown
    enter = entry.enter
    seed = entry.seed

    def rows(self):
        return self.p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")

    def test_next_focuses_reps_done_blurs_no_implicit_save_and_double_click_saves_once(self):
        self.seed(); self.enter()
        p = self.p
        before = len(self.rows())
        weight = p.get_by_role('spinbutton', name='重量', exact=True)
        reps = p.get_by_role('spinbutton', name='次数', exact=True)
        weight.fill('17.25')
        weight.press('Enter')
        expect(reps).to_be_focused()
        expect(weight).to_have_attribute('enterkeyhint', 'next')
        expect(reps).to_have_attribute('enterkeyhint', 'done')
        reps.fill('9')
        reps.press('Enter')
        expect(reps).not_to_be_focused()
        expect(p.locator('.set-save')).to_be_visible()
        self.assertEqual(len(self.rows()), before, 'keyboard never commits')
        p.locator('.set-save').dblclick()
        expect(p.locator('.set-save')).to_have_count(0)
        after = self.rows()
        self.assertEqual(len(after), before + 1)
        self.assertEqual((after[-1]['weight'], after[-1]['reps']), (17.25, 9))

    def test_timed_unweighted_only_field_done_does_not_save(self):
        p = self.p
        p.clock.install(time='2026-12-25T12:00:00')
        seed_legacy(p)
        p.goto(self.url)
        p.get_by_role('button',name='选择自由加练动作').click()
        p.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill('平板支撑')
        p.get_by_role('button',name='平板支撑',exact=False).first.click()
        before = len(self.rows())
        expect(p.locator('.set-body input[type=number]')).to_have_count(1)
        duration = p.get_by_role('spinbutton',name='时长',exact=True)
        duration.fill('60')
        duration.press('Enter')
        expect(duration).not_to_be_focused()
        expect(duration).to_have_attribute('enterkeyhint','done')
        self.assertEqual(len(self.rows()), before)
        p.locator('.set-save').click()
        self.assertEqual(len(self.rows()), before + 1)
        self.assertEqual(self.rows()[-1]['reps'], 60)

    def test_tap_and_long_hold_still_step_no_phantom_tap_at_release(self):
        self.seed(); self.enter(); p=self.p
        reps=p.get_by_role('spinbutton',name='次数',exact=True)
        reps.fill('10')
        inc=p.get_by_role('button',name='增加次数',exact=True)
        inc.click()
        expect(reps).to_have_value('11')
        box=inc.bounding_box()
        p.mouse.move(box['x']+box['width']/2,box['y']+box['height']/2)
        p.mouse.down()
        p.clock.run_for(800)
        current=int(reps.input_value())
        self.assertGreaterEqual(current,13)
        p.mouse.up()
        expect(reps).to_have_value(str(current))

    def test_failed_save_stays_inline_preserves_draft_and_retries_once(self):
        self.seed(); self.enter(); p=self.p
        weight=p.get_by_role('spinbutton',name='重量',exact=True)
        weight.fill('17.25')
        reps=p.get_by_role('spinbutton', name='次数', exact=True)
        reps.fill('9')
        before=self.rows()
        p.evaluate("""() => {
          const original=Storage.prototype.setItem
          Storage.prototype.setItem=function(k,v){
            if(k==='easy-pro-store-v1'){
              Storage.prototype.setItem=original
              throw new DOMException('Synthetic storage full','QuotaExceededError')
            }
            return original.call(this,k,v)
          }
        }""")
        p.locator('.set-save').click()
        expect(p.get_by_role('dialog', name='记组').get_by_role('alert')).to_be_visible()
        expect(weight).to_have_value('17.25')
        expect(reps).to_have_value('9')
        self.assertEqual(self.rows(), before)
        p.locator('.set-save').click()
        expect(p.locator('.set-save')).to_have_count(0)
        self.assertEqual(len(self.rows()),len(before)+1)
        self.assertEqual((self.rows()[-1]['weight'],self.rows()[-1]['reps']),(17.25,9))

del entry
if __name__=='__main__':
    unittest.main()
