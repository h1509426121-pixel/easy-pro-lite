"""Run compiled RELEASE frontend in local-only Chromium. Never loads external accounts/data.
QA_DIST: new dist; QA_BASE_DIST: optional previous distribution for real same-origin upgrade.
QA_WIDTHS, QA_THEMES trim the matrix; QA_OUT contains unedited PNGs + report.json.
"""
import os, sys, re, json, copy, threading, traceback
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import legacy_document

ROOT=Path(__file__).resolve().parents[1]
DIST=Path(os.environ.get('QA_DIST', ROOT/'dist')).resolve()
OLD=Path(os.environ.get('QA_BASE_DIST',DIST)).resolve()
OUT=Path(os.environ.get('QA_OUT','/tmp/easy-unify-qa-evidence'));OUT.mkdir(parents=True,exist_ok=True)
assert (DIST/'index.html').is_file() and (OLD/'index.html').is_file()
DB='easy-pro-store-v1'; DEV='easy-pro-device-v1'; CLOUD='easy-pro-cloud-v1'
DAY='2026-12-14'; TS=DAY+'T12:00:00.000Z'; rows=[]; datasets={}; origin={'dir':DIST}
class Quiet(SimpleHTTPRequestHandler):
 def __init__(self,*args,**kwargs): super().__init__(*args,directory=str(origin['dir']),**kwargs)
 def log_message(self,*args): pass
 def end_headers(self): self.send_header('Cache-Control','no-store');super().end_headers()
server=ThreadingHTTPServer(('127.0.0.1',0),Quiet)
threading.Thread(target=server.serve_forever,daemon=True).start()
URL=f'http://127.0.0.1:{server.server_port}/'
def btn(p,n): return p.get_by_role('button',name=n,exact=True)
def value(p,key): return p.evaluate('k=>localStorage.getItem(k)',key)
def doc(p): return json.loads(value(p,DB))
def store(p,k,v): p.evaluate('([k,v])=>localStorage.setItem(k,JSON.stringify(v))',[k,v])
def write(c,p,data): p.add_init_script("if (!sessionStorage.qaSeeded) {sessionStorage.qaSeeded='yes'; for (const [k,v] of Object.entries("+json.dumps(data)+"))localStorage.setItem(k,JSON.stringify(v))}")
def makeuser(b,w,t):
 c=b.new_context(viewport={'width':w,'height':780},device_scale_factor=1,is_mobile=True,has_touch=True,color_scheme=t,service_workers='block',timezone_id='Asia/Shanghai')
 p=c.new_page();p.set_default_timeout(3500);p.clock.set_fixed_time(TS);errors=[];remote=[]
 c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(URL) else (remote.append(r.request.url),r.abort()))
 p.on('pageerror', lambda e: errors.append(str(e)))
 return c,p,errors,remote
def screen(p,lab):
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'), 'horizontal overflow'
 p.screenshot(path=str(OUT/(lab+'.png')),animations='disabled')
def training(p): btn(p,'训练').click();p.get_by_role('tab',name='今日训练').click()
def filter_visible(loc): return [i for i in loc.all() if i.is_visible()]
def photo(p,scene,suffix): screen(p,scene+'-'+suffix)
def fullpair():
 d=legacy_document('甲'); a=d['profiles'][0]['id'];b='synthetic-legacy-b'
 d['profiles'].append({'id':b,'name':'乙'})
 second=copy.deepcopy(d['plans'][0]);second.update(id='scheme:default:'+b,profileId=b);d['plans'].append(second)
 d['sets']=[{'id':f'synthetic-{i}','day':'2026-12-10','movementId':'preset:machine-curl','movementName':'器械弯举','equipmentId':'eq-07','mode':'total','weight':20+i%9,'reps':8+i%3,'perSide':False,'profileId':a if i<281 else b,'note':'合成','createdAt':'2026-12-10T09:00:00.000Z','updatedAt':'2026-12-10T09:00:00.000Z'} for i in range(513)]
 return d
def matched(d,pid):
 plan=copy.deepcopy(legacy_document()['plans'][0]);plan.update(id='scheme:default:'+pid,profileId=pid)
 plan['days']['1'].update(title='同一计划',moves=[{'id':'preset:dumbbell-curl','name':'哑铃弯举','target':'3 组 × 10 次','group':'shared'}])
 d['plans']=[item for item in d['plans'] if item.get('profileId')!=pid]+[plan]
 return d
def gym(d,pid,yes,personal):
 if yes and personal:
  d['profiles'][0]['gymMap']={'version':1,'stations':[{'id':'gym-station:qa','movementId':'preset:dumbbell-curl','label':'试验哑铃','loadContext':'standard-free-weight','mode':'dumbbell','x':0,'y':0}]}
 return {'theme':'system','lastProfileId':pid,'gymModeByProfile':{pid:'mapped' if yes and not personal else 'generic'}}
def opened(p): expect(btn(p,'设置')).to_be_visible()
def compare(tag,value,scene):
 values=datasets.setdefault(tag,{})
 values[scene]=value
def start(p,entry='选择自由加练动作'):
 add=btn(p,entry);expect(add).to_be_visible();add.click()
 search=p.get_by_role('searchbox',name='搜索动作，或输入新动作名称')
 search.fill('哑铃弯举');p.locator('.movement-picker-body').get_by_role('button',name='哑铃弯举',exact=False).first.click()
 expect(p.get_by_role('dialog',name='记组')).to_be_visible()
def check(name,fn):
 try: fn();rows.append({'test':name,'ok':True}); print('PASS',name,flush=True)
 except Exception as e:
  msg=str(e).strip()[:1000];rows.append({'test':name,'ok':False,'why':msg or traceback.format_exc().splitlines()[-3:]});print('FAIL',name,msg or traceback.format_exc().splitlines()[-3:],flush=True)
def scene(b,w,t,friend,hasmap):
 name=f'{w}-{t}-'+('friend' if friend else 'pair')+'-'+('map' if hasmap else 'nomap')
 c,p,errors,remote=makeuser(b,w,t)
 try:
  if friend:
   p.goto(URL);opened(p);d=doc(p);pid=d['profiles'][0]['id']
   assert not d['sets'] and not filter_visible(p.locator('input[type=password]')), 'first launch gated'
   if not hasmap:
    photo(p,name,'first-launch')
    landing=p.locator('[data-screen=today]').inner_text()
    compare('onboarding-'+str(w)+'-'+t,landing,name)
    check(name+' no second set of starter controls',lambda:expect(p.locator('.trial-start-row')).to_have_count(0,timeout=500))
   store(p,DB,matched(d,pid))
   d=doc(p);dv=gym(d,pid,hasmap,True);store(p,DB,d);store(p,DEV,dv);p.reload()
  else:
   d=fullpair();pid=d['profiles'][0]['id'];dv=gym(d,pid,hasmap,False)
   write(c,p,{DB:matched(d,pid),DEV:dv});p.goto(URL)
  opened(p);training(p);day=p.locator('[data-screen=today]');photo(p,name,'today')
  assert '哑铃弯举' in day.inner_text(),day.inner_text()
  assert not filter_visible(p.locator('input[type=password]'))
  label='哑铃弯举，记一组';expect(btn(p,label)).to_be_visible()
  if not hasmap:
   compare(f'{w}-{t} no-map today controls',[(i.get_attribute('aria-label') or i.inner_text()) for i in day.locator('button:visible').all()],name)
  btn(p,label).click();sheet=p.get_by_role('dialog',name='记组');expect(sheet).to_be_visible();photo(p,name,'record')
  loc=sheet.get_by_role('spinbutton');inputs=filter_visible(loc);assert len(inputs)>=2
  inputs[0].fill('12.5');inputs[1].fill('8')
  units=sheet.locator('.metric-unit').all_text_contents()
  if not hasmap:
   compare(f'{w}-{t} no-map form controls',{'fields':[i.get_attribute('aria-label') for i in inputs],'save':sheet.locator('.set-save').inner_text(),'units':units},name)
  assert any('每只' in x for x in units),('no 每只 label',units)
  before=doc(p);sheet.locator('.set-save').click();expect(sheet).to_have_count(0)
  after=doc(p);new=[r for r in after['sets'] if all(old['id']!=r['id'] for old in before['sets'])]
  assert len(new)==1 and {k:new[0].get(k) for k in ('profileId','weight','reps','movementId')}=={'profileId':pid,'weight':12.5,'reps':8,'movementId':'preset:dumbbell-curl'},new
  assert before['plans']==after['plans'] and [r for r in after['sets'] if r['id']!=new[0]['id']]==before['sets']
  assert re.search(r'1\s*/\s*3',day.inner_text()),day.inner_text()
  photo(p,name,'saved')
  repeat=btn(p,'哑铃弯举，再记一组与刚才相同')
  expect(repeat).to_be_visible(timeout=1300);repeat.click()
  repeated=doc(p)['sets'];assert len(repeated)==len(before['sets'])+2
  for prop in ['profileId','movementId','equipmentId','mode','perSide','weight','reps','loadContext','planSlotId']:
   assert repeated[-1].get(prop)==new[0].get(prop), (prop,repeated[-1],new[0])
  btn(p,'撤销').click();assert doc(p)['sets']==after['sets']
  btn(p,label).click();i=filter_visible(p.get_by_role('dialog',name='记组').get_by_role('spinbutton'))
  assert [ele.input_value() for ele in i[:2]]==['12.5','8'];btn(p,'关闭').click()
  if hasmap:
   keep=value(p,DB);btn(p,'地图').click()
   if friend:
    expect(btn(p,'试验哑铃')).to_be_visible();btn(p,'试验哑铃').click()
    sheet=p.get_by_role('dialog',name='记组');expect(sheet).to_be_visible()
    assert '每只' in sheet.inner_text() and sheet.get_by_role('spinbutton',name='重量',exact=True).input_value()=='12.5'
    btn(p,'关闭').click();btn(p,'调整位置').click();expect(btn(p,'收起地图')).to_have_count(0);btn(p,'完成').click();show='显示我的地图'
    p.evaluate("""id=>{const k='easy-pro-device-v1',d=JSON.parse(localStorage.getItem(k))||{};d.personalMapHiddenByProfile={...d.personalMapHiddenByProfile,[id]:true};localStorage.setItem(k,JSON.stringify(d))}""",pid);p.reload();opened(p);btn(p,'地图').click()
   else:
    expect(p.get_by_role('searchbox',name='搜索器械')).to_be_visible();hide='关闭这份地图';show='启用这份地图'
   if not friend:btn(p,hide).click()
   expect(btn(p,show)).to_be_visible();p.reload();opened(p);btn(p,'地图').click();expect(btn(p,show)).to_be_visible()
   btn(p,show).click();expect(btn(p,'试验哑铃') if friend else btn(p,hide)).to_be_visible();assert value(p,DB)==keep
  assert not remote and not errors,(errors,remote)
 finally:c.close()
def matched_empty_or_rest(b,w,t,friend,kind):
 name=f'{w}-{t}-'+('friend' if friend else 'pair')+'-'+kind
 c,p,errors,remote=makeuser(b,w,t)
 try:
  if friend:
   p.goto(URL);opened(p);d=doc(p);pid=d['profiles'][0]['id']
  else:
   d=fullpair();pid=d['profiles'][0]['id'];write(c,p,{DB:d,DEV:gym(d,pid,False,False)});p.goto(URL);opened(p)
  d['sets']=[]  # Same history as a first-time friend: do not compare unrelated previous-session suggestions.
  current=next(i for i in d['plans'] if i['profileId']==pid)
  if kind=='unplanned':
   current.update(active=False,archived=True)  # Last plan archived; there is no current scheme.
  elif kind in ('blank','chosen-free','historical-blank'):
   if kind=='historical-blank':d['profiles'][0].pop('planSetupEligible',None)
   else:d['profiles'][0]['planSetupEligible']=kind=='blank'
   current.update(source='blank',days={str(i):{'title':'自由安排','isFreeDay':True,'note':'','moves':[]} for i in range(1,8)})
  else:
   sample=legacy_document()['plans'][0];current.update(source=sample['source'],days=sample['days'])
   current['days']['1']=copy.deepcopy(current['days']['3'])
  store(p,DB,d);p.reload();opened(p);training(p);today=p.locator('[data-screen=today]')
  actions='添加动作' if kind in ('blank','unplanned') else '选择自由加练动作'
  assert today.get_by_role('button',name=actions,exact=True).is_visible(),today.inner_text()
  assert today.get_by_role('button',name='记其他运动',exact=True).is_visible()
  assert not any(x in today.inner_text() for x in ['查找动作','建立训练计划'])
  assert (today.locator('.rest-card').count()>0)==(kind in ('rest','chosen-free','historical-blank'))
  compare(f'{w}-{t} {kind} today controls',[(i.get_attribute('aria-label') or i.inner_text()) for i in today.locator('button:visible').all()],name)
  photo(p,name,'today');start(p,actions);sheet=p.get_by_role('dialog',name='记组');expect(sheet).to_be_visible()
  assert not filter_visible(p.locator('input[type=password]')) and not remote and not errors
 finally:c.close()
def first_visit(b):
 c,p,errors,remote=makeuser(b,375,'light')
 try:
  p.goto(URL);opened(p);original=doc(p);assert len(original['sets'])==0
  screen(p,'01-首次打开');btn(p,'添加动作').click()
  picker=p.get_by_role('dialog',name='选择动作',exact=True);expect(picker).to_be_visible()
  screen(p,'02-选择动作');picker.get_by_role('searchbox').fill('哑铃弯举')
  picker.get_by_role('button',name='哑铃弯举',exact=False).first.click()
  sheet=p.get_by_role('dialog',name='记组');expect(sheet).to_be_visible()
  sheet.get_by_role('spinbutton',name='重量',exact=True).fill('12.5')
  sheet.get_by_role('spinbutton',name='次数',exact=True).fill('8')
  # Blur via literal TAB like a dismissed soft keyboard, no save/autofill.
  sheet.get_by_role('spinbutton',name='次数',exact=True).press('Tab')
  assert '每只' in sheet.inner_text();screen(p,'03-填写第一组')
  sheet.locator('.set-save').click();p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===1")
  first=doc(p)['sets'][0];assert first['weight']==12.5 and first['reps']==8 and first['profileId']==original['profiles'][0]['id']
  expect(btn(p,'哑铃弯举，再记一组与刚才相同')).to_be_visible();screen(p,'04-第一组已记下')
  btn(p,'哑铃弯举，再记一组与刚才相同').click();assert len(doc(p)['sets'])==2
  btn(p,'撤销').click();assert doc(p)['sets']==[first];p.reload();opened(p);assert doc(p)['sets']==[first]
  assert not remote and not errors
 finally:c.close()
def upgrade(b,w,t):
 c,p,errors,remote=makeuser(b,w,t)
 try:
  d=fullpair();pid=d['profiles'][0]['id'];d['_syncPending']={'set:synthetic-0':True}
  room={'endpoint':'https://synthetic.invalid','anonKey':'synthetic-only','roomKey':'a'*64,'cursor':0,'stamps':{},'lastPushAt':'','offline':False}
  write(c,p,{DB:d,DEV:{'lastProfileId':pid,'theme':'system'},CLOUD:room});origin['dir']=OLD;p.goto(URL);opened(p)
  btn(p,'切换训练人，当前：甲').click();expect(btn(p,'切换训练人，当前：乙')).to_be_visible();training(p)
  p.get_by_role('tab',name='周计划').click();expect(p.get_by_label('周计划日历')).to_be_visible()
  btn(p,'地图').click();expect(p.get_by_role('searchbox',name='搜索器械')).to_be_visible()
  prev=value(p,DB);cfg=value(p,CLOUD);device=value(p,DEV);backup=value(p,DB+'.bak')
  old_version=json.loads((OLD/'manifest-ota.json').read_text())['appVersion']
  new_version=json.loads((DIST/'manifest-ota.json').read_text())['appVersion']
  old_build=p.locator('meta[name=easy-pro-upgrade-build]').get_attribute('content') if p.locator('meta[name=easy-pro-upgrade-build]').count() else None
  origin['dir']=DIST;p.reload();opened(p)
  new_build=p.locator('meta[name=easy-pro-upgrade-build]').get_attribute('content')
  if (old_version,old_build)!=(new_version,new_build):
   saved=p.evaluate('''v=>new Promise((ok,bad)=>{const r=indexedDB.open("easy-pro-local-upgrade-snapshots",1);
     r.onerror=()=>bad(r.error);r.onsuccess=()=>{const db=r.result,req=db.transaction("versions","readonly").objectStore("versions").get(v);
     req.onsuccess=()=>{ok(req.result);db.close()};req.onerror=()=>bad(req.error)}})''',new_version+'@'+new_build)
   assert saved and saved.get('version')==new_version and saved.get('buildId')==new_build,(old_version,new_version,saved)
   pairs=dict(saved['entries']);assert pairs[DB]==prev and pairs[DEV]==device and pairs.get(DB+'.bak')==backup and CLOUD not in pairs
   print(f'PASS pre-write backup {old_version} -> {new_version}: original store/device/recovery bytes, no cloud material',flush=True)
  expect(btn(p,'切换训练人，当前：乙')).to_be_visible();assert value(p,DB)==prev and value(p,CLOUD)==cfg
  assert len(doc(p)['sets'])==513 and d['plans']==doc(p)['plans'] and d['sets']==doc(p)['sets']
  btn(p,'切换训练人，当前：乙').click();expect(btn(p,'切换训练人，当前：甲')).to_be_visible();training(p)
  start(p);s=p.get_by_role('dialog',name='记组');i=filter_visible(s.get_by_role('spinbutton'));i[0].fill('10');i[1].fill('9');s.locator('.set-save').click()
  p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===514")
  now=doc(p);assert d['sets']==[x for x in now['sets'] if x['id'].startswith('synthetic-')] and now['plans']==d['plans']
  added=[x for x in now['sets'] if not x['id'].startswith('synthetic-')];assert len(added)==1 and added[0]['profileId']==pid
  assert not errors and all(u.startswith('https://synthetic.invalid/') for u in remote),(errors,remote)
 finally:c.close();origin['dir']=DIST
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--no-sandbox','--disable-dev-shm-usage'])
  for w in map(int,os.environ.get('QA_WIDTHS','320,375,430').split(',')):
   for t in os.environ.get('QA_THEMES','light,dark').split(','):
    for friend in [False,True]:
     for m in [False,True]:check(f'{w} {t} friend={friend} map={m}',lambda:scene(b,w,t,friend,m))
  for kind in ['blank','unplanned','rest','chosen-free','historical-blank']:
   for friend in [False,True]:check(f'matched {kind} friend={friend}',lambda:matched_empty_or_rest(b,375,'light',friend,kind))
  for k,v in datasets.items():
   if k.endswith('controls'):
    def cmp(v=v): assert len(v)==2 and list(v.values())[0]==list(v.values())[1],v
    check(k,cmp)
  check('untouched guest install → original picker → first group → repeat → undo → reload',lambda:first_visit(b))
  check('same-origin upgrade, 281+232 untouched, map/plans/switch, next record owner',lambda:upgrade(b,375,'light'))
  b.close()
finally:
 server.shutdown()
 (OUT/'report.json').write_text(json.dumps({'results':rows,'observations':datasets},indent=2,ensure_ascii=False))
if not all(r['ok'] for r in rows):sys.exit(1)
