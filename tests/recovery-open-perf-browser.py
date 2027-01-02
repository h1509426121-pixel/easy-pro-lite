"""Optional synthetic recovery-open benchmark, against an isolated production build.
Usage: CHROMIUM_PATH=/tmp/chromium python tests/recovery-open-perf-browser.py dist /tmp/profile.json
The CPU profile and screenshot are written outside the repository by default usage.
No fixed timing assertion: CPU/hardware and browser instrumentation vary.
"""
import sys,os,time,json,copy
from pathlib import Path
from datetime import timedelta,timezone
from threading import Thread
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from playwright.sync_api import sync_playwright,expect
sys.path.insert(0,str(Path(__file__).resolve().parent))
from ux_first_launch import seed_legacy
fixture=SourceFileLoader('mrfixture',str(Path(__file__).with_name('ux-muscle-readiness.py'))).load_module()
dist=Path(sys.argv[1]).resolve()
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)))
Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
doc=fixture.training_document();base=copy.deepcopy(doc['sets'])
for i in range(1,9):
 for s in base:
  row=copy.deepcopy(s)
  day=fixture.NOW-timedelta(days=28*i)+ (fixture.NOW.fromisoformat(s['performedAt'])-fixture.NOW)
  row.update(id=s['id']+f'-{i}',day=day.astimezone(fixture.NOW.tzinfo).date().isoformat(),performedAt=day.astimezone(timezone.utc).isoformat().replace('+00:00','Z'),timeAccuracy='estimated')
  for k in ['createdAt','updatedAt','recordedAt']:row[k]=row['performedAt']
  doc['sets'].append(row)
pid=doc['profiles'][0]['id']
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 c=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',locale='zh-CN',service_workers='block')
 c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
 p=c.new_page();p.set_default_timeout(30000);p.clock.set_fixed_time(fixture.NOW);seed_legacy(p,doc);p.goto(url)
 p.get_by_role('button',name='数据',exact=True).click();p.get_by_role('button',name='肌群与恢复',exact=True).click();expect(p.locator('.mr-panel')).to_be_visible();p.get_by_role('button',name='关闭',exact=True).click();p.wait_for_timeout(350)
 p.evaluate("""async ({pid,n})=>new Promise((resolve,reject)=>{let q=indexedDB.open('easy-pro-health-v1',2);q.onerror=()=>reject(q.error);q.onsuccess=()=>{let db=q.result,tx=db.transaction('records','readwrite'),s=tx.objectStore('records');for(let i=0;i<n;i++){let day=new Date(Date.UTC(2026,11,29)-Math.floor(i/1440)*86400000).toISOString().slice(0,10);s.put({id:'synthetic-heart-'+i,profileId:pid,sourceId:'fixture',kind:'heart_rate',day,normalizedValue:65,normalizedUnit:'bpm',source:'mi_fitness',startTime:day+'T00:00:00.000Z',qualityFlags:[]})}tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)}})""",{'pid':pid,'n':40000})
 p.reload();p.get_by_role('button',name='数据',exact=True).click();p.wait_for_timeout(500)
 cdp=c.new_cdp_session(p);cdp.send('Emulation.setCPUThrottlingRate',{'rate':4});cdp.send('Profiler.enable');cdp.send('Profiler.start')
 p.evaluate("""()=>{window.gaps=[];window.tasks=[];window.start=performance.now();let last=window.start;function frame(now){window.gaps.push(now-last);last=now;requestAnimationFrame(frame)}requestAnimationFrame(frame);new PerformanceObserver(l=>window.tasks.push(...l.getEntries().map(e=>({start:e.startTime,duration:e.duration})))).observe({type:'longtask',buffered:false})}""")
 start=time.monotonic();p.get_by_role('button',name='肌群与恢复',exact=True).tap();expect(p.locator('.mr-panel')).to_be_visible();elapsed=(time.monotonic()-start)*1000
 p.wait_for_timeout(500)
 print('sets',len(doc['sets']),'health',40000,'elapsed',elapsed,'measure',p.evaluate('()=>({gaps:gaps.sort((a,b)=>b-a).slice(0,8),tasks})'))
 advice=p.locator('.mr-intro h3').inner_text()
 assert advice=='胸大肌建议减量，另有4处恢复中',advice
 print('text',advice)
 prof=cdp.send('Profiler.stop')['profile'];json.dump(prof,open(sys.argv[2],'w'))
 p.screenshot(path=sys.argv[2]+'.png')
 b.close()
server.shutdown()
