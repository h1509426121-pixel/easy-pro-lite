"""Actual release-artifact acceptance for the approved compact weekly plan.
Uses synthetic data only; all external network blocked.
"""
import json
import os
from pathlib import Path
import runpy
import unittest
from playwright.sync_api import expect
from ux_first_launch import legacy_document, seed_legacy

Shell = runpy.run_path(str(Path(__file__).with_name("fix-shell-ui.test.py")))["TestShell"]

class MinimalWeek(unittest.TestCase):
    setUpClass = classmethod(Shell.setUpClass.__func__)
    tearDownClass = classmethod(Shell.tearDownClass.__func__)

    def test_compact_calendar_and_notes(self):
        for width in (320, 375, 390, 430):
            for theme in ("light", "dark"):
                with self.subTest(width=width, theme=theme):
                    p = self.browser.new_page(viewport={"width":width,"height":817}, is_mobile=True, has_touch=True, device_scale_factor=2, color_scheme=theme)
                    p.route("**/*",lambda r:r.continue_() if r.request.url.startswith(self.url) else r.abort())
                    try:
                        p.clock.install(time="2026-12-28T12:00:00")
                        doc = legacy_document("何")
                        doc["profiles"].append({"id":"synthetic-other","name":"玉"})
                        day = doc["plans"][0]["days"]["1"]
                        day.update(title="胸背训练",manualTitle="胸背训练",note="保持稳定，组间休息90秒。",moves=[
                          {"id":"preset:bench-press","name":"平板杠铃卧推","target":"4 组 × 6–10 次（保留约两次余力）"},
                          {"id":"preset:lat-pulldown","name":"高位下拉","target":"3 组 × 8–12 次"},
                          {"id":"preset:seated-cable-row","name":"坐姿绳索划船","target":"3 组 × 10–12 次"},
                          {"id":"preset:pec-deck-fly","name":"器械夹胸","target":"3 组 × 10–15 次"},
                          {"id":"preset:cable-lateral-raise","name":"绳索侧平举","target":"3 组 × 12–20 次"},
                          {"id":"preset:hammer-curl","name":"哑铃锤式弯举","target":"3 组 × 10–12 次"},
                        ])
                        seed_legacy(p, doc)
                        p.goto(self.url)
                        p.get_by_role("tab",name="周计划").click()
                        week=p.locator(".week-calendar")
                        expect(week.locator(".week-calendar-head")).to_have_count(0)
                        expect(week.locator(".week-menu")).to_have_count(0)
                        expect(p.locator(".training-nav .week-menu")).to_be_visible()
                        expect(week.locator("[role=tab] strong")).to_have_text(["28","29","30","31","1","2","3"])
                        expect(week.get_by_role("tab",name="2027年1月1日 周五 · 训练日")).to_be_visible()
                        expect(p.locator(".week-day-content .plan-rows li")).to_have_count(6)
                        expect(p.get_by_text("6 个动作 · 19 组",exact=True)).to_be_visible()
                        notes=p.locator(".week-training-notes")
                        expect(notes.locator("summary")).to_have_text("训练备注")
                        expect(notes).not_to_have_attribute("open","")
                        expect(notes.get_by_text("保持稳定，组间休息90秒。")).not_to_be_visible()
                        self.assertTrue(p.evaluate("document.documentElement.scrollWidth <= innerWidth"))
                        before=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
                        if width==375 and os.environ.get("SCREENSHOT_DIR"):
                            Path(os.environ["SCREENSHOT_DIR"]).mkdir(exist_ok=True,parents=True)
                            p.screenshot(path=str(Path(os.environ["SCREENSHOT_DIR"])/f"week-{theme}.png"),animations="disabled")
                        notes.locator("summary").click()
                        expect(notes.get_by_text("保持稳定，组间休息90秒。")).to_be_visible()
                        expect(notes.get_by_text("保留约两次余力",exact=False)).to_be_visible()
                        notes.locator("summary").click()
                        p.get_by_role("button",name="方案管理").click()
                        expect(p.get_by_role("dialog").get_by_role("button",name="重命名方案")).to_be_visible()
                        p.get_by_role("dialog").get_by_role("button",name="关闭").click()
                        p.get_by_role("button",name="编辑 周一").click()
                        expect(p.get_by_role("dialog",name="编辑计划")).to_be_visible()
                        p.get_by_role("button",name="关闭编辑").click()
                        p.get_by_role("tab",name="周三",exact=False).click()
                        expect(p.locator(".week-training-notes")).to_have_count(0)
                        p.get_by_role("tab",name="周一",exact=False).click()
                        expect(notes).not_to_have_attribute("open","")
                        p.get_by_role("tab",name="今日训练").click()
                        expect(p.locator(".training-nav .week-menu")).to_have_count(0)
                        p.get_by_role("tab",name="周计划").click()
                        expect(p.locator(".training-nav .week-menu")).to_be_visible()
                        after=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
                        self.assertEqual(before,after)
                    finally:
                        p.close()

del Shell
if __name__=="__main__":unittest.main()
