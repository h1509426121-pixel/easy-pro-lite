"""Isolated edge layout smoke: long name, many sets, larger text and simulated safe insets."""
import json,sys,os
from pathlib import Path
from threading import Thread
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import legacy_document,seed_legacy
root=Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'dist')));Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
d=legacy_document('合成测试用户')
d['profiles'].append({'id':'synthetic-other','name':'合成搭子'})
d['plans'][0]['days']['1']['moves'][0]['name']='坐姿单侧长名称器械动作压力测试不截断'
d['plans'][0]['days']['1']['moves'][0]['target']='12 组 × 10–12 次'
out=Path(os.environ.get('EDGE_EVIDENCE','/tmp/ui-handoff-edges'));out.mkdir(exist_ok=True)
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/headless/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in [360,430]:
  for theme in ['light','dark']:
   c=browser.new_context(viewport={'width':width,'height':850},color_scheme=theme,is_mobile=True,has_touch=True,service_workers='block',timezone_id='Asia/Shanghai',reduced_motion='reduce')
   c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
   p=c.new_page();seed_legacy(p,d);p.clock.set_fixed_time('2026-12-28T12:00:00+08:00');p.goto(url)
   expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
   p.evaluate("""() => {const e=document.documentElement;e.style.fontSize='150%';e.style.setProperty('--safe-top','24px');e.style.setProperty('--safe-bottom','24px')}""")
   p.wait_for_timeout(150)
   m=p.locator('[data-screen=today] .moves .move').first
   expect(m.locator('.continuous-track')).to_be_visible()
   check=m.evaluate("""e=>{const n=e.querySelector('.move-name'),b=e.querySelector('.add-set').getBoundingClientRect(),r=n.getBoundingClientRect(),p=e.querySelector('.continuous-track').getBoundingClientRect();return {n:r.right,b:b.left,t:p.right,inside:b.right<=e.closest('.moves').getBoundingClientRect().right+1,wrapped:n.offsetHeight>parseFloat(getComputedStyle(n).lineHeight),button:b.width}}""")
   assert check['n']<=check['b']+1 and check['t']<=check['b']+1 and check['inside'] and check['wrapped'] and check['button']==48,check
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
   p.screenshot(path=str(out/f'{width}-{theme}-训练-150.png'))
   p.get_by_role('button',name='数据',exact=True).click();p.wait_for_timeout(150)
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
   p.locator('[data-screen=data]').evaluate('e=>e.scrollTop=e.scrollHeight')
   assert p.locator('[data-screen=data] .data-history-card').bounding_box()['y'] + p.locator('[data-screen=data] .data-history-card').bounding_box()['height'] <= p.locator('.tabs').bounding_box()['y']+1
   p.get_by_role('button',name='设置',exact=True).click();p.wait_for_timeout(150)
   row=p.locator('[data-theme-row]');expect(row).to_be_visible()
   chips=row.locator('.chip').evaluate_all("""els=>els.map(e=>{const b=e.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(e);const t=range.getBoundingClientRect();return {text:e.textContent,visible:t.left>=b.left-1&&t.right<=b.right+1&&b.right<=innerWidth+1}})""")
   assert len(chips)==3 and all(x['visible'] for x in chips),chips
   p.screenshot(path=str(out/f'{width}-{theme}-设置-150.png'))
   c.close();print('PASS edge',width,theme,flush=True)
 browser.close()
server.shutdown()
