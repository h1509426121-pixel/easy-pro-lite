"""Same-origin real published v1.0.64 -> official candidate with synthetic training
only. No production requests. Requires OLD_DIST and CHROMIUM_PATH."""
import json, os, threading, copy
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import legacy_document
ROOT=Path(__file__).resolve().parents[1]
old=Path(os.environ['OLD_DIST']).resolve()
new=ROOT/'dist'
which={'directory':old}
class H(SimpleHTTPRequestHandler):
 def __init__(self,*a,**kw): super().__init__(*a,directory=str(which['directory']),**kw)
 def log_message(self,*a):pass
 def end_headers(self):
  self.send_header('Cache-Control','no-store');super().end_headers()
server=ThreadingHTTPServer(('127.0.0.1',0),H)
threading.Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
DB='easy-pro-store-v1'; DEVICE='easy-pro-device-v1'; CLOUD='easy-pro-cloud-v1'
def local(p,k): return p.evaluate('k=>localStorage.getItem(k)',k)
def btn(p,n):return p.get_by_role('button',name=n,exact=True)
def data():
 d=legacy_document('甲');a=d['profiles'][0]['id'];b='synthetic-legacy-b'
 d['profiles'].append({'id':b,'name':'乙'})
 p=copy.deepcopy(d['plans'][0]);p.update(id='scheme:default:'+b,profileId=b,name='合成乙计划');d['plans'].append(p)
 d['sets']=[{'id':'synthetic-'+str(i),'profileId':a if i<281 else b,'day':'2026-12-25','movementId':'equipment:eq-16' if i%2 else 'preset:bench-press','movementName':'合成训练','equipmentId':'eq-16' if i%2 else 'eq-29','mode':'plates' if i%2 else 'total','weight':20+i%8,'reps':8+i%3,'perSide':False,'note':'测试原文','createdAt':'2026-12-25T01:00:00Z','updatedAt':'2026-12-25T01:00:00Z'} for i in range(513)]
 d['_syncPending']={'set:synthetic-0':True}
 dev={'theme':'system','defaultProfileId':'','lastProfileId':a,'subs':{},'gymModeByProfile':{a:'mapped',b:'mapped'}}
 cloud={'endpoint':'https://synthetic-release-fixture.invalid','anonKey':'synthetic-only','roomKey':'a'*64,'cursor':0,'stamps':{},'lastPushAt':'','offline':False}
 return {DB:json.dumps(d,ensure_ascii=False,separators=(',',':')),DEVICE:json.dumps(dev),CLOUD:json.dumps(cloud)}
def read_snapshot(p):
 version=json.loads((new/'manifest-ota.json').read_text())['appVersion']
 build=p.locator('meta[name=easy-pro-upgrade-build]').get_attribute('content')
 key=version+'@'+build
 return p.evaluate("""key=>new Promise((resolve,reject)=>{
 const req=indexedDB.open('easy-pro-local-upgrade-snapshots',1);req.onerror=()=>reject(req.error);
 req.onsuccess=()=>{const db=req.result;const tx=db.transaction('versions','readonly');const r=tx.objectStore('versions').get(key);r.onsuccess=()=>{resolve(r.result);db.close()};r.onerror=()=>reject(r.error)}
 })""",key)
def snapshot_seed(p):
 return {k:local(p,k) for k in (DB,DB+'.bak',DEVICE,CLOUD)}
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--no-sandbox','--disable-dev-shm-usage'])
 for width,theme in [(320,'light'),(375,'dark'),(430,'light')]:
  which['directory']=old;c=b.new_context(viewport={'width':width,'height':790},is_mobile=True,has_touch=True,color_scheme=theme,service_workers='block')
  p=c.new_page();p.set_default_timeout(12000);calls=[];errors=[]
  def route(r):
   if r.request.url.startswith(url):return r.continue_()
   calls.append(r.request.url);r.abort()
  p.route('**/*',route);p.on('pageerror',lambda e:errors.append(str(e)))
  p.add_init_script("""(function(){if(sessionStorage.__seed)return;sessionStorage.__seed='1';const data=%s;for(const [k,v] of Object.entries(data))localStorage.setItem(k,v)})()"""%json.dumps(data()))
  p.goto(url);expect(btn(p,'切换训练人，当前：甲')).to_be_visible()
  btn(p,'切换训练人，当前：甲').click();expect(btn(p,'切换训练人，当前：乙')).to_be_visible()
  btn(p,'地图').click();expect(p.get_by_role('searchbox',name='搜索器械')).to_be_visible()
  btn(p,'训练').click();p.get_by_role('tab',name='周计划').click();expect(p.get_by_label('周计划日历')).to_be_visible()
  p.wait_for_timeout(400)
  baseline=snapshot_seed(p);assert len(json.loads(baseline[DB])['sets'])==513
  assert json.loads(baseline[DB])['_syncPending']['set:synthetic-0']
  calls.clear()
  which['directory']=new;p.reload()
  expect(btn(p,'切换训练人，当前：乙')).to_be_visible()
  checkpoint=read_snapshot(p);assert checkpoint['version']==json.loads((new/'manifest-ota.json').read_text())['appVersion']
  assert checkpoint['buildId']==p.locator('meta[name=easy-pro-upgrade-build]').get_attribute('content')
  saved=dict(checkpoint['entries'])
  assert saved[DB]==baseline[DB] and saved[DEVICE]==baseline[DEVICE] and saved[DB+'.bak']==baseline[DB+'.bak']
  assert CLOUD not in saved
  # Preserve each row/plan and the actual pending sync queue, not just counts.
  assert local(p,DB)==baseline[DB] and local(p,CLOUD)==baseline[CLOUD], 'upgrade changed legacy bytes'
  btn(p,'切换训练人，当前：乙').click();expect(btn(p,'切换训练人，当前：甲')).to_be_visible()
  btn(p,'地图').click();expect(p.get_by_role('searchbox',name='搜索器械')).to_be_visible()
  btn(p,'训练').click();p.get_by_role('tab',name='周计划').click();expect(p.get_by_label('周计划日历')).to_be_visible()
  p.wait_for_timeout(900)
  assert local(p,DB)==baseline[DB] and local(p,CLOUD)==baseline[CLOUD]
  assert not any('supabase.co' in x or '/auth/v1/' in x for x in calls),calls
  assert any('synthetic-release-fixture.invalid/rest/v1/rpc/easy_lite_' in x for x in calls), 'legacy sync silently stopped'
  assert not errors,errors
  # Immutable snapshot is not rotated on subsequent launches.
  p.reload();expect(btn(p,'切换训练人，当前：甲')).to_be_visible()
  assert read_snapshot(p)==checkpoint
  print(f'PASS {width} {theme}: old official web asset -> candidate, 513 exact sets, both plans/map/profile switches and pending room bytes; committed local snapshot, no live network',flush=True)
  c.close()
 # Force backup failure before the new app may normalize, mount or sync.
 which['directory']=new
 c=b.new_context(viewport={'width':375,'height':790},service_workers='block');p=c.new_page();remote=[]
 p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else (remote.append(r.request.url),r.abort()))
 p.add_init_script("""(function(){const d=%s;for(const [k,v] of Object.entries(d))localStorage.setItem(k,v);Object.defineProperty(window,'indexedDB',{value:{open(){throw Error('synthetic storage failure')}}})})()"""%json.dumps(data()))
 p.goto(url)
 expect(p.get_by_role('heading',name='本机备份未完成')).to_be_visible()
 assert local(p,DB)==data()[DB] and local(p,CLOUD)==data()[CLOUD] and not remote
 btn(p,'查看可导出的备份').click();expect(btn(p,'导出救援原件')).to_be_visible()
 with p.expect_download() as download: btn(p,'导出救援原件').click()
 rescued=json.loads(download.value.path().read_text())
 assert rescued['format']=='easy-pro-upgrade-rescue-v1' and rescued['historyUnavailable'] and dict(rescued['current']['entries'])[DB]==data()[DB]
 from hashlib import sha256
 assert rescued['current']['digest']==sha256(json.dumps(rescued['current']['entries'],ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
 assert CLOUD not in dict(rescued['current']['entries']) and not rescued['snapshots']
 with p.expect_download() as download: btn(p,'导出可恢复训练文件').click()
 assert download.value.path().read_text()==data()[DB]
 assert local(p,DB)==data()[DB] and local(p,CLOUD)==data()[CLOUD] and not remote
 print('PASS denied IndexedDB: original storage unchanged and no app/network startup',flush=True)
 c.close();b.close()
server.shutdown()
