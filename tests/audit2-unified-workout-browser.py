"""Real local browser writes; no external auth, account, sync or telemetry.

Run on the official-mode build:
  VITE_EASY_FRIEND_RELEASE=true npm run build
  CHROMIUM_PATH=/path/to/chromium python tests/audit2-unified-workout-browser.py

A existing venue, B same legacy two-person installation with map hidden,
C independent no-map profile, D first exercise then build a personal map.
The original fixture rows are byte-for-byte compared after every actual save.
Legacy progress compatibility and new-record progress are measured separately.
"""
import os,json,traceback,sys
from copy import deepcopy
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import legacy_document

TODAY='2026-12-14'
PREV='2026-12-11'
KEY='easy-pro-store-v1'
DEVICE='easy-pro-device-v1'
OWNER='synthetic-legacy-profile'
OTHER='synthetic-secondary'
MOVE='preset:leg-press'
NAME='倒蹬'
PLAN='scheme:default:'+OWNER
SLOT=json.dumps([PLAN,1,MOVE],separators=(',',':'))
KIND=os.environ.get('AUDIT2_KIND','ABCDEFG')
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(Path(os.environ.get('AUDIT2_DIST',root/'dist')).resolve())))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
results=[]
errors=[]
def check(label, fn):
 try:
  fn()
  print('PASS',label,flush=True)
 except Exception as e:
  results.append((label,str(e)))
  print('FAIL',label,str(e),flush=True)
def record(id,day=TODAY,**kw):
 return dict(dict(id=id,profileId=OWNER,day=day,movementId=MOVE,movementName=NAME,
  equipmentId='',mode='total',weight=22,reps=8,perSide=False,note='',
  createdAt=day+'T01:00:00Z',updatedAt=day+'T01:00:00Z'),**kw)
def read(p):return p.evaluate("(key)=>JSON.parse(localStorage.getItem(key))",KEY)
def b(p,name):return p.get_by_role('button',name=name,exact=True)
def eq_value(a,z,msg=''):assert a==z,(msg,a,z)
def sheet(p):return p.locator('.record-set-sheet')
def value(p, name):return sheet(p).get_by_role('spinbutton',name=name,exact=True)
def plan_row(p):return p.get_by_role('region',name='今日动作').or_(p.locator('section.moves')).locator('article.move').first
def progress(p):return int(plan_row(p).locator('.set-progress-text').inner_text().split('/')[0].strip())
def current(p):return p.locator('[data-screen=today]')
def open_planned(p):plan_row(p).get_by_role('button',name=NAME+'，记一组').click();expect(sheet(p)).to_be_visible()
def open_other(p,name):
 b(p,'选择自由加练动作').click()
 p.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill(name)
 p.locator('.movement-picker-body').get_by_role('button',name=name,exact=False).first.click()
 expect(sheet(p)).to_be_visible()
def save(p,weight,reps,**kw):
 before=read(p)
 if weight is not None:value(p,'重量').fill(str(weight))
 else:value(p,'重量').fill('')
 value(p,'次数').fill(str(reps))
 if weight is None:expect(sheet(p).locator('.set-save')).to_have_text('先存次数，重量后补')
 sheet(p).locator('.set-save').click()
 expect(sheet(p)).to_have_count(0)
 after=read(p)
 eq_value(len(after['sets']),len(before['sets'])+1,'one real persisted group')
 eq_value(after['sets'][:-1],before['sets'],'unchanged prior groups')
 eq_value(after['plans'],before['plans'],'unchanged plan definitions')
 row=after['sets'][-1]
 for k,v in dict(profileId=OWNER,weight=weight,reps=reps,**kw).items():eq_value(row.get(k),v,k)
 return row
def switch(p,name):
 b(p,'切换训练人，当前：'+name).click()
 # Original same-device 2-person path is a one-tap switch.
 expect(b(p,'切换训练人，当前：'+('甲' if name=='乙' else '乙'))).to_be_visible()
def fixture(kind):
 d=legacy_document('甲')
 if kind in 'AB': d['profiles'].append({'id':OTHER,'name':'乙'})
 else:d['profiles'][0]['gymMode']='generic'
 d['plans'][0]['days']['1']['moves']=[dict(id=MOVE,name=NAME,targetSets=12,**({'pointId':'eq-26'} if kind in 'AB' else {}))]
 # Physical IDs are preserved in A and B. Prior unknown history is not
 # retroactively assigned a machine by building a map in D.
 physical='eq-26' if kind in 'AB' else ''
 ctx={'equipmentId':physical} if physical else {'loadContext':'machine:旧器械'}
 d['sets']=[record('prior',PREV,weight=19,**ctx),
            record('legacy-work',weight=31,**ctx),
            record('legacy-warm',weight=8,setType='warmup',**ctx),
            record('legacy-pending',weight=None,**ctx),
            record('legacy-zero',weight=0,**ctx),
            record('legacy-null',weight=44,planSlotId=None,**ctx)]
 if kind in 'AB':d['sets'].append(record('other-user',profileId=OTHER,weight=999,equipmentId='eq-26'))
 device={}
 if kind=='B':device={'gymModeByProfile':{OWNER:'generic'}}
 return d,device
def start(browser,kind,custom=None):
 doc,device=custom or fixture(kind)
 c=browser.new_context(viewport={'width':390,'height':844},has_touch=True,is_mobile=True,service_workers='block',timezone_id='Asia/Shanghai')
 calls=[];errs=[]
 def intercept(r):
  if r.request.url.startswith(url):r.continue_()
  else:calls.append(r.request.url);r.abort()
 c.route('**/*',intercept)
 raw=json.dumps(json.dumps(doc,ensure_ascii=False));dev=json.dumps(json.dumps(device))
 c.add_init_script(f"if(!localStorage.getItem('{KEY}')){{localStorage.setItem('{KEY}',{raw});localStorage.setItem('{DEVICE}',{dev});}}")
 p=c.new_page();p.on('pageerror',lambda e:errs.append(str(e)));p.set_default_timeout(6500);p.clock.install(time=TODAY+'T12:00:00+08:00');p.goto(url)
 expect(current(p)).to_have_attribute('aria-hidden','false')
 return c,p,doc,calls,errs
def workout(browser,kind):
 c,p,original,calls,errs=start(browser,kind)
 try:
  r=plan_row(p)
  expect(r).to_be_visible()
  # Pre-upgrade counting policy: legacy mapped profile counts all five
  # attached historical rows, independent profile counts valid work/zero only.
  base=5 if kind in 'AB' else 2
  check(kind+' legacy raw rows and displayed progress',lambda:eq_value(progress(p),base))
  check(kind+' loaded original exactly',lambda:eq_value(read(p)['sets'],original['sets']))
  # Real save in plan via its '+' button, or in D via an existing named tile
  # that the person creates from an already-saved group at this gym.
  if kind=='D':
   b(p,'地图').click();expect(p.locator('[data-personal-gym]')).to_be_visible()
   # Current map UI may start from an empty map; use a known label for this path.
   b(p,'添加器械').click();b(p,'添加 旧器械 倒蹬').click();b(p,'添加').click()
   expect(b(p,'旧器械')).to_be_visible()
   check(kind+' building map cannot alter history',lambda:eq_value(read(p)['sets'],original['sets']))
   b(p,'旧器械').click();expect(sheet(p)).to_be_visible()
  elif kind=='A':
   # Real original shortcut: on the first navigation after mount the card
   # must open, not merely show the map with a selected layer missing.
   b(p,'定位 倒蹬').click()
   expect(p.locator('.eq-card')).to_be_visible(timeout=12000)
   b(p,'开始记组').click();expect(sheet(p)).to_be_visible()
  else:open_planned(p)
  completed=save(p,37,7)
  check(kind+' first save explicit planned attribution',lambda:eq_value((completed.get('planIntentVersion'),completed.get('planSlotId')),(1,SLOT)))
  b(p,'训练').click()
  check(kind+' valid work increments by one',lambda:eq_value(progress(p),base+1))
  open_planned(p);pending=save(p,None,9)
  check(kind+' pending stored but does not increase plan',lambda:eq_value(progress(p),base+1))
  check(kind+' pending plan attribution',lambda:eq_value((pending.get('planIntentVersion'),pending.get('planSlotId')),(1,SLOT)))
  if os.environ.get('SCREENSHOT_DIR'):
   screen_dir=Path(os.environ['SCREENSHOT_DIR']);screen_dir.mkdir(parents=True,exist_ok=True);p.screenshot(path=str(screen_dir/(kind+'-pending.png')),animations='disabled')
  open_planned(p);zero=save(p,0,10)
  check(kind+' measured zero is valid, not pending',lambda:eq_value(progress(p),base+2))
  # A different non-planned action must save explicit null in all profiles.
  open_other(p,'哑铃弯举')
  expect(sheet(p).locator('.metric-unit').filter(has_text='每只')).to_be_visible()
  free=save(p,12.5,6,movementId='preset:dumbbell-curl',mode='dumbbell')
  check(kind+' unassigned save is explicitly null',lambda:eq_value((free.get('planIntentVersion'),free.get('planSlotId')),(1,None)))
  check(kind+' unassigned/free does not increase plan',lambda:eq_value(progress(p),base+2))
  if kind in 'AB':
   check(kind+' second legacy record remains separate',lambda:eq_value(next(s for s in read(p)['sets'] if s['id']=='other-user'),original['sets'][-1]))
   switch(p,'甲');switch(p,'乙')
   check(kind+' legacy switching retains plan & progress',lambda:eq_value(progress(p),base+2))
  p.reload()
  check(kind+' persisted new valid and pending rows survive reopen',lambda:eq_value(progress(p),base+2))
  check(kind+' old rows are byte-identical after actual saves & reload',lambda:eq_value(read(p)['sets'][:len(original['sets'])],original['sets']))
  b(p,'数据').click()
  stats=p.locator('.data-summary-card[aria-label="累计训练"]')
  expect(stats.locator('.data-summary-meta')).to_have_text('7组完成 · 2组待补 · 1组热身')
  check(kind+' dashboard categories sum to all ten saved sets',lambda:eq_value(sum(int(n) for n in __import__('re').findall(r'\d+',stats.locator('.data-summary-meta').inner_text())),10))
  expect(p.locator('.data-pending-card summary')).to_have_text('2 组待补')
  check(kind+' no live calls or page errors',lambda:eq_value((calls,errs),([],[])))
  out=os.environ.get('SCREENSHOT_DIR')
  if out:
   Path(out).mkdir(parents=True,exist_ok=True);p.screenshot(path=str(Path(out)/(kind+'-data.png')))
 except Exception as e:
  results.append((kind,str(e)));print('FAIL',kind,traceback.format_exc(),flush=True)
 finally:c.close()
def choose_machine(p,name):
 b(p,'器械标记（选填）').click()
 b(p,name).click()
def choose_mode(p,name):
 options=sheet(p).locator('.more-options')
 if options.get_attribute('open') is None:options.locator('summary').click()
 b(p,'计重方式').click()
 b(p,name).click()
def weight_checks(browser):
 doc,device=fixture('C')
 # No today sets. For E's previous workouts each known station/mode is
 # deliberately different, with a recent uncertain estimate after the
 # older measured row. Record books must preserve all these original values.
 doc['sets']=[
  record('exact-total','2026-12-07',loadContext='machine:训练机甲',weight=20,reps=10),
  record('exact-plates','2026-12-08',loadContext='machine:训练机甲',mode='plates',weight=11,reps=7),
  record('another-total','2026-12-09',loadContext='machine:训练机乙',weight=83,reps=6),
  record('unresolved','2026-12-13',weight=91,reps=5),
  record('estimated','2026-12-13',loadContext='machine:训练机甲',weight=99,reps=3,note='重量估计'),
 ]
 c,p,_,calls,errs=start(browser,'C',(doc,device))
 try:
  open_planned(p)
  check('E unknown machine never guesses weight from old day',lambda:expect(value(p,'重量')).to_have_value(''))
  choose_machine(p,'训练机甲')
  choose_mode(p,'重量')
  check('E latest same-station estimate explicitly remains uncertain and weight stays blank',lambda:expect(value(p,'重量')).to_have_value(''))
  expect(sheet(p).locator('.ref-bar')).to_contain_text('99 kg')
  expect(sheet(p).locator('.ref-bar')).to_contain_text('待确认')
  expect(sheet(p).locator('.fill-btn')).to_have_count(0)
  expect(sheet(p).locator('.diff-row')).to_have_count(0)
  choose_mode(p,'单侧挂片')
  check('E switching weight series keeps each side independent',lambda:expect(value(p,'重量')).to_have_value('11'))
  expect(sheet(p).locator('.metric-unit').filter(has_text='每侧')).to_be_visible()
  choose_machine(p,'训练机乙')
  # Only a total-weight row is known for machine B. Selecting its total
  # series explicitly must get 83, never 11 from A or 99 from uncertain data.
  choose_mode(p,'重量')
  check('E other machine total load is separate',lambda:expect(value(p,'重量')).to_have_value('83'))
  expect(sheet(p).locator('.metric-unit').filter(has_text='总重')).to_be_visible()
  save(p,84,7,loadContext='machine:训练机乙',mode='total')
  # Same active workout: plus retains this station and quantity, not another.
  open_planned(p)
  expect(b(p,'器械标记（选填）')).to_contain_text('训练机乙')
  expect(value(p,'重量')).to_have_value('84')
  expect(value(p,'次数')).to_have_value('7')
  save(p,85,8,loadContext='machine:训练机乙',mode='total')
  check('E raw prior weights incl estimates are unchanged',lambda:eq_value(read(p)['sets'][:len(doc['sets'])],doc['sets']))
  check('E no live calls or page errors',lambda:eq_value((calls,errs),([],[])))
 except Exception as e:
  results.append(('E',str(e)));print('FAIL E',traceback.format_exc(),flush=True)
 finally:c.close()
def fresh_map_checks(browser):
 doc,device=fixture('D');doc['sets']=[]
 c,p,_,calls,errs=start(browser,'D',(doc,device))
 try:
  open_planned(p)
  choose_mode(p,'重量')
  initial=save(p,23,8,mode='total')
  # Record was saved deliberately without any station.
  assert not initial.get('loadContext') and not initial.get('equipmentId')
  b(p,'地图').click();b(p,'添加器械').click()
  b(p,'添加 倒蹬 倒蹬').click()
  expect(p.get_by_text('未标器械的记录：'+TODAY+' · 23 kg 总重 × 8 次',exact=False)).to_be_visible()
  p.get_by_role('textbox',name='器械名称').fill('新腿举机')
  b(p,'添加').click()
  assert read(p)['sets']==[initial]
  b(p,'新腿举机').click();expect(sheet(p)).to_be_visible()
  check('F newly named machine cannot inherit unmarked history',lambda:expect(value(p,'重量')).to_have_value(''))
  save(p,27,9,loadContext='machine:新腿举机',mode='total')
  assert read(p)['sets'][0]==initial
  b(p,'训练').click()
  check('F both paths count toward same unique plan task',lambda:eq_value(progress(p),2))
  check('F no live calls or page errors',lambda:eq_value((calls,errs),([],[])))
 except Exception as e:
  results.append(('F',str(e)));print('FAIL F',traceback.format_exc(),flush=True)
 finally:c.close()
def explicit_free_checks(browser):
 for kind in ['A','B','C','D']:
  if kind not in KIND and 'G' not in KIND:continue
  doc,device=fixture(kind)
  # A *new-format* record for this same action stored explicitly outside the
  # current plan; a subsequent '+' on that row must also stay free.
  doc['sets'].append(record('same-action-free',weight=52,
     planIntentVersion=1,planSlotId=None,**({'equipmentId':'eq-26'} if kind=='A' else {})))
  c,p,_,calls,errs=start(browser,kind,(doc,device))
  try:
   base=5 if kind in 'AB' else 2
   check(kind+' G explicit same-action free row excluded from plan',lambda:eq_value(progress(p),base))
   free=p.locator('.free-moves article.move').filter(has_text=NAME)
   expect(free).to_be_visible()
   free.get_by_role('button',name=NAME+'，记一组').click()
   nextrow=save(p,53,6)
   eq_value((nextrow.get('planIntentVersion'),nextrow.get('planSlotId')),(1,None),'explicit free continuation')
   check(kind+' G same-action free plus remains outside plan',lambda:eq_value(progress(p),base))
   check(kind+' G old and explicit free history unchanged',lambda:eq_value(read(p)['sets'][:-1],doc['sets']))
   if kind=='A':
    # Original physical-map location from the explicit free row must carry
    # the same null intent despite a unique plan movement of the same name.
    free.get_by_role('button',name='定位 '+NAME,exact=True).click()
    expect(p.locator('.eq-card')).to_be_visible(timeout=12000)
    b(p,'开始记组').click()
    located=save(p,54,5)
    eq_value((located.get('planIntentVersion'),located.get('planSlotId')),(1,None),'free intent from the physical map')
    b(p,'训练').click()
    check('A G free location -> map -> save still excludes plan',lambda:eq_value(progress(p),base))
    # Opening and closing the map card on repeated navigation must not
    # retain another person's selected station on the same device.
    b(p,'地图').click()
    p.get_by_role('searchbox',name='搜索器械').fill('臀部推蹬')
    p.locator('.map-results button').first.click();expect(p.locator('.eq-card')).to_be_visible()
    switch(p,'甲')
    expect(p.locator('.eq-card')).to_have_count(0)
    switch(p,'乙')
    expect(p.locator('.eq-card')).to_have_count(0)
    check('A G same-device map person switch closes stale card',lambda:eq_value(read(p)['sets'][:len(doc['sets'])],doc['sets']))
  except Exception as e:
   results.append((kind+' G',str(e)));print('FAIL',kind,'G',traceback.format_exc(),flush=True)
  finally:c.close()
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
  for kind in KIND:
   if kind in 'ABCD':workout(browser,kind)
  if 'E' in KIND:weight_checks(browser)
  if 'F' in KIND:fresh_map_checks(browser)
  if 'G' in KIND:explicit_free_checks(browser)
  browser.close()
finally:server.shutdown();server.server_close()
if results:
 print('FAILED',len(results),'checks:',*[label for label,_ in results],sep='\n')
 sys.exit(1)
