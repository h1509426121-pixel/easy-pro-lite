"""Same-origin old version-only checkpoint -> new identified build; synthetic rows only."""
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
def data(count=513):
 d=legacy_document('甲');a=d['profiles'][0]['id'];b='synthetic-legacy-b'
 d['profiles'].append({'id':b,'name':'乙'})
 p=copy.deepcopy(d['plans'][0]);p.update(id='scheme:default:'+b,profileId=b,name='合成乙计划');d['plans'].append(p)
 d['sets']=[{'id':'synthetic-'+str(i),'profileId':a if i<281 else b,'day':'2026-12-25','movementId':'equipment:eq-16' if i%2 else 'preset:bench-press','movementName':'合成训练','equipmentId':'eq-16' if i%2 else 'eq-29','mode':'plates' if i%2 else 'total','weight':20+i%8,'reps':8+i%3,'perSide':False,'note':'测试原文','createdAt':'2026-12-25T01:00:00Z','updatedAt':'2026-12-25T01:00:00Z'} for i in range(count)]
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

def read_key(p,key):
 return p.evaluate("""key=>new Promise((resolve,reject)=>{
 const req=indexedDB.open('easy-pro-local-upgrade-snapshots',1);req.onerror=()=>reject(req.error);
 req.onsuccess=()=>{const db=req.result,r=db.transaction('versions','readonly').objectStore('versions').get(key);r.onsuccess=()=>{resolve(r.result);db.close()};r.onerror=()=>reject(r.error)}
 })""",key)
version=json.loads((old/'manifest-ota.json').read_text())['appVersion']
candidate_version=json.loads((new/'manifest-ota.json').read_text())['appVersion']
assert 'easy-pro-upgrade-build' not in (old/'index.html').read_text(), 'Use exact previous build with the old semantic-version-only checkpoint'
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--no-sandbox','--disable-dev-shm-usage'])
 c=b.new_context(viewport={'width':375,'height':790},color_scheme='light',is_mobile=True,has_touch=True,service_workers='block')
 p=c.new_page();p.clock.set_fixed_time('2026-12-27T12:00:00+08:00');p.set_default_timeout(12000);remote=[];errors=[]
 def route(r):
  if r.request.url.startswith(url):return r.continue_()
  remote.append(r.request.url);r.abort()
 p.route('**/*',route);p.on('pageerror',lambda e:errors.append(str(e)))
 d=data(512)
 p.add_init_script("""(function(){if(sessionStorage.__seed)return;sessionStorage.__seed='1';const data=%s;for(const [k,v] of Object.entries(data))localStorage.setItem(k,v)})()"""%json.dumps(d))
 p.goto(url);expect(btn(p,'切换训练人，当前：甲')).to_be_visible()
 earlier=read_key(p,version)
 assert earlier and len(json.loads(dict(earlier['entries'])[DB])['sets'])==512
 # Add one real set in the older application after its checkpoint exists.
 btn(p,'切换训练人，当前：甲').click();expect(btn(p,'切换训练人，当前：乙')).to_be_visible()
 btn(p,'训练').click();p.get_by_role('tab',name='今日训练').click()
 btn(p,'选择自由加练动作').click()
 p.get_by_role('searchbox').fill('哑铃弯举')
 p.locator('.movement-picker-body').get_by_role('button',name='哑铃弯举',exact=False).first.click()
 p.locator('.metric-input').nth(0).fill('12.5');p.locator('.metric-input').nth(1).fill('8')
 p.locator('.set-save').click();p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===513")
 current=snapshot_seed(p);assert read_key(p,version)==earlier
 which['directory']=new;p.reload();expect(btn(p,'切换训练人，当前：乙')).to_be_visible()
 build=p.locator('meta[name=easy-pro-upgrade-build]').get_attribute('content')
 key=candidate_version+'@'+build
 checkpoint=read_key(p,key)
 assert checkpoint['buildId']==build and checkpoint['version']==candidate_version and dict(checkpoint['entries'])[DB]==current[DB]
 assert len(json.loads(dict(checkpoint['entries'])[DB])['sets'])==513
 assert local(p,DB)==current[DB] and local(p,CLOUD)==current[CLOUD] and read_key(p,version)==earlier
 p.reload();expect(btn(p,'切换训练人，当前：乙')).to_be_visible();assert read_key(p,key)==checkpoint
 print('PASS old semantic-version key 512 -> new build-specific key 513: exact old checkpoint, current rows, plan, shared configuration intact',flush=True)
 # Intentionally corrupt only the test IndexedDB's current-build checkpoint.
 # Failed validation must stop before any app writes/sync and permit safe
 # export of current 513 plus the still-valid earlier 512 snapshot.
 p.evaluate("""key=>new Promise((ok,bad)=>{const r=indexedDB.open("easy-pro-local-upgrade-snapshots",1);r.onerror=()=>bad(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction("versions","readwrite"),s=tx.objectStore("versions"),req=s.get(key);req.onsuccess=()=>{s.put({...req.result,digest:"fake-bad-digest"},key)};tx.oncomplete=()=>{db.close();ok(true)};tx.onerror=()=>bad(tx.error)}})""",key)
 remote.clear();p.reload();expect(p.get_by_role('heading',name='本机备份未完成')).to_be_visible()
 btn(p,'查看可导出的备份').click();expect(btn(p,'导出救援原件')).to_be_visible()
 with p.expect_download() as download:btn(p,'导出救援原件').click()
 rescue=json.loads(download.value.path().read_text())
 assert rescue['skippedSnapshots']==1 and len(rescue['snapshots'])==1
 historical=rescue['snapshots'][0];assert historical['key']==version and historical['snapshot']['format']=='easy-pro-upgrade-rescue-subset-v1'
 from hashlib import sha256
 assert historical['snapshot']['entries']==[[DB,dict(earlier['entries'])[DB]]]
 assert historical['snapshot']['digest']==sha256(json.dumps(historical['snapshot']['entries'],ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
 assert dict(rescue['current']['entries'])[DB]==current[DB] and CLOUD not in dict(rescue['current']['entries'])
 with p.expect_download() as download:btn(p,'导出可恢复训练文件').click()
 assert download.value.path().read_text()==current[DB]
 p.get_by_text('已核对的历史训练文件',exact=True).click()
 with p.expect_download() as download:btn(p,'导出这份历史文件（512组）').click()
 assert download.value.path().read_text()==dict(earlier['entries'])[DB]
 btn(p,'重新检查').click();expect(p.get_by_role('heading',name='本机备份未完成')).to_be_visible()
 assert local(p,DB)==current[DB] and local(p,CLOUD)==current[CLOUD] and read_key(p,version)==earlier and not remote and not errors
 print('PASS corrupt new checkpoint: writes/sync stay blocked, current 513 and verified old 512 exportable; no silent restore/reset',flush=True)
 # A failed upgrade can occur with stale account archives on a shared
 # device. Never let the anonymous rescue gate reveal their contents.
 accountA='easy-pro-lite-account-v2:11111111-1111-4111-8111-111111111111:'+DB
 accountB='easy-pro-lite-account-v2:22222222-2222-4222-8222-222222222222:'+DB
 journal='easy-pro-lite-account-v2:22222222-2222-4222-8222-222222222222:easy-pro-v4-account-sync-journal'
 private={accountA:'synthetic formerly signed-out A',accountB:'synthetic active account B',journal:'synthetic private account journal','easy-pro-v2-account-auth-v1':'synthetic unused session'}
 p.evaluate("values=>{for(const [k,v] of Object.entries(values))localStorage.setItem(k,v)}",private)
 p.reload();expect(p.get_by_role('heading',name='本机备份未完成')).to_be_visible()
 btn(p,'查看可导出的备份').click();expect(btn(p,'导出救援原件')).to_be_visible()
 assert not btn(p,'导出可恢复训练文件').count()
 assert p.get_by_text('已核对的历史训练文件',exact=True).count()==0
 with p.expect_download() as private_download:btn(p,'导出救援原件').click()
 redacted=private_download.value.path().read_text()
 assert not any(v in redacted or k in redacted for k,v in private.items())
 assert json.loads(redacted)['accountDataExcluded'] and json.loads(redacted)['snapshots']==[]
 assert all(local(p,k)==v for k,v in private.items()) and local(p,DB)==current[DB] and read_key(p,version)==earlier and not remote
 print('PASS unauthenticated rescue with A/B account archives and session: no private current/old account content, no history, no restoration option, originals unchanged',flush=True)
 # Verify the explicitly exported *normal* file through the existing user
 # recovery flow in a different empty synthetic app. No automatic adoption.
 other=b.new_context(viewport={'width':375,'height':790},is_mobile=True,has_touch=True,service_workers='block')
 q=other.new_page();q.set_default_timeout(12000);unexpected=[]
 q.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else (unexpected.append(r.request.url),r.abort()))
 q.goto(url);btn(q,'设置').click();q.get_by_text('账号与备份',exact=True).click()
 def select(raw):q.locator('input[type=file]').set_input_files({'name':'synthetic-safe-recovery.json','mimeType':'application/json','buffer':raw.encode('utf8')})
 before=local(q,DB)
 select(json.dumps(rescue,ensure_ascii=False));q.wait_for_timeout(150);assert local(q,DB)==before and not btn(q,'确认替换本机数据').count()
 select(current[DB]);expect(btn(q,'确认替换本机数据')).to_be_visible()
 assert local(q,DB)==before
 btn(q,'取消').click();assert local(q,DB)==before
 select(current[DB]);btn(q,'确认替换本机数据').click()
 q.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===513")
 restored=json.loads(local(q,DB));prior=json.loads(current[DB])
 assert restored['sets']==prior['sets'] and restored['plans']==prior['plans'] and restored['profiles']==prior['profiles']
 assert not json.loads(local(q,CLOUD) or '{}').get('roomKey') and not unexpected,(local(q,CLOUD),unexpected)
 print('PASS actual file recovery: rescue envelope rejected, preview/cancel no write, explicit restore 513 exact rows/plans/profiles in isolated browser only',flush=True)
 other.close();c.close();b.close()
server.shutdown()
