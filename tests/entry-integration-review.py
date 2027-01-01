"""Synthetic Chromium tests for the built app. Run npm run build, then
CHROMIUM_PATH=/path/to/chromium python tests/entry-integration-review.py.
Only loopback assets and locally fulfilled fixture RPCs can be accessed."""
import runpy
import unittest
from pathlib import Path
from playwright.sync_api import expect
from ux_first_launch import seed_legacy
from browser_rpc_fixture import RPC_ENDPOINT, mock_training_rpc

fixture = runpy.run_path(str(Path(__file__).with_name("fix-shell-ui.test.py")))

class EntryIntegration(unittest.TestCase):
    setUpClass = classmethod(fixture["TestShell"].setUpClass.__func__)
    tearDownClass = classmethod(fixture["TestShell"].tearDownClass.__func__)
    tearDown = fixture["TestShell"].tearDown

    def seed(self, day="25", cloud=False):
        p = self.page
        p.set_default_timeout(5000)
        p.clock.install(time=f"2026-12-{day}T12:00:00")
        seed_legacy(p)
        p.goto(self.url)
        p.get_by_role("button", name="设置", exact=True).wait_for()
        p.evaluate("""([cloud, endpoint]) => {
          const key='easy-pro-store-v1', d=JSON.parse(localStorage.getItem(key))
          for(const [id,day,eq,w] of [['a','24','eq-07',12],['b','24','eq-07',15],['earlier','22','eq-36',25],['later','25','eq-36',55]]) {
            const date='2026-12-'+day, stamp=date+'T09:00:00Z'
            d.sets.push({id,profileId:d.profiles[0].id,day:date,movementId:'preset:machine-curl',movementName:'器械弯举',
              equipmentId:eq,mode:'total',perSide:false,weight:w,reps:8,note:'',createdAt:stamp,updatedAt:stamp})
          }
          localStorage.setItem(key,JSON.stringify(d))
          if(cloud) localStorage.setItem('easy-pro-cloud-v1',JSON.stringify({
            endpoint,anonKey:'fixture',roomKey:'local-fixture',cursor:1,stamps:{},lastPushAt:'2026-12-01T00:00:00Z'}))
        }""", [cloud, RPC_ENDPOINT])
        p.reload()
        if day != '24':
            p.locator(".day-date").first.click()
            p.get_by_role('dialog').get_by_role('button', name='24', exact=False).click()

    def setUp(self):
        fixture["TestShell"].setUp(self)
        self.p = self.page

    def enter(self, edit=False):
        p=self.p
        if edit:
            p.locator(".free-moves .move-detail").first.click()
            p.locator(".free-moves .record-list .record").first.click()
        else:
            p.get_by_role('button', name='器械弯举，记一组').click()
        expect(p.locator('.set-save')).to_have_attribute('aria-label','保存第1组' if edit else '保存第3组')

    def map(self):
        p=self.p
        p.get_by_role('button', name='更换', exact=True).click()
        p.get_by_role('button', name='去地图自选其他器械').click()

    def station(self, query, name):
        self.p.get_by_role('searchbox').fill(query)
        self.p.locator('.map-results').get_by_role('button',name=name, exact=True).click()

    def pending_numbers(self):
        p=self.p
        p.get_by_role('spinbutton',name='重量').fill('17.25')
        p.get_by_role('spinbutton',name='次数').fill('9')
        p.locator('.record-set-sheet .more-options summary').click()
        p.get_by_placeholder('可不填').fill('慢速')
    def assert_pending(self):
        p=self.p
        expect(p.get_by_role('spinbutton',name='重量')).to_have_value('17.25')
        expect(p.get_by_role('spinbutton',name='次数')).to_have_value('9')
        expect(p.locator('.set-save')).to_have_attribute('aria-label','保存第3组')
        p.locator('.record-set-sheet .more-options summary').click()
        expect(p.get_by_placeholder('可不填')).to_have_value('慢速')
        expect(p.get_by_role('button',name='日期',exact=True)).to_contain_text('12月24日')

    def test_cancel_after_card_does_not_leave_hidden_layer(self):
        self.seed(); self.enter(); self.pending_numbers(); self.map()
        self.station('二头弯举机','二头弯举机')
        self.p.locator('.map-pick-bar button').click(); self.assert_pending()
        self.p.locator('.set-save').click()
        self.p.get_by_role('button',name='地图',exact=True).click()
        expect(self.p.locator('.eq-card')).to_have_count(0,timeout=800)

    def test_same_station_persists_numbers_note_day_and_actual_group_order(self):
        self.seed(); self.enter(); self.pending_numbers(); self.map()
        self.station('二头弯举机','二头弯举机')
        self.p.get_by_role('button',name='开始记组').click(); self.assert_pending()
        self.p.locator('.set-save').click()
        self.p.locator('.free-moves .move-detail').first.click()
        expect(self.p.locator('.free-moves .record-list .record').last).to_contain_text('第 3 组')
        rows=self.p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.filter(s=>s.note==='慢速')")
        self.assertEqual([(s['day'],s['equipmentId'],s['weight'],s['reps']) for s in rows],[('2026-12-24','eq-07',17.25,9)])

    def test_same_movement_different_station_preserves_compatible_weight(self):
        self.seed(); self.enter(); self.pending_numbers(); self.map()
        self.station('二头弯举机','坐姿二头弯举机')
        expect(self.p.locator('.eq-card')).to_contain_text('12月22日')
        self.p.get_by_role('button',name='开始记组').click()
        expect(self.p.locator('.set-save')).to_have_attribute('aria-label','保存第1组')
        expect(self.p.get_by_role('spinbutton',name='重量')).to_have_value('17.25')
        self.p.locator('.set-save').click()
        row=self.p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.find(s=>s.note==='慢速')")
        self.assertEqual((row['day'],row['equipmentId'],row['weight'],row['reps']),('2026-12-24','eq-36',17.25,9))

    def test_unfinished_numeric_input_after_cancel_requires_correction(self):
        self.seed(); self.enter(); p=self.p
        weight=p.get_by_role('spinbutton',name='重量')
        weight.fill('');weight.press('-')
        self.assertTrue(weight.evaluate('input=>input.validity.badInput'))
        self.map();p.locator('.map-pick-bar button').click();p.locator('.set-save').click()
        expect(p.get_by_role('dialog',name='记组').get_by_role('alert')).to_contain_text('有效的重量')
        weight.fill('14.25');p.locator('.set-save').click()
        self.assertTrue(p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.some(s=>s.weight===14.25)"))

    def direct_station(self):
        self.p.get_by_role('button',name='更换',exact=True).click()
        self.p.get_by_role('dialog').get_by_role('button',name='坐姿二头弯举机',exact=False).click()
    def test_direct_station_preserves_explicit_numbers_not_old_reference(self):
        self.seed(); self.enter(); self.pending_numbers(); self.direct_station()
        expect(self.p.get_by_role('spinbutton',name='重量')).to_have_value('17.25',timeout=1000)
        expect(self.p.get_by_role('spinbutton',name='次数')).to_have_value('9')
        self.p.locator('.set-save').click()
        rec=self.p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.find(s=>s.note==='慢速')")
        self.assertEqual((rec['equipmentId'],rec['weight'],rec['reps']),('eq-36',17.25,9))

    def test_direct_station_without_edits_uses_new_station_reference(self):
        self.seed(); self.enter(); self.direct_station()
        expect(self.p.get_by_role('spinbutton',name='重量')).to_have_value('25')

    def test_new_movement_does_not_inherit_original_numeric_draft(self):
        self.seed(); self.enter(); self.pending_numbers(); self.map()
        self.station('腹部举腿机','腹部举腿机')
        self.p.get_by_role('button',name='改练此动作').click()
        expect(self.p.locator('.set-save')).to_have_attribute('aria-label','保存第1组')
        self.p.locator('.record-set-sheet .more-options summary').click()
        expect(self.p.get_by_role('button',name='日期',exact=True)).to_contain_text('12月24日')
        expect(self.p.get_by_placeholder('可不填')).to_have_value('')
        expect(self.p.get_by_role('spinbutton',name='次数')).not_to_have_value('9')

    def test_manage_uses_selected_day_even_if_future_entry_exists(self):
        self.seed(day='24');p=self.p
        p.get_by_role('button',name='管理',exact=True).click()
        p.get_by_role('button',name='器械弯举，换器械').click()
        expect(p.get_by_role('dialog')).to_contain_text('12月22日',timeout=900)
        expect(p.get_by_role('dialog')).not_to_contain_text('12月25日')

    def test_edit_baseline_survives_remote_pull_on_map(self):
        p=self.p
        self.payload=[]
        mock_training_rpc(p, pull=lambda:self.payload)
        self.seed(cloud=True);self.enter(edit=True)
        p.get_by_role('spinbutton',name='重量').fill('35');self.map()
        row=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.find(s=>s.id==='a')")
        new='2026-12-25T13:00:00Z'
        self.payload.append(dict(kind='set',item_id='a',rev=2,updated_at=new,deleted=False,payload={**row,'updatedAt':new,'weight':44}))
        p.clock.fast_forward(6100);p.evaluate("window.dispatchEvent(new Event('online'))")
        p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.find(s=>s.id==='a').weight===44")
        self.station('二头弯举机','坐姿二头弯举机');p.get_by_role('button',name='开始记组').click()
        expect(p.get_by_role('spinbutton',name='重量')).to_have_value('35')
        p.locator('.set-save').click()
        expect(p.get_by_role('dialog',name='记组').get_by_role('alert')).to_contain_text('未保存')
        self.assertEqual(p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.find(s=>s.id==='a').weight"),44)
        selected=p.evaluate("""(id) => JSON.parse(localStorage.getItem('easy-pro-device-v1')||'{}')
          .subs?.[id]?.['2026-12-24']?.['preset:machine-curl'] || null""",row['profileId'])
        self.assertIsNone(selected, 'a conflicting edit must not remember the unsaved replacement')
if __name__=='__main__':
    unittest.main()
