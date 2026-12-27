"""Synthetic day-plan regression: same actual sheet from two no-map profiles.
Build first. CHROMIUM_PATH points to any local Chromium; never access live data.
SCREENSHOT_DIR optionally receives two real screenshots of the action picker.
"""
from os import environ
from pathlib import Path
import runpy
import unittest
from playwright.sync_api import expect
from ux_first_launch import legacy_document, seed_legacy

Shell = runpy.run_path(str(Path(__file__).with_name("fix-shell-ui.test.py")))["TestShell"]

class UnifiedWeek(unittest.TestCase):
    setUpClass = classmethod(Shell.setUpClass.__func__)
    tearDownClass = classmethod(Shell.tearDownClass.__func__)

    def test_same_editor_without_map(self):
        snapshots=[]
        for kind in ("former-mapped","independent"):
            with self.subTest(kind=kind):
                page=self.browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,device_scale_factor=2)
                page.route("**/*",lambda route:route.continue_() if route.request.url.startswith(self.url) else route.abort())
                try:
                    page.clock.install(time="2026-12-14T12:00:00")
                    doc=legacy_document("训练者")
                    if kind=="former-mapped":
                        doc["profiles"].append({"id":"second-fixture","name":"另一位"})
                    else: doc["profiles"][0]["gymMode"]="generic"
                    page.add_init_script("""if(location.hostname==='127.0.0.1' && !localStorage.getItem('easy-pro-device-v1'))
                        localStorage.setItem('easy-pro-device-v1',JSON.stringify({gymModeByProfile:{'synthetic-legacy-profile':'generic'}}));""")
                    seed_legacy(page,doc)
                    page.goto(self.url)
                    page.get_by_role("tab",name="周计划").click()
                    expect(page.get_by_role("button",name="方案管理")).to_be_visible()
                    expect(page.locator(".week-strip [role=tab]")).to_have_count(7)
                    page.get_by_role("button",name="编辑 周一").click()
                    page.get_by_role("button",name="添加动作").click()
                    dlg=page.get_by_role("dialog",name="添加动作")
                    dlg.get_by_role("searchbox").fill("杠铃深蹲")
                    button=dlg.get_by_role("button",name="杠铃深蹲",exact=True)
                    expect(button).to_be_visible()
                    if environ.get("SCREENSHOT_DIR"):
                        out=Path(environ["SCREENSHOT_DIR"]);out.mkdir(parents=True,exist_ok=True)
                        page.screenshot(path=str(out/(kind+"-week-picker.png")),animations="disabled")
                    button.click()
                    page.get_by_role("button",name="保存计划",exact=True).click()
                    rows=page.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).plans[0].days[1].moves")
                    self.assertEqual(rows[:-1],doc["plans"][0]["days"]["1"]["moves"])
                    snapshots.append(rows[-1])
                finally: page.close()
        self.assertEqual(snapshots,[{"id":"preset:barbell-squat","name":"杠铃深蹲","targetSets":3}]*2)

del Shell
if __name__=="__main__":unittest.main()
