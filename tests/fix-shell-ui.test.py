"""Optional browser regression. npm run build; pip install playwright; playwright install chromium;
python tests/fix-shell-ui.test.py. Set CHROMIUM_PATH to use an existing browser."""
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from os import environ
from pathlib import Path
from threading import Thread
import unittest
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import seed_legacy

class QuietFiles(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

class TestShell(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        dist = Path(__file__).resolve().parents[1] / "dist"
        assert (dist / "index.html").is_file(), "npm run build first"
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietFiles, directory=str(dist)))
        Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}/"
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(executable_path=environ.get("CHROMIUM_PATH") or None)
    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()
        cls.server.shutdown()
        cls.server.server_close()
    def setUp(self):
        self.page = self.browser.new_page()
        self.page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(self.url) else r.abort())
    def tearDown(self):
        self.page.close()
    def fail_map_render(self, page):
        # The map is now statically bundled, so blocking a former lazy chunk
        # cannot exercise its error boundary. Inject a failure only when the
        # real map viewport sets up its observer; other pages remain untouched.
        page.evaluate("""() => {
            const observe = ResizeObserver.prototype.observe;
            ResizeObserver.prototype.observe = function(node, ...args) {
                if (node.classList.contains('map-viewport')) throw Error('synthetic map renderer failure');
                return observe.call(this, node, ...args);
            };
        }""")

    def test_bad_map_render_does_not_take_down_training_and_reload_recovers(self):
        page = self.page
        seed_legacy(page)
        page.goto(self.url)
        self.fail_map_render(page)
        tab = page.get_by_role("button", name="地图", exact=True)
        tab.click(timeout=4000)
        expect(page.get_by_role("alert")).to_contain_text("地图暂时无法显示", timeout=3000)
        page.get_by_role("button", name="返回训练").click()
        expect(page.get_by_role("tab", name="今日训练")).to_be_visible()
        tab.click()
        page.get_by_role("button", name="重新载入应用").click()
        page.get_by_role("button", name="地图", exact=True).click()
        expect(page.get_by_role("searchbox", name="搜索器械")).to_be_visible()
        expect(page.get_by_role("alert")).to_have_count(0)
    def test_bad_map_render_cannot_reload_over_an_unsaved_set(self):
        page = self.page
        seed_legacy(page)
        page.goto(self.url)
        page.get_by_role("button", name="选择自由加练动作", exact=True).click()
        page.get_by_role("searchbox",name="搜索动作，或输入新动作名称",exact=True).fill("哑铃弯举")
        page.get_by_role("button", name="哑铃弯举", exact=False).first.click()
        page.locator(".record-set-sheet .more-options summary").click()
        page.get_by_placeholder("可不填").fill("synthetic-unsaved-note")
        page.get_by_role("button", name="更换", exact=True).click()
        self.fail_map_render(page)
        page.get_by_role("button", name="去地图自选其他器械").click()
        alert = page.get_by_role("alert")
        expect(alert).to_contain_text("地图暂时无法显示")
        expect(alert.get_by_role("button", name="重新载入应用")).to_have_count(0,timeout=1500)
        alert.get_by_role("button", name="返回训练").click()
        note = page.get_by_placeholder("可不填")
        if not note.is_visible(): page.locator(".record-set-sheet .more-options summary").click()
        expect(note).to_have_value("synthetic-unsaved-note")

    def test_last_profile_tombstone_requires_explicit_local_recovery(self):
        page = self.page
        seed_legacy(page)
        page.goto(self.url)
        expect(page.get_by_role("button", name="设置", exact=True)).to_be_visible()
        old_id = page.evaluate("""() => {
          const key = 'easy-pro-store-v1', doc = JSON.parse(localStorage.getItem(key)), id = doc.profiles[0].id
          doc.profiles = []; doc.plans = []; doc._tombstones = {[id]: {kind:'profile', deleted:true, updatedAt:new Date().toISOString()}}
          localStorage.setItem(key, JSON.stringify(doc)); return id
        }""")
        page.reload()
        create = page.get_by_role("button", name="新建本机训练人", exact=True)
        expect(create).to_be_visible()
        self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).profiles.length"), 0)
        create.click()
        expect(page.get_by_role("button", name="设置", exact=True)).to_be_visible()
        doc = page.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
        self.assertEqual(len(doc["profiles"]), 1)
        self.assertNotEqual(doc["profiles"][0]["id"], old_id)
        self.assertIn(old_id, doc["_tombstones"])
    def test_midnight_follows_today_but_not_history(self):
        page = self.page
        page.clock.install(time="2026-12-25T23:57:00")
        seed_legacy(page)
        page.goto(self.url)
        date = page.locator(".day-date").first
        expect(date).to_contain_text("12月25日")
        page.clock.fast_forward(185000)
        expect(date).to_contain_text("12月26日")
        date.click()
        page.get_by_role("dialog").get_by_role("button", name="24", exact=False).click()
        expect(date).to_contain_text("12月24日")
        page.clock.fast_forward(86400000)
        expect(date).to_contain_text("12月24日")
    def test_nested_portals_own_focus_escape_and_restore_trigger(self):
        page = self.page
        seed_legacy(page)
        page.goto(self.url)
        settings = page.get_by_role("button", name="设置", exact=True)
        settings.click()
        for key in ["Tab"]*11 + ["Shift+Tab"]*3:
            page.keyboard.press(key)
            self.assertTrue(page.evaluate("Boolean(document.activeElement?.closest('[role=dialog]'))"))
        page.locator(".profile-card").click()
        menu = page.get_by_role("button", name="我 更多操作")
        menu.click()
        expect(page.get_by_role("dialog")).to_have_count(1)
        self.assertTrue(page.locator("#root").evaluate("el => el.inert"))
        page.keyboard.press("Escape")
        expect(menu).to_be_focused()
        page.keyboard.press("Escape")
        expect(settings).to_be_focused()
        self.assertFalse(page.locator("#root").evaluate("el => el.inert"))

if __name__ == "__main__":
    unittest.main()
