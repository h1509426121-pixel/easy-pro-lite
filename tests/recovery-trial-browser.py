"""Recovery real browser checks, isolated synthetic data, no external requests.
Usage: python tests/recovery-trial-browser.py DIST OUT round3|round4|round5
"""
from datetime import datetime,timedelta,timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from pathlib import Path
from threading import Thread
import json,sys,os
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy,legacy_document
fixture=SourceFileLoader('mrfixture',str(Path(__file__).with_name('ux-muscle-readiness.py'))).load_module()
dist,out,phase=Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve(),sys.argv[3]
out.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
NOW=fixture.NOW
def create(browser,doc,w=390,h=844,dark=False,large=False,init=None):
 c=browser.new_context(viewport={'width':w,'height':h},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',locale='zh-CN',service_workers='block',color_scheme='dark' if dark else 'light',reduced_motion='reduce')
 c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
 p=c.new_page();p.set_default_timeout(7000);p.clock.set_fixed_time(NOW);seed_legacy(p,doc)
 if init:p.add_init_script(init)
 errors=[];p.on('pageerror',lambda e:errors.append(str(e)));p.goto(url)
 if large:p.add_style_tag(content='html{font-size:125% !important}')
 return c,p,errors
def recovery(p):
 p.get_by_role('button',name='数据',exact=True).click()
 p.get_by_role('button',name='肌群与恢复',exact=True).click()
 return p.get_by_role('dialog',name='肌群与恢复')
def screenshot(p,name):
 p.wait_for_timeout(180); p.screenshot(path=str(out/(name+'.png')),animations='disabled')
def close(sheet):
 sheet.get_by_role('button',name='关闭',exact=True).click()
def saved(p):
 return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
def health(seed):
 # app's IndexedDB schema has already been initialized when the recovery panel loads
 return """async ({pid,day,patch})=>{await new Promise((res,rej)=>{const q=indexedDB.open('easy-pro-health-v1',2);q.onsuccess=()=>{const db=q.result;const tx=db.transaction('recovery','readwrite');tx.objectStore('recovery').put({key:pid+':'+day,profileId:pid,day,...patch});tx.oncomplete=()=>{db.close();res()};tx.onerror=()=>rej(tx.error)};q.onerror=()=>rej(q.error)})}"""
def add(doc,id,ago,slug,name,**extra):
 when=NOW-timedelta(hours=ago);stamp=when.astimezone(timezone.utc).isoformat().replace('+00:00','Z')
 row=dict(id=id,profileId=doc['profiles'][0]['id'],day=when.date().isoformat(),performedAt=stamp,createdAt=stamp,updatedAt=stamp,recordedAt=stamp,timezone='Asia/Shanghai',timeAccuracy='exact',recordSource='live',movementId='preset:'+slug,movementName=name,mode='total',weight=40,reps=10,setType='work',loadContext='machine:'+name,rir=1,perSide=False,schemaVersion=2)
 row.update(extra);doc['sets'].append(row);return row

def overview_path(b,w,h,dark=False,large=False,independent=False):
 doc=fixture.training_document() if not independent else legacy_document('合成新用户')
 doc['profiles'][0]['gymMode']='generic'
 if independent:
  for k in range(7):add(doc,'legs-'+str(k),2,'leg-press','倒蹬',weight=120)
  for k in range(5):add(doc,'lat-'+str(k),110,'lat-pulldown','高位下拉',weight=35)
  for k in range(3):add(doc,'old-'+str(k),60*24,'push-up','俯卧撑',mode='body',weight=None,loadContext='')
  for k in range(5):add(doc,'warm-'+str(k),1,'bench-press','平板杠铃卧推',setType='warmup',weight=50,loadContext='standard-free-weight')
  for k in range(4):add(doc,'plank-'+str(k),4,'plank','平板支撑',mode='body',weight=None,reps=120,loadContext='',note='估计昨天只睡了 5 小时')
  add(doc,'unmapped',3,'never-catalog','超长动作名称用于测试未映射记录与布局不会截断本来很长的动作名称',movementId='custom:fixture-unmapped',weight=30,equipmentId='',loadContext='machine:试验设备')
  add(doc,'pending',3,'leg-press','倒蹬',weight=None)
 else:
  for k in range(3):add(doc,'bench-other-'+str(k),20,'bench-press','平板杠铃卧推',loadContext='machine:另一台卧推架',weight=50)
 c,p,errors=create(b,doc,w,h,dark,large)
 sheet=recovery(p);panel=sheet.locator('.mr-panel');expect(panel).to_be_visible()
 tag=f'{phase}-{w}-'+('dark' if dark else 'light')+('-large' if large else '')
 screenshot(p,tag+'-overview');fixture.check_layout(panel)
 muscle='股四头肌' if independent else '胸大肌'
 fixture.tap_muscle(p,panel.locator('.mr-figures'),muscle);detail=panel.locator('.mr-detail')
 expect(detail).to_be_visible();expect(detail.locator('.mr-advice')).to_have_count(1)
 expect(panel.get_by_role('button',name='今天不舒服',exact=True)).to_have_count(1)
 assert detail.locator('.mr-advice').inner_text() not in ['', '可按计划尝试']
 screenshot(p,tag+'-detail');fixture.check_layout(panel)
 detail.locator('.mr-detail-advanced>summary').click();expect(detail.get_by_text('判断依据',exact=True)).to_be_visible()
 screenshot(p,tag+'-basis');fixture.check_layout(panel)
 detail.locator('.mr-performance-advanced>summary').click()
 actions=detail.locator('.mr-performance-advanced .mr-action')
 assert actions.count()>=1
 if not independent:
  assert actions.filter(has_text='平板杠铃卧推').count()==2
  expect(actions.filter(has_text='另一台卧推架')).to_be_visible()
 action=actions.first
 screenshot(p,tag+'-actions')
 action.click()
 trend=p.get_by_role('dialog',name='倒蹬 趋势' if independent else '平板杠铃卧推 趋势')
 expect(trend).to_be_visible(); screenshot(p,tag+'-trend')
 trend.get_by_text('训练记录',exact=True).click()
 trend.get_by_role('button',name=__import__('re').compile('^编辑 ')).first.click()
 edit=p.locator('.set-save')
 expect(edit).to_be_visible()
 screenshot(p,tag+'-edit')
 p.keyboard.press('Escape')
 expect(trend).to_be_visible();close(trend)
 expect(detail).to_be_visible();expect(detail.locator('.mr-advice')).to_be_visible()
 detail.get_by_role('button',name='收起肌群详情').click();expect(detail).to_have_count(0)
 expect(panel.locator('.mr-figures')).to_be_visible()
 if independent:
  panel.get_by_text('查看未纳入估算的记录',exact=True).click()
  expect(panel.get_by_text('未关联肌群',exact=False).first).to_be_visible()
  panel.get_by_role('button',name='关联肌群',exact=True).click()
  panel.get_by_role('button',name='肱二头肌关联方式，不选').click()
  mapping=p.get_by_role('dialog',name='肱二头肌关联方式',exact=True)
  mapping.get_by_role('button',name='主练',exact=True).click()
  expect(mapping).to_have_count(0)
  expect(panel.get_by_role('button',name='肱二头肌关联方式，主练')).to_have_attribute('data-choice-value','primary')
  panel.get_by_role('button',name='保存关联').click()
  expect(panel.get_by_role('button',name='关联肌群',exact=True)).to_have_count(0)
  screenshot(p,tag+'-mapped')
  # warmup-only chest is gray until the user reports local discomfort.
  expect(panel.locator('[data-muscle="胸大肌"]').first).to_have_attribute('data-state','unknown')
  panel.get_by_role('button',name='今天不舒服',exact=True).click()
  chip=panel.locator('.mr-feedback-grid').get_by_role('button',name='胸大肌',exact=True)
  chip.click()
  expect(panel.locator('[data-muscle="胸大肌"]').first).to_have_attribute('data-state','high')
  screenshot(p,tag+'-discomfort')
  panel.locator('.mr-feedback-grid').get_by_role('button',name='胸大肌 ✓',exact=True).click()
  expect(panel.locator('[data-muscle="胸大肌"]').first).to_have_attribute('data-state','unknown')
  panel.get_by_role('button',name='今天不舒服',exact=True).click()
  fixture.check_layout(panel)
 # Immutable training records including raw notes/weight/type after read, mapping, feedback.
 before={r['id']:(r['weight'],r['reps'],r.get('note',''),r.get('setType')) for r in doc['sets']}
 after={r['id']:(r['weight'],r['reps'],r.get('note',''),r.get('setType')) for r in saved(p)['sets']}
 assert before==after
 assert not errors,errors
 c.close();print('PASS',tag,'overview → muscle → basis → trend → edit → back',flush=True)

def storage_path(b):
 doc=fixture.training_document();pid=doc['profiles'][0]['id']
 c,p,errors=create(b,doc)
 sheet=recovery(p);expect(sheet.locator('.mr-panel')).to_be_visible()
 # save pre-existing illness before cold start. A delayed open must not show green before load.
 p.evaluate(health(None),dict(pid=pid,day=NOW.date().isoformat(),patch={'tags':['感冒/生病']}))
 p.reload()
 p.get_by_role('button',name='数据',exact=True).click()
 p.evaluate("""()=>{const old=indexedDB.open.bind(indexedDB);indexedDB.open=(...a)=>{const req=old(...a);return new Proxy(req,{get(t,k){const v=t[k]; return typeof v==='function'?v.bind(t):v},set(t,k,v){if(k==='onsuccess'){t.onsuccess=e=>setTimeout(()=>v.call(t,e),500);return true}t[k]=v;return true}})}}""")
 p.get_by_role('button',name='肌群与恢复',exact=True).click()
 sheet=p.get_by_role('dialog',name='肌群与恢复')
 expect(sheet.get_by_text('正在读取健康数据…')).to_be_visible()
 expect(sheet.locator('.mr-panel')).to_have_count(0)
 expect(sheet.locator('.mr-intro h3')).to_contain_text('今天优先休息')
 screenshot(p,'round4-cold-illness')
 # health store read failure after returning to foreground
 p.evaluate("""()=>{window.openBackup=indexedDB.open;indexedDB.open=()=>{throw Error('denied')};window.dispatchEvent(new Event('focus'))}""")
 expect(sheet.get_by_text('健康数据读取失败，暂不显示恢复建议。')).to_be_visible()
 expect(sheet.locator('.mr-panel')).to_have_count(0)
 screenshot(p,'round4-read-failed')
 p.evaluate("()=>{indexedDB.open=window.openBackup}")
 sheet.get_by_role('button',name='重试',exact=True).click()
 expect(sheet.locator('.mr-intro h3')).to_contain_text('今天优先休息')
 close(sheet)
 p.get_by_role('button',name='健康数据与导入',exact=True).click()
 hs=p.get_by_role('dialog',name='健康数据与导入')
 p.evaluate("""()=>{window.originalTx=IDBDatabase.prototype.transaction;IDBDatabase.prototype.transaction=function(stores,mode,...rest){if(mode==='readwrite')throw Error('disk-write-denied');return window.originalTx.call(this,stores,mode,...rest)}}""")
 records=[dict(kind='steps',day='2026-12-28',normalizedValue=5000,normalizedUnit='steps',sourceRecordId='fake-step')]
 hs.locator('input[type=file]').first.set_input_files({'name':'failure.json','mimeType':'application/json','buffer':json.dumps(records).encode()})
 expect(hs.get_by_role('alert')).to_contain_text('导入失败')
 expect(hs.get_by_text('已导入',exact=False)).to_have_count(0)
 screenshot(p,'round4-write-failed')
 p.evaluate("()=>{IDBDatabase.prototype.transaction=window.originalTx}")
 hs.locator('input[type=file]').first.set_input_files({'name':'success.json','mimeType':'application/json','buffer':json.dumps(records).encode()})
 expect(hs.get_by_text('已导入 1 条记录')).to_be_visible()
 screenshot(p,'round4-import-success')
 assert not errors,errors
 c.close();print('PASS round4 illness on cold open, read failure/retry, write failure/success',flush=True)

def profile_race_path(b):
 doc=fixture.training_document()
 doc['profiles'][0]['name']='甲'
 pid=doc['profiles'][0]['id']
 doc['profiles'].append({'id':'fixture-peer-b','name':'乙','gymMode':'generic'})
 c,p,errors=create(b,doc)
 sheet=recovery(p)
 expect(sheet.locator('.mr-panel')).to_be_visible()
 p.evaluate(health(None),dict(pid=pid,day=NOW.date().isoformat(),patch={'tags':['感冒/生病']}))
 close(sheet)
 p.evaluate("""()=>{const old=indexedDB.open.bind(indexedDB);let n=0;indexedDB.open=(...a)=>{const req=old(...a);const wait=++n<=4?900:0;return new Proxy(req,{get(t,k){const v=t[k];return typeof v==='function'?v.bind(t):v},set(t,k,v){if(k==='onsuccess'){t.onsuccess=e=>setTimeout(()=>v.call(t,e),wait);return true}t[k]=v;return true}})}}""")
 p.get_by_role('button',name='肌群与恢复',exact=True).click()
 sheet=p.get_by_role('dialog',name='肌群与恢复')
 expect(sheet.get_by_text('正在读取健康数据…')).to_be_visible()
 close(sheet)
 p.get_by_role('button',name='切换训练人，当前：甲').click()
 expect(p.get_by_role('button',name='切换训练人，当前：乙')).to_be_visible()
 p.get_by_role('button',name='肌群与恢复',exact=True).click()
 sheet=p.get_by_role('dialog',name='肌群与恢复')
 expect(sheet.locator('.mr-intro h3')).to_contain_text('数据不足')
 p.wait_for_timeout(1300)
 expect(sheet.locator('.mr-intro h3')).to_contain_text('数据不足')
 expect(sheet.locator('[data-muscle="胸大肌"]').first).to_have_attribute('data-state','unknown')
 screenshot(p,'round4-profile-b-isolated')
 close(sheet)
 p.get_by_role('button',name='切换训练人，当前：乙').click()
 p.get_by_role('button',name='肌群与恢复',exact=True).click()
 expect(sheet.locator('.mr-intro h3')).to_contain_text('今天优先休息')
 c.set_offline(True)
 p.clock.set_fixed_time(NOW+timedelta(days=1))
 p.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
 expect(sheet.locator('.mr-intro time')).to_have_attribute('datetime',(NOW+timedelta(days=1)).date().isoformat())
 expect(sheet.locator('.mr-intro h3')).not_to_contain_text('今天优先休息')
 c.set_offline(False)
 p.clock.set_fixed_time(NOW+timedelta(days=5))
 p.evaluate("document.dispatchEvent(new Event('resume'))")
 expect(sheet.locator('.mr-intro time')).to_have_attribute('datetime',(NOW+timedelta(days=5)).date().isoformat())
 expect(sheet.locator('[data-muscle="胸大肌"]').first).to_have_attribute('data-state','ready')
 screenshot(p,'round4-offline-resume')
 assert not errors,errors
 c.close();print('PASS round4 delayed profile switch, offline date change, online resume',flush=True)

with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 if phase=='round3':overview_path(b,390,844)
 elif phase=='round4':
  storage_path(b)
  profile_race_path(b)
 elif phase=='round5':
  for size in [(320,640,True,True),(360,800,False,False),(390,844,False,False),(430,932,True,False)]:overview_path(b,*size,independent=True)
 b.close()
server.shutdown()
