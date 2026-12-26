"""Local, synthetic navigation regressions; build first, use CHROMIUM_PATH."""
import runpy
import unittest
from pathlib import Path
from playwright.sync_api import expect

entry = runpy.run_path(str(Path(__file__).with_name("entry-integration-review.py")))["EntryIntegration"]

class Navigation(unittest.TestCase):
    setUpClass = classmethod(entry.setUpClass.__func__)
    tearDownClass = classmethod(entry.tearDownClass.__func__)
    setUp = entry.setUp
    tearDown = entry.tearDown
    seed = entry.seed
    enter = entry.enter
    map = entry.map
    station = entry.station
    pending_numbers = entry.pending_numbers
    assert_pending = entry.assert_pending

    def native(self):
        self.p.add_init_script("""
          window.EasyProShell = {
            setCanCloseLayer(v) { window.__canClose = v },
            markReady(){}, setTheme(){}
          }
        """)
    def android_back(self):
        self.assertTrue(self.p.evaluate('window.__canClose'), 'native should be told current layer has a back action')
        self.assertTrue(self.p.evaluate('window.__easyProBack()'), 'layer should consume native back')
    def back(self):
        self.p.go_back(timeout=3000)

    def test_physical_panel_swipes_and_centered_training(self):
        p=self.p
        p.set_viewport_size({'width': 375, 'height': 812})
        self.seed()
        def active(page, index, tab):
            p.clock.run_for(500)
            # CSS compositor transitions use wall time, not the mocked JS clock.
            p.wait_for_timeout(420)
            current=p.locator('.track > .panel[aria-hidden="false"]')
            expect(current).to_have_attribute('data-screen',page)
            expect(p.locator('.tab.is-active')).to_have_text(tab)
            assert p.locator('.track').evaluate("e=>e.style.getPropertyValue('--screen')")==str(index)
            assert p.evaluate('!document.activeElement.closest("[inert]")')
            assert p.evaluate("() => { const r=document.querySelector('.track > .panel[aria-hidden=false]').getBoundingClientRect(), a=document.querySelector('.page').getBoundingClientRect(); return Math.abs(r.left-a.left)<1 && Math.abs(r.width-a.width)<1 }")
            if page=='map':
                expect(p.locator('.map-viewport')).to_be_visible()
                reset=p.get_by_role('button',name='恢复地图全览')
                if reset.is_visible(): reset.click(); p.wait_for_timeout(420)
                expect(p.locator('.map-viewport')).to_have_attribute('data-zoomed','false')
            if page in ('today','week'):
                expect(p.get_by_role('tab',name='今日训练' if page=='today' else '周计划')).to_have_attribute('aria-selected','true')
            else:
                expect(p.locator('.training-nav')).to_have_attribute('aria-hidden','true')
        def swipe(right):
            start,end=(60,315) if right else (315,60)
            y=p.evaluate("""x => {
              const panel=document.querySelector('.track > .panel[aria-hidden="false"]');
              const r=panel.getBoundingClientRect();
              for(let y=Math.max(150,r.top+10);y<Math.min(innerHeight-100,r.bottom-10);y+=20) {
                const el=document.elementFromPoint(x,y);
                if(el && panel.contains(el) && !el.closest('.chips,.cal,.chart,.map-buttons,input,textarea,button.step-btn,[data-editing="true"],.map-viewport[data-zoomed="true"]')) return y;
              }
              return null;
            }""",start)
            assert y is not None, "no swipe-eligible surface"
            p.mouse.move(start,y);p.mouse.down()
            p.mouse.move(end,y,steps=12);p.clock.run_for(30);p.mouse.up()
        active('today',1,'训练')
        swipe(True);active('map',0,'地图')
        swipe(False);active('today',1,'训练')
        swipe(False);active('week',2,'训练')
        swipe(False);active('data',3,'数据')
        swipe(True);active('week',2,'训练')
        p.get_by_role('button',name='训练',exact=True).click();active('today',1,'训练')
        p.get_by_role('button',name='地图',exact=True).click();active('map',0,'地图')
        p.get_by_role('button',name='数据',exact=True).click();active('data',3,'数据')

    def test_fresh_choose_plan_enters_center_week_only_after_confirmation(self):
        p=self.p
        p.set_viewport_size({'width':375,'height':812})
        p.goto(self.url)
        p.get_by_role('textbox',name='昵称').fill('新健友')
        p.get_by_role('button',name='开始使用',exact=True).click()
        expect(p.get_by_role('heading',name='建立你的训练计划？')).to_be_visible()
        assert p.evaluate("localStorage.getItem('easy-pro-store-v1')") is None
        p.get_by_role('button',name='建立训练计划',exact=True).click()
        expect(p.locator('.track > .panel[aria-hidden="false"]')).to_have_attribute('data-screen','week')
        expect(p.locator('.tab.is-active')).to_have_text('训练')
        assert p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).profiles[0].planSetupEligible")

    def test_browser_map_pick_back_restores_draft(self):
        self.seed(); self.enter(); self.pending_numbers(); self.map()
        expect(self.p.locator('.map-pick-bar')).to_be_visible()
        self.back()
        self.assert_pending()
        self.assertEqual(self.p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length"),4)
        expect(self.p.locator('.map-pick-bar')).to_have_count(0)

    def test_native_map_pick_back_closes_detail_then_restores_draft(self):
        self.native(); self.seed(); self.enter(); self.pending_numbers(); self.map()
        self.station('二头弯举机','二头弯举机')
        self.android_back()
        expect(self.p.locator('.eq-card')).to_have_count(0)
        expect(self.p.locator('.map-pick-bar')).to_be_visible()
        self.android_back()
        self.assert_pending()
        expect(self.p.locator('.map-pick-bar')).to_have_count(0)
        self.assertEqual(self.p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length"),4)
        self.android_back()
        expect(self.p.locator('.set-save')).to_have_count(0)
        self.assertFalse(self.p.evaluate('window.__canClose'))

    def test_history_edit_map_and_return_to_history(self):
        self.seed()
        p=self.p
        p.get_by_role('button',name='数据',exact=True).click()
        p.get_by_role('button',name='训练历史',exact=True).click()
        hist=p.get_by_role('dialog',name='训练历史')
        expect(hist).to_be_visible()
        day=hist.locator('details.day[data-day="2026-12-24"]')
        if not day.evaluate('el=>el.open'):
            day.locator('summary').click()
        day.locator('.record').first.click()
        p.get_by_role('spinbutton',name='重量').fill('17.25')
        self.map()
        expect(p.get_by_role('searchbox',name='搜索器械')).to_be_visible()
        self.station('二头弯举机','坐姿二头弯举机')
        p.get_by_role('button',name='开始记组').click()
        expect(p.get_by_role('spinbutton',name='重量')).to_have_value('17.25')
        p.locator('.set-save').click()
        expect(hist).to_be_visible()
        self.assertEqual(p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.find(s=>s.id==='a').equipmentId"),'eq-36')
        expect(p.locator('.tab.is-active')).to_have_text('数据')

    def test_history_map_cancel_keeps_original_draft_and_origin(self):
        self.native(); self.seed()
        p=self.p
        p.get_by_role('button',name='数据',exact=True).click()
        p.get_by_role('button',name='训练历史',exact=True).click()
        hist=p.get_by_role('dialog',name='训练历史')
        day=hist.locator('details.day[data-day="2026-12-24"]')
        if not day.evaluate('el=>el.open'):
            day.locator('summary').click()
        day.locator('.record').first.click()
        p.get_by_role('spinbutton',name='重量').fill('17.25')
        self.map()
        self.android_back()
        expect(p.get_by_role('spinbutton',name='重量')).to_have_value('17.25')
        self.android_back()
        expect(hist).to_be_visible()
        expect(p.locator('.tab.is-active')).to_have_text('数据')
        self.assertEqual(p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.find(s=>s.id==='a').weight"),12)

    def test_no_draft_map_pick_back_consumes_only_selection_layer(self):
        self.seed(day='24')
        p=self.p
        p.get_by_role('button',name='管理',exact=True).click()
        p.get_by_role('button',name='器械弯举，换器械').click()
        p.get_by_role('button',name='去地图自选其他器械').click()
        expect(p.locator('.map-pick-bar')).to_be_visible()
        self.back()
        expect(p.locator('.map-pick-bar')).to_have_count(0)
        expect(p.locator('.tab.is-active')).to_have_text('训练')
        expect(p.get_by_role('dialog')).to_have_count(0)
        p.get_by_role('button',name='地图',exact=True).click()
        expect(p.locator('.map-pick-bar')).to_have_count(0)
        expect(p.get_by_role('searchbox')).to_be_visible()

    def test_summary_tab_is_not_a_loop(self):
        self.seed(); self.enter()
        p=self.p
        summary=p.locator('.more-options > summary')
        summary.focus()
        p.keyboard.press('Tab')
        expect(p.locator('.set-save')).to_be_focused()
        p.keyboard.press('Shift+Tab')
        expect(summary).to_be_focused()
        p.keyboard.press('Enter')
        expect(p.locator('.more-options')).to_have_attribute('open','')
        p.wait_for_timeout(250)  # details-content expansion completes before keyboard traversal
        p.keyboard.press('Tab')
        expect(p.get_by_role('button',name='日期',exact=True)).to_be_focused()
        p.keyboard.press('Shift+Tab')
        expect(summary).to_be_focused()

    def test_switch_owner_during_map_draft_does_not_leave_stale_selection(self):
        self.seed()
        p=self.p
        p.evaluate("""() => {
          const key='easy-pro-store-v1', d=JSON.parse(localStorage.getItem(key));
          d.profiles.push({id:'second-profile', name:'第二位'});
          localStorage.setItem(key,JSON.stringify(d));
        }""")
        p.reload()
        p.locator('.day-date').first.click()
        p.get_by_role('dialog').get_by_role('button', name='24', exact=False).click()
        self.enter(); self.pending_numbers(); self.map()
        expect(p.locator('.map-pick-bar')).to_be_visible()
        p.locator('.switch-pill').click()
        expect(p.locator('.map-pick-bar')).to_have_count(0)
        expect(p.get_by_role('dialog')).to_be_visible()
        # The pinned entry is restored or fails closed; never starts a fresh
        # map recording under the newly selected person.
        expect(p.locator('.tab.is-active')).to_have_text('训练')
        self.assertEqual(p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.filter(s=>s.profileId==='second-profile').length"),0)

    def test_equipment_subview_back_only_returns_one_level(self):
        self.native(); self.seed()
        p=self.p
        p.get_by_role('button',name='地图',exact=True).click()
        p.get_by_role('searchbox').fill('哑铃')
        p.locator('.map-results button').first.click()
        card=p.locator('.eq-card')
        expect(card).to_be_visible()
        card.get_by_role('button',name='全部动作').click()
        expect(card).to_have_attribute('data-mode','full')
        self.android_back()
        expect(card).to_have_attribute('data-mode','default')
        self.android_back()
        expect(card).to_have_count(0)

    def test_browser_equipment_variants_back_returns_to_details(self):
        self.seed()
        p=self.p
        p.get_by_role('button',name='地图',exact=True).click()
        p.get_by_role('searchbox').fill('飞鸟夹胸')
        p.locator('.map-results button').first.click()
        card=p.locator('.eq-card')
        expect(card).to_have_attribute('data-mode','default')
        chosen=card.locator('button[aria-description]')
        expect(chosen).to_have_count(1)
        chosen.click()
        expect(card).to_have_attribute('data-mode','variants')
        self.back()
        expect(card).to_have_attribute('data-mode','default')
        self.back()
        expect(card).to_have_count(0)

del entry

if __name__=='__main__':
    unittest.main()
