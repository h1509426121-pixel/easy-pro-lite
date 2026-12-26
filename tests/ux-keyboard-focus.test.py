from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from os import environ
from pathlib import Path
from threading import Thread
import unittest
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import complete_first_launch
class QuietFiles(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass
class KeyboardFocus(unittest.TestCase):
    def test_keyboard_only_focus_is_visible(self):
        dist=Path(__file__).resolve().parents[1]/'dist'
        server=ThreadingHTTPServer(('127.0.0.1',0),partial(QuietFiles,directory=str(dist)))
        Thread(target=server.serve_forever,daemon=True).start()
        url=f'http://127.0.0.1:{server.server_port}/'
        try:
            with sync_playwright() as pw:
                browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
                page=browser.new_page(viewport={'width':375,'height':812})
                page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
                page.goto(url)
                complete_first_launch(page)
                tab=page.get_by_role('button',name='设置',exact=True)
                tab.focus()
                page.keyboard.press('Tab')
                page.keyboard.press('Shift+Tab')
                expect(tab).to_be_focused()
                self.assertNotEqual(tab.evaluate("(el) => getComputedStyle(el).outlineStyle"),'none')
                self.assertGreaterEqual(tab.evaluate("(el) => parseFloat(getComputedStyle(el).outlineWidth)"),2)
                browser.close()
        finally:
            server.shutdown();server.server_close()
if __name__=='__main__':unittest.main()
