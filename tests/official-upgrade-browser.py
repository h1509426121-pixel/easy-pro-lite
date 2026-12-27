"""Same-origin official previous distribution -> candidate with synthetic training.
No production requests. Requires OLD_DIST (distinct build) and CHROMIUM_PATH.
QA_DIST overrides candidate dist; UPGRADE_WIDTHS and UPGRADE_THEMES trim matrix.
The previous distribution retains a legacy pair and its local sync configuration.
"""
import json, os, threading, copy
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import legacy_document
ROOT=Path(__file__).resolve().parents[1]
old=Path(os.environ['OLD_DIST']).resolve()
new=Path(os.environ.get('QA_DIST',ROOT/'dist')).resolve()
assert (old/'index.html').read_bytes()!=(new/'index.html').read_bytes(), 'Use a distinct old distribution, not the same build; immutable snapshots are intentionally not rotated.'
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
def data(personal=False):
 d=legacy_document('甲');a=d['profiles'][0]['id'];b='synthetic-legacy-b'
 d['profiles'].append({'id':b,'name':'乙'})
 p=copy.deepcopy(d['plans'][0]);p.update(id='scheme:default:'+b,profileId=b,name='合成乙计划');d['plans'].append(p)
 d['sets']=[{'id':'synthetic-'+str(i),'profileId':a if i<281 else b,'day':'2026-12-25','movementId':'equipment:eq-16' if i%2 else 'preset:bench-press','movementName':'合成训练','equipmentId':'eq-16' if i%2 else 'eq-29','mode':'plates' if i%2 else 'total','weight':20+i%8,'reps':8+i%3,'perSide':False,'note':'测试原文','createdAt':'2026-12-25T01:00:00Z','updatedAt':'2026-12-25T01:00:00Z'} for i in range(513)]
 # Exercise historically used custom IDs and a versioned free row without
 # converting the legacy mapped rows or changing the exact 281/232 total.
 d['movements']=[{'id':'custom:synthetic-own','name':'合成自定义训练'}]
 d['sets'][-1].update(movementId='custom:synthetic-own',movementName='合成自定义训练',equipmentId='',mode='total',weight=15,reps=9,planIntentVersion=1,planSlotId=None,loadContext='machine:合成靠墙')
 d['plans'][1]['days']['1']['moves'].append({'id':'custom:synthetic-own','name':'合成自定义训练','targetSets':4})
 d['sports']=[{'id':'sport:synthetic-0','profileId':a,'day':'2026-12-25','sportName':'游泳','duration':30,'intensity':'','note':'合成','updatedAt':'2026-12-25T01:00:00Z'}]
 d['bodyStats']=[{'id':'body:'+b+':2026-12-25','profileId':b,'day':'2026-12-25','weight':65,'bodyFat':None,'skeletalMuscle':None,'chest':None,'waist':None,'hips':None,'updatedAt':'2026-12-25T01:00:00Z'}]
 d['_syncPending']={'set:synthetic-0':True,'movement:custom:synthetic-own':True}
 if personal:
  d['profiles'][1].update(gymMode='generic',gymMap={'version':1,'stations':[
   {'id':'gym-station:synthetic-own','movementId':'custom:synthetic-own','label':'合成靠墙','loadContext':'machine:合成靠墙','mode':'total','x':2,'y':2},
   {'id':'gym-station:synthetic-curl','movementId':'preset:dumbbell-curl','label':'合成哑铃','loadContext':'standard-free-weight','mode':'dumbbell','x':1,'y':0}
  ]})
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
 matrix=[(w,t,False) for w in map(int,os.environ.get('UPGRADE_WIDTHS','320,375,390,430').split(',')) for t in os.environ.get('UPGRADE_THEMES','light,dark').split(',')]
 # Additional independent personal-map scenario in the same upgrade harness.
 matrix.append((390,'dark',True))
 for width,theme,personal in matrix:
  which['directory']=old;c=b.new_context(viewport={'width':width,'height':790},is_mobile=True,has_touch=True,color_scheme=theme,service_workers='block')
  p=c.new_page();p.set_default_timeout(12000);calls=[];errors=[]
  def route(r):
   if r.request.url.startswith(url):return r.continue_()
   calls.append(r.request.url);r.abort()
  p.route('**/*',route);p.on('pageerror',lambda e:errors.append(str(e)))
  p.add_init_script("""(function(){if(sessionStorage.__seed)return;sessionStorage.__seed='1';const data=%s;for(const [k,v] of Object.entries(data))localStorage.setItem(k,v)})()"""%json.dumps(data(personal)))
  p.goto(url);expect(btn(p,'切换训练人，当前：甲')).to_be_visible()
  btn(p,'切换训练人，当前：甲').click();expect(btn(p,'切换训练人，当前：乙')).to_be_visible()
  btn(p,'地图').click()
  if personal: expect(btn(p,'合成靠墙')).to_be_visible();expect(btn(p,'合成哑铃')).to_be_visible()
  else: expect(p.get_by_role('searchbox',name='搜索器械')).to_be_visible()
  assert p.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
  btn(p,'训练').click();p.get_by_role('tab',name='周计划').click();expect(p.get_by_label('周计划日历')).to_be_visible()
  p.wait_for_timeout(400)
  baseline=snapshot_seed(p);loaded=json.loads(baseline[DB]);seed=json.loads(data(personal)[DB])
  assert len(loaded['sets'])==513 and sum(r['profileId']==seed['profiles'][0]['id'] for r in loaded['sets'])==281
  assert all(loaded[k]==seed[k] for k in ('profiles','sets','plans','movements','sports','bodyStats'))
  assert json.loads(baseline[DB])['_syncPending']['set:synthetic-0']
  calls.clear()
  which['directory']=new;p.reload()
  expect(btn(p,'切换训练人，当前：乙')).to_be_visible()
  if personal:
   btn(p,'地图').click();expect(btn(p,'合成靠墙')).to_be_visible();expect(btn(p,'合成哑铃')).to_be_visible()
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
  print(f'PASS {width} {theme} personal={personal}: official old build -> candidate; 281+232 exact rows incl historical custom ID, plans, maps, profiles, body/sport, pending room bytes; committed local snapshot, no live network',flush=True)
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
