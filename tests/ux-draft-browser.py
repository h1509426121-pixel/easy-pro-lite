"""Regression at the actual mobile-style recording entry point.
Build first; CHROMIUM_PATH=/path/to/chromium python tests/ux-draft-browser.py.
The fixture allows only loopback traffic and uses synthetic records."""
import runpy
import unittest
from pathlib import Path
from playwright.sync_api import expect

integration = runpy.run_path(str(Path(__file__).with_name('entry-integration-review.py')))['EntryIntegration']

class TestDraftRetarget(unittest.TestCase):
    setUpClass = integration.__dict__['setUpClass']
    tearDownClass = integration.__dict__['tearDownClass']
    setUp = integration.setUp
    tearDown = integration.tearDown
    seed = integration.seed
    enter = integration.enter
    pending_numbers = integration.pending_numbers

    def test_visible_form_keeps_manual_values_on_date_selection_and_saves_once(self):
        self.seed()
        self.enter()
        self.pending_numbers()
        p = self.p
        p.get_by_role('button', name='日期', exact=True).click()
        p.get_by_role('dialog', name='选择日期').get_by_role('button', name='24', exact=False).click()
        expect(p.get_by_role('spinbutton', name='重量')).to_have_value('17.25')
        expect(p.get_by_role('spinbutton', name='次数')).to_have_value('9')
        p.get_by_role('button', name='日期', exact=True).click()
        p.get_by_role('dialog', name='选择日期').get_by_role('button', name='23', exact=False).click()
        expect(p.get_by_role('spinbutton', name='重量')).to_have_value('17.25')
        expect(p.get_by_role('spinbutton', name='次数')).to_have_value('9')
        expect(p.get_by_placeholder('可不填')).to_have_value('慢速')
        p.locator('.set-save').click()
        rows=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.filter(s=>s.note==='慢速')")
        self.assertEqual([(s['day'], s['weight'], s['reps']) for s in rows], [('2026-12-23', 17.25, 9)])

    def test_explicit_weight_and_rep_change_do_not_relabel_numeric_units(self):
        self.seed()
        self.enter()
        self.pending_numbers()
        p=self.p
        p.get_by_role('button', name='计重方式', exact=True).click()
        p.get_by_role('dialog', name='计重方式').get_by_role('button', name='单侧挂片', exact=True).click()
        expect(p.get_by_role('spinbutton',name='重量',exact=True)).to_have_value('')
        expect(p.get_by_text('kg 每侧', exact=True)).to_be_visible()
        expect(p.get_by_role('spinbutton',name='次数')).to_have_value('9')
        p.get_by_role('spinbutton', name='重量').fill('12.5')
        p.get_by_text('每侧分别计数', exact=True).click()
        expect(p.get_by_role('checkbox', name='每侧分别计数')).to_be_checked()
        expect(p.get_by_role('spinbutton',name='重量',exact=True)).to_have_value('12.5')
        expect(p.get_by_role('spinbutton',name='每侧次数')).to_have_value('')
        p.get_by_role('spinbutton',name='每侧次数').fill('7')
        p.locator('.set-save').click()
        rows=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.filter(s=>s.note==='慢速')")
        self.assertEqual([(s['mode'], s['perSide'], s['weight'], s['reps']) for s in rows], [('plates', True, 12.5, 7)])

del integration

if __name__ == '__main__':
    unittest.main()
