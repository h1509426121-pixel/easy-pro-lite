"""Regression against isolated, synthetic data; no production connections.
Usage: CHROMIUM_PATH=/tmp/chromium python tests/recovery-followup-browser.py dist OUT
"""
import sys,os,re
from pathlib import Path
from datetime import timedelta,timezone
from functools import partial
from threading import Thread
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy,legacy_document
fixture=SourceFileLoader('mrfixture',str(Path(__file__).with_name('ux-muscle-readiness.py'))).load_module()
dist,out=map(lambda p:Path(p).resolve(),sys.argv[1:3]);out.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)))
Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
NOW=fixture.NOW
def create(b,doc):
 c=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',locale='zh-CN',service_workers='block',accept_downloads=True)
 c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
 p=c.new_page();p.set_default_timeout(5000);p.clock.set_fixed_time(NOW);seed_legacy(p,doc);p.goto(url)
 return c,p
def open_sheet(p,name):
 p.get_by_role('button',name='数据',exact=True).click()
 p.get_by_role('button',name=name,exact=True).click()
 return p.get_by_role('dialog',name=name)
def read_recovery(p,pid):
 return p.evaluate("""async ({pid,day})=>new Promise((res,rej)=>{let q=indexedDB.open('easy-pro-health-v1',2);q.onsuccess=()=>{let db=q.result,tx=db.transaction('recovery'),r=tx.objectStore('recovery').get(pid+':'+day);r.onsuccess=()=>res(r.result);tx.oncomplete=()=>db.close()};q.onerror=()=>rej(q.error)})""",{'pid':pid,'day':NOW.date().isoformat()})
def stale_feedback(b):
 doc=legacy_document('合成反馈训练人');pid=doc['profiles'][0]['id'];c,p=create(b,doc)
 try:
  s=open_sheet(p,'肌群与恢复');panel=s.locator('.mr-panel');expect(panel).to_be_visible()
  panel.get_by_role('button',name='今天不舒服',exact=True).click()
  # Simulate an already committed update from another same-origin context while
  # our view is stale. The real click must change exactly one muscle key.
  p.evaluate("""async ({pid,day})=>new Promise((res,rej)=>{let q=indexedDB.open('easy-pro-health-v1',2);q.onsuccess=()=>{let db=q.result,tx=db.transaction('recovery','readwrite');tx.objectStore('recovery').put({key:pid+':'+day,profileId:pid,day,tags:['感冒/生病'],localDiscomfort:{胸大肌:true}});tx.oncomplete=()=>{db.close();res()};tx.onerror=()=>rej(tx.error)};q.onerror=()=>rej(q.error)})""",{'pid':pid,'day':NOW.date().isoformat()})
  panel.locator('.mr-feedback-grid').get_by_role('button',name='股四头肌',exact=True).click()
  expect(panel.locator('.mr-feedback-grid').get_by_role('button',name='股四头肌 ✓',exact=True)).to_be_visible()
  row=read_recovery(p,pid)
  assert row['localDiscomfort']=={'胸大肌':True,'股四头肌':True},row
  assert row['tags']==['感冒/生病'],row
  expect(panel.locator('.mr-intro h3')).to_contain_text('今天优先休息')
  panel.locator('.mr-feedback-grid').get_by_role('button',name='股四头肌 ✓',exact=True).click()
  expect(panel.locator('.mr-feedback-grid').get_by_role('button',name='股四头肌',exact=True)).to_be_visible()
  assert read_recovery(p,pid)['localDiscomfort']=={'胸大肌':True}
  p.screenshot(path=str(out/'stale-feedback.png'));print('PASS stale feedback merges local muscle flags and preserves illness')
 finally:c.close()
def blocked_export(b):
 c,p=create(b,fixture.training_document())
 try:
  p.get_by_role('button',name='数据',exact=True).click()
  p.evaluate("()=>{window.realOpen=indexedDB.open.bind(indexedDB);indexedDB.open=()=>{throw Error('test disk denied')}}")
  p.get_by_role('button',name='AI 分析导出',exact=True).click()
  s=p.get_by_role('dialog',name='AI 分析导出');expect(s.get_by_role('alert')).to_contain_text('健康数据读取失败')
  expect(s.get_by_role('button',name='复制分析摘要')).to_be_disabled()
  expect(s.get_by_role('button',name='导出分析文件')).to_be_disabled()
  s.get_by_text('高级导出',exact=True).click()
  expect(s.get_by_role('button',name='导出分表')).to_be_disabled()
  expect(s.get_by_role('button',name='完整研究数据（含分时）')).to_be_disabled()
  p.screenshot(path=str(out/'blocked-export.png'))
  p.evaluate('()=>{indexedDB.open=window.realOpen}')
  s.get_by_role('button',name='重试',exact=True).click()
  expect(s.get_by_role('button',name='复制分析摘要')).to_be_enabled()
  p.evaluate("()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__testClipboard=text}}})}")
  s.get_by_role('button',name='复制分析摘要').click()
  expect(s.get_by_text('已复制分析摘要',exact=True)).to_be_visible()
  assert p.evaluate('window.__testClipboard.length')>0
  print('PASS blocked export on failed read; retry re-enables complete export')
 finally:c.close()
def distinct_context(b):
 doc=legacy_document('合成器械训练人');pid=doc['profiles'][0]['id']
 for i,base in enumerate([10,20]):
  for j in range(3):
   when=NOW-timedelta(hours=2+i*24+j);stamp=when.astimezone(timezone.utc).isoformat().replace('+00:00','Z')
   doc['sets'].append(dict(id=f'spec-{i}-{j}',profileId=pid,day=when.date().isoformat(),performedAt=stamp,createdAt=stamp,updatedAt=stamp,timezone='Asia/Shanghai',timeAccuracy='exact',recordSource='live',movementId='preset:bench-press',movementName='平板杠铃卧推',equipmentId='eq-08',mode='plates',weight=10+i*30,reps=8,setType='work',rir=1,perSide=False,loadSnapshot={'equipmentCategory':'barbell','barWeightKg':base,'isPerSide':True,'loadVerified':True,'loadContextVersion':i+1}))
 c,p=create(b,doc)
 try:
  s=open_sheet(p,'肌群与恢复');panel=s.locator('.mr-panel');expect(panel).to_be_visible()
  fixture.tap_muscle(p,panel.locator('.mr-figures'),'胸大肌')
  d=panel.locator('.mr-detail');d.locator('.mr-performance-advanced>summary').click()
  actions=d.locator('.mr-performance-advanced .mr-action').filter(has_text='平板杠铃卧推')
  assert actions.count()==2,actions.all_text_contents()
  assert actions.nth(0).inner_text()!=actions.nth(1).inner_text()
  actions.last.scroll_into_view_if_needed()
  p.screenshot(path=str(out/'split-context.png'))
  for i in range(2):
   actions.nth(i).click()
   t=p.get_by_role('dialog',name='平板杠铃卧推 趋势');expect(t).to_be_visible()
   t.get_by_text('训练记录',exact=True).click()
   rows=t.get_by_role('button',name=re.compile('^编辑 '))
   expect(rows).to_have_count(3)
   text=' '.join(rows.all_text_contents())
   weight=10 if i==0 else 40
   assert f'{weight} kg' in text,text
   assert f'{40 if i==0 else 10} kg' not in text,text
   best=t.locator('[aria-label="训练表现"] .analysis-stat').filter(has_text='最佳表现')
   expect(best).to_contain_text(f'{weight} kg')
   expect(best).not_to_contain_text(f'{40 if i==0 else 10} kg')
   p.screenshot(path=str(out/f'context-{i}.png'))
   t.get_by_role('button',name='关闭',exact=True).click()
  print('PASS frozen equipment weight contexts separated through list, chart and history')
 finally:c.close()
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 failures=[]
 for case in (stale_feedback,blocked_export,distinct_context):
  try:case(b)
  except Exception as e:
   failures.append(case.__name__);print('FAIL',case.__name__,str(e),flush=True)
 b.close()
server.shutdown()
if failures:raise SystemExit('Failed: '+', '.join(failures))
