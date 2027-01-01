"""Actual browser: no future or partial records falsify the trend; stored records retained."""
import json,os,sys
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy,legacy_document

dist=Path(sys.argv[1]).resolve();out=Path(sys.argv[2]).resolve();out.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
sv=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)))
Thread(target=sv.serve_forever,daemon=True).start();base=f'http://127.0.0.1:{sv.server_port}/'
doc=legacy_document('合成训练人');pid=doc['profiles'][0]['id']
def row(id,d,w,reps,note='',unit='kg'):
 return dict(id=id,profileId=pid,day=d,movementId='preset:bench-press',movementName='平板杠铃卧推',equipmentId='eq-29',mode='plates',weight=w,reps=reps,perSide=False,weightUnit=unit,note=note,createdAt=d+'T01:00:00Z',updatedAt=d+'T01:00:00Z')
doc['sets']=[
 row('kg0','2026-12-19',45,8),row('kg1','2026-12-20',40,10),row('kg2','2026-12-22',42,10),row('bad-partial','2026-12-22',888,None),
 row('estimate','2026-12-23',777,10,'估计'),row('kg3','2026-12-25',45,10),row('future','2026-12-26',999,10),
 row('lb1','2026-12-20',100,10,unit='lb'),row('lb2','2026-12-25',103,10,unit='lb'),
]
# Simulate a long training catalogue that formerly expanded the data homepage.
for i in range(40):
 doc['sets'].append(dict(row(f'archived-{i}','2026-11-01',20,10),movementId=f'custom:archived-{i}',movementName=f'历史动作{i}',equipmentId='',mode='total'))
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 try:
  for w,h,theme,large in [(320,640,'dark',True),(360,800,'light',False),(375,812,'dark',False),(390,844,'light',False),(414,896,'light',True),(430,932,'dark',False)]:
   c=b.new_context(viewport={'width':w,'height':h},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',color_scheme=theme,service_workers='block',reduced_motion='reduce')
   c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base) else r.abort())
   p=c.new_page();p.clock.set_fixed_time('2026-12-25T13:00:00+08:00');seed_legacy(p,doc);errors=[];p.on('pageerror',lambda e:errors.append(str(e)));p.goto(base)
   if large:p.add_style_tag(content='html{font-size:125%!important}')
   p.get_by_role('button',name='数据',exact=True).click()
   expect(p.get_by_text('动作趋势',exact=True)).to_have_count(0)
   expect(p.locator('.data-history-card details')).to_have_count(0)
   expect(p.locator('.data-history-card button')).to_have_count(1)
   expect(p.locator('.data-page')).not_to_contain_text('历史动作')
   assert p.locator('.data-growth-list button').count()<=5
   p.screenshot(path=str(out/f'{w}-{theme}-data-home.png'))
   btn=p.locator('.data-growth-list button').filter(has_text='平板杠铃卧推').filter(has_text='+2').filter(has_text='次').first
   btn.click();sheet=p.get_by_role('dialog').last
   sheet.get_by_text('重量',exact=True).click();chart=sheet.locator('svg.chart')
   expect(chart).to_be_visible()
   p.wait_for_timeout(250)
   p.screenshot(path=str(out/f'{w}-{theme}-trend.png'))
   # All confirmed same-unit dates remain visible. Pending 777 is accessible separately and future 999 never plots.
   ticks=chart.locator('[data-y-tick]').all_text_contents()
   assert ticks==['45','40'],ticks
   assert '999' not in chart.text_content() and '888' not in chart.text_content() and '777' not in chart.text_content()
   expect(sheet.get_by_text('待核对记录 1 条',exact=False)).to_be_visible()
   sheet.get_by_text('待核对记录 1 条',exact=False).click();expect(sheet.get_by_text('777 kg/侧',exact=True)).to_be_visible()
   p.screenshot(path=str(out/f'{w}-{theme}-pending.png'))
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
   sheet.get_by_role('button',name='关闭',exact=True).click()
   p.get_by_role('button',name='训练历史',exact=True).click();history=p.get_by_role('dialog',name='训练历史',exact=True);expect(history).to_be_visible();history.get_by_role('button',name='关闭',exact=True).click()
   snapshot=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
   assert {r['id']:(r['day'],r['weight'],r['reps'],r.get('weightUnit')) for r in snapshot}=={r['id']:(r['day'],r['weight'],r['reps'],r.get('weightUnit')) for r in doc['sets']}
   assert not errors,errors
   print('PASS',w,h,theme,large,'axis',ticks,flush=True)
   c.close()
 finally:b.close();sv.shutdown();sv.server_close()
