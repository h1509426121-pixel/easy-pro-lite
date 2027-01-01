"""Real Chromium: body values stay intact at narrow size and increased font."""
import os,sys
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy,legacy_document
ROOT=Path(__file__).resolve().parents[1]
DIST=Path(os.environ.get('BODY_COPY_DIST',ROOT/'dist')).resolve()
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(DIST)))
Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
doc=legacy_document('合成甲');pid=doc['profiles'][0]['id'];doc['bodyStats']=[dict(id='body-1',profileId=pid,day='2026-12-29',weight=102.85,bodyFat=18.7,skeletalMuscle=34.12)]
out=os.environ.get('BODY_COPY_SHOTS')
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
  for w,h,theme,large in [(320,640,'dark',True),(360,800,'light',False),(414,896,'light',True)]:
   c=b.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,color_scheme=theme,timezone_id='Asia/Shanghai',service_workers='block')
   c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
   p=c.new_page();p.clock.set_fixed_time('2026-12-29T13:00:00+08:00');seed_legacy(p,doc);p.goto(url)
   if large:p.add_style_tag(content='html{font-size:125%!important}')
   p.get_by_role('button',name='数据',exact=True).click();p.wait_for_timeout(350)
   vals=p.locator('.data-body-card .body-value strong');expect(vals).to_have_count(3)
   assert vals.all_text_contents()==['102.85','18.7','34.12']
   boxes=vals.evaluate_all("""els=>els.map(e=>{const r=document.createRange();r.selectNodeContents(e);return {text:e.textContent,lines:[...r.getClientRects()].map(x=>({x:x.x,y:x.y,right:x.right})),right:e.closest('.body-cell').getBoundingClientRect().right}})""")
   if out:
    Path(out).mkdir(exist_ok=True,parents=True);p.screenshot(path=str(Path(out)/f'body-{w}-{theme}.png'))
   assert all(len(item['lines'])==1 and item['lines'][0]['right']<=item['right']+1 for item in boxes),boxes
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
   c.close();print('PASS',w,theme,large,flush=True)
  b.close()
finally:server.shutdown()
