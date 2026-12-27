"""Isolated real mobile Chromium: automatic session boundary and rollover without a reminder."""
import os, threading
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime, timedelta, timezone
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(Path(os.environ.get('TRIAL_DIST',root/'dist')).resolve())))
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
def records(p): return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
def button(p,label): return p.get_by_role('button',name=label,exact=True)
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/easypro-test-runtime/chrome-headless-shell-linux64/chrome-headless-shell'),args=['--no-sandbox'])
    for width,theme in [(320,'light'),(430,'dark')]:
      c=b.new_context(viewport={'width':width,'height':812},has_touch=True,is_mobile=True,timezone_id='Asia/Shanghai',color_scheme=theme,service_workers='block')
      p=c.new_page();calls=[];errors=[]
      c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else (calls.append(r.request.url),r.abort()))
      p.on('pageerror',lambda e:errors.append(str(e)))
      started=datetime(2026,12,27,23,50,tzinfo=timezone(timedelta(hours=8)))
      def open_at(when):
        p.clock.set_fixed_time(when);p.reload()
        expect(button(p,'结束训练')).to_have_count(0)
      p.clock.set_fixed_time(started);p.goto(url)
      button(p,'添加动作').click();p.get_by_role('searchbox').fill('平板杠铃卧推');p.get_by_role('button',name='平板杠铃卧推',exact=False).first.click()
      p.get_by_role('spinbutton',name='重量').fill('20');p.get_by_role('spinbutton',name='次数').fill('10')
      p.locator('.set-save').click();p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===1")
      saved=records(p);reminder=p.get_by_text('上次训练还没结束',exact=True)
      open_at(started);expect(reminder).to_have_count(0)
      open_at(started+timedelta(minutes=15));expect(reminder).to_have_count(0) # new date alone does not count
      open_at(started+timedelta(hours=4));expect(reminder).to_have_count(0)
      open_at(started+timedelta(hours=4,milliseconds=1));expect(reminder).to_have_count(0)
      expect(button(p,'继续记录')).to_have_count(0);p.reload();expect(reminder).to_have_count(0)
      open_at(started+timedelta(hours=8,milliseconds=2));expect(reminder).to_have_count(0)
      expect(button(p,'结束训练')).to_have_count(0);expect(p.get_by_text('注册后换手机也不丢',exact=True)).to_have_count(0)
      p.reload();expect(reminder).to_have_count(0)
      assert records(p)==saved and not calls and not errors,(calls,errors)
      print(f'PASS {width} {theme}: immediate, midnight, 4h exact, >4h, no reminder/finish or signup, records retained')
      c.close()
    b.close()
finally:
  server.shutdown();server.server_close()
