"""Keep an over-plan count and its unit together at narrow enlarged text."""
import os
from pathlib import Path
from threading import Thread
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import seed_legacy
root=Path(__file__).resolve().parents[1]
fixture=SourceFileLoader('recovery_fixture',str(root/'tests/ux-muscle-readiness.py')).load_module()
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
sv=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'dist')))
Thread(target=sv.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{sv.server_port}/'
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
  for theme in ('dark','light'):
   for scale in (125,160):
    c=browser.new_context(viewport={'width':320,'height':640},color_scheme=theme,is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',service_workers='block',reduced_motion='reduce')
    c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    page=c.new_page();page.clock.set_fixed_time(fixture.NOW);seed_legacy(page,fixture.training_document());page.goto(url)
    page.add_style_tag(content=f'html{{font-size:{scale}% !important}}')
    label=page.locator('.today-view .set-progress-plan').first
    expect(label).to_contain_text('计划 3 组')
    page.wait_for_timeout(250)
    rects=label.evaluate("""e=>{const r=document.createRange();r.selectNodeContents(e);return Array.from(r.getClientRects()).map(x=>({x:x.x,y:x.y,right:x.right}))}""")
    if os.getenv('PROGRESS_SHOTS'):
     out=Path(os.environ['PROGRESS_SHOTS']);out.mkdir(exist_ok=True,parents=True);page.screenshot(path=str(out/f'{theme}-{scale}.png'))
    assert len({round(x['y']) for x in rects})==1,rects
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    c.close(); print('PASS',theme,scale,flush=True)
  browser.close()
finally:sv.shutdown();sv.server_close()
