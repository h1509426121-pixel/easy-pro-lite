"""Synthetic health archive stress on actual body/history/action analysis routes."""
import sys,time,json,os
from pathlib import Path
from functools import partial
from threading import Thread
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy
fixture=SourceFileLoader('mrfixture',str(Path(__file__).with_name('ux-muscle-readiness.py'))).load_module()
dist=Path(sys.argv[1]).resolve()
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)));Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
  c=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',locale='zh-CN',service_workers='block',reduced_motion='reduce')
  c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
  p=c.new_page();p.set_default_timeout(30000);errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
  doc=fixture.training_document();pid=doc['profiles'][0]['id'];p.clock.set_fixed_time(fixture.NOW);seed_legacy(p,doc);p.goto(url)
  btn=lambda name:p.get_by_role('button',name=name,exact=True)
  btn('数据').tap();btn('肌群与恢复').tap();expect(p.locator('.mr-panel')).to_be_visible();btn('关闭').tap()
  p.evaluate("""async ({pid,n})=>new Promise((resolve,reject)=>{let q=indexedDB.open('easy-pro-health-v1',2);q.onerror=()=>reject(q.error);q.onsuccess=()=>{let db=q.result,tx=db.transaction('records','readwrite'),s=tx.objectStore('records');for(let i=0;i<n;i++){let day=new Date(Date.UTC(2026,11,29)-Math.floor(i/400)*86400000).toISOString().slice(0,10);s.put({id:'synthetic-heart-'+i,profileId:pid,sourceId:'fixture',kind:'heart_rate',day,normalizedValue:65,normalizedUnit:'bpm',source:'mi_fitness',startTime:new Date(Date.parse(day+'T00:00:00Z')+(i%400)*180000).toISOString(),qualityFlags:[]})}s.put({id:'synthetic-body',profileId:pid,sourceId:'fixture',kind:'body_comp',day:'2026-12-29',normalizedValue:73.2,normalizedUnit:'kg',source:'mi_fitness',meta:{weightKg:73.2,bodyFatRate:19.4},qualityFlags:[]});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)}})""",{'pid':pid,'n':40000})
  p.reload();btn('数据').tap();p.wait_for_timeout(300)
  cdp=c.new_cdp_session(p);cdp.send('Emulation.setCPUThrottlingRate',{'rate':4})
  p.evaluate("""()=>{window.rawReads=0;const orig=IDBIndex.prototype.getAll;IDBIndex.prototype.getAll=function(...args){if(this.objectStore.name==='records'&&this.name==='by_profile')window.rawReads++;return orig.apply(this,args)};window.tasks=[];new PerformanceObserver(l=>window.tasks.push(...l.getEntries().map(e=>({start:e.startTime,duration:e.duration})))).observe({type:'longtask',buffered:false})}""")
  data=[]
  for title,selector in [('全部身体数据','[aria-label="综合身体指标"]'),('训练历史','[aria-label="历史分析"]')]:
   raw_before=p.evaluate('window.rawReads');start=p.evaluate('performance.now()');t=time.monotonic();btn(title).tap();expect(p.get_by_role('dialog',name=title)).to_be_visible()
   expect(p.locator(selector)).to_be_visible(timeout=30000)
   first_ready=round((time.monotonic()-t)*1000)
   if title=='训练历史':
    detail=p.locator(selector).locator('summary').filter(has_text='历史训练日')
    expect(detail).to_be_visible(timeout=30000)
    p.wait_for_timeout(300)
    reads_before_disclosure=p.evaluate('window.rawReads')-raw_before
    if os.getenv('REQUIRE_LAZY')=='1':assert reads_before_disclosure==0,reads_before_disclosure
    detail.tap()
    expect(p.locator(selector).locator('.analysis-stats')).to_be_visible(timeout=30000)
   elapsed=(time.monotonic()-t)*1000;p.wait_for_timeout(300)
   content=p.locator(selector).inner_text();duration=p.evaluate('s=>Math.max(0,...tasks.filter(x=>x.start>=s).map(x=>x.duration))',start)
   row={'route':title,'entry_ready_ms':first_ready,'ready_ms':round(elapsed),'longest_task_ms':duration,'text':content,'raw_reads_before_disclosure':reads_before_disclosure if title=='训练历史' else p.evaluate('window.rawReads')-raw_before};data.append(row);print(row,flush=True)
   btn('关闭').tap()
  assert not errors,errors
  b.close()
  Path(sys.argv[2]).write_text(json.dumps(data,ensure_ascii=False,indent=2))
finally:server.shutdown();server.server_close()
