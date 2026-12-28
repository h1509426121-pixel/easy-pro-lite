"""Release browser: all unified plan paths, clipboard fallbacks, no real accounts/data."""
import json, os, threading, copy
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import legacy_document,seed_legacy
DIST=Path(__file__).resolve().parents[1]/'dist'
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
s=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(DIST)))
threading.Thread(target=s.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{s.server_port}/';day='2026-12-28';db='easy-pro-store-v1'
def btn(p,name):return p.get_by_role('button',name=name,exact=True)
def dialog(p,name):return p.get_by_role('dialog',name=name,exact=True)
def doc(p):return p.evaluate('k=>JSON.parse(localStorage.getItem(k))',db)
def owner(p):return doc(p)['profiles'][0]['id']
def active(p):return next(x for x in doc(p)['plans'] if x.get('active') and x['profileId']==owner(p))
def menu(p):btn(p,'方案管理').click();return dialog(p,'方案管理')
def go(p,name):menu(p).get_by_role('button',name=name,exact=True).click()
def close(p,name):btn(dialog(p,name),'关闭').click();expect(dialog(p,name)).not_to_be_visible()
def snap(p,name):
 if os.getenv('SCREENSHOT_DIR'):
  p.wait_for_timeout(300);p.screenshot(path=str(Path(os.environ['SCREENSHOT_DIR'])/(name+'.png')),animations='disabled')
def context(b,w,t):
 c=b.new_context(viewport={'width':w,'height':844},device_scale_factor=1,is_mobile=True,has_touch=True,color_scheme=t,timezone_id='Asia/Shanghai',service_workers='block',permissions=['clipboard-read','clipboard-write'],accept_downloads=True)
 c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
 p=c.new_page();p.set_default_timeout(8000);p.clock.install(time='2026-12-28T12:00:00+08:00')
 return c,p
def week(p):p.goto(url);p.get_by_role('tab',name='周计划').click();expect(btn(p,'方案管理')).to_be_visible()
def write_clip(p,value):p.evaluate('v=>navigator.clipboard.writeText(v)',value)
def paste(p,value):
 write_clip(p,json.dumps(value,ensure_ascii=False));go(p,'导入计划');btn(dialog(p,'导入计划'),'粘贴计划').click();return dialog(p,'计划预览')
def check_menu(p,labels):
 expect(menu(p).locator('.picker-list button')).to_have_text(labels);close(p,'方案管理')
def fixture():
 d=legacy_document('何');a=d['profiles'][0]['id'];other='qa-other';d['profiles'].append({'id':other,'name':'玉'})
 d['plans'][0].update(name='每周四练');d['plans'].append({**copy.deepcopy(d['plans'][0]),'id':'other-plan','profileId':other,'name':'玉计划'})
 d['sets']=[{'id':f'qa-{i}','profileId':a if i<4 else other,'day':day,'movementId':'preset:bench-press','movementName':'平板杠铃卧推','equipmentId':'eq-29','mode':'total','weight':30 if i<4 else 987,'reps':10,'note':'','perSide':False,'createdAt':day+'T01:00:00Z','updatedAt':day+'T01:00:00Z'} for i in range(8)]
 return d
common=['新建计划','导入计划','复制给 AI']
one=common+['导出计划','重命名']
multi=one+['删除方案']
def fresh(b,w,t):
 c,p=context(b,w,t)
 try:
  week(p);original=doc(p);check_menu(p,common)
  if w==390:snap(p,'fresh-week')
  go(p,'新建计划');expect(dialog(p,'新建计划').locator('.picker-list button')).to_have_count(2)
  dialog(p,'新建计划').get_by_role('button',name='自己安排',exact=False).click()
  expect(dialog(p,'编辑计划')).to_be_visible();p.keyboard.press('Escape');expect(dialog(p,'编辑计划')).not_to_be_visible()
  assert doc(p)==original
  go(p,'复制给 AI');expect(p.get_by_text('已复制，请发给 AI',exact=True)).to_be_visible()
  assert '可用动作清单' in p.evaluate('navigator.clipboard.readText()')
  assert doc(p)==original
  # Refused clipboard -> manual fallback; invalid input cannot write.
  p.evaluate("Object.defineProperty(navigator.clipboard,'readText',{value:()=>Promise.reject(new Error('denied')),configurable:true})")
  go(p,'导入计划');btn(dialog(p,'导入计划'),'粘贴计划').click()
  q=dialog(p,'导入计划');expect(q.get_by_role('textbox',name='计划内容')).to_be_visible()
  q.get_by_role('textbox',name='计划内容').fill('无效文字');btn(q,'预览').click();expect(q.get_by_role('alert')).to_be_visible()
  assert doc(p)==original
  q.get_by_role('textbox',name='计划内容').fill(json.dumps({'name':'三日测试','days':{'1':{'moves':[{'name':'高位下拉','target':'3 组 × 10 次'}]}}},ensure_ascii=False))
  btn(q,'预览').click();preview=dialog(p,'计划预览');expect(preview.get_by_text('三日测试',exact=True)).to_be_visible()
  assert doc(p)==original
  if w==390:snap(p,'preview')
  btn(preview,'启用计划').click();expect(preview).not_to_be_visible()
  assert active(p)['name']=='三日测试' and len(active(p)['days'])==7 and doc(p)['sets']==original['sets']
  check_menu(p,multi)
  # The imported partial week must now export as valid full-file days.
  go(p,'导出计划');btn(dialog(p,'导出计划'),'复制内容').click();expect(dialog(p,'导出计划').get_by_text('已复制',exact=False)).to_be_visible()
  # Restore the browser's read API and confirm the portable file shape.
  p.evaluate("delete navigator.clipboard.readText")
  f=json.loads(p.evaluate('navigator.clipboard.readText()'));assert f['format']=='easy-pro-week-v1' and len(f['days'])==7
  close(p,'导出计划')
  p.reload();p.get_by_role('tab',name='周计划').click();expect(btn(p,'当前生效方案')).to_contain_text('三日测试')
  assert doc(p)['sets']==original['sets']
  print('PASS fresh',w,t,flush=True)
 finally:c.close()
def mapped(b,w,t):
 c,p=context(b,w,t)
 try:
  seed_legacy(p,fixture());week(p);original=doc(p);orig=active(p)
  other_plan=next(x for x in original['plans'] if x['profileId']=='qa-other')
  check_menu(p,one)
  if w==390:snap(p,'single')
  # Copy reports only the selected trainer; denied write provides manual copy.
  go(p,'复制给 AI');txt=p.evaluate('navigator.clipboard.readText()')
  assert '30 kg' in txt and '987' not in txt and '玉计划' not in txt and 'qa-other' not in txt
  p.evaluate("Object.defineProperty(navigator.clipboard,'writeText',{value:()=>Promise.reject(new Error('denied')),configurable:true})")
  go(p,'复制给 AI');expect(dialog(p,'复制给 AI').get_by_role('textbox',name='训练资料')).to_have_value(txt);close(p,'复制给 AI')
  p.evaluate("delete navigator.clipboard.writeText")
  # A new blank plan is staged until saved, no spurious switch on cancellation.
  go(p,'新建计划');dialog(p,'新建计划').get_by_role('button',name='自己安排',exact=False).click()
  expect(dialog(p,'编辑计划')).to_be_visible();assert doc(p)==original
  p.keyboard.press('Escape');expect(dialog(p,'编辑计划')).not_to_be_visible();assert doc(p)==original
  # Export and re-import exact same file with a duplicate name; no old row changes.
  go(p,'导出计划');btn(dialog(p,'导出计划'),'复制内容').click()
  expect(dialog(p,'导出计划').get_by_text('已复制',exact=False)).to_be_visible()
  f=json.loads(p.evaluate('navigator.clipboard.readText()'));assert 'profiles' not in f
  close(p,'导出计划');go(p,'导入计划')
  with p.expect_file_chooser() as fc:btn(dialog(p,'导入计划'),'选择文件').click()
  fc.value.set_files({'name':'portable.json','mimeType':'application/json','buffer':json.dumps(f,ensure_ascii=False).encode()})
  pre=dialog(p,'计划预览');expect(pre).to_be_visible();assert doc(p)==original
  btn(pre,'启用计划').click();expect(pre).not_to_be_visible();assert active(p)['name']=='每周四练 2'
  assert len(doc(p)['plans'])==len(original['plans'])+1 and doc(p)['sets']==original['sets']
  assert next(x for x in doc(p)['plans'] if x['profileId']=='qa-other')==other_plan
  check_menu(p,multi)
  new_id=active(p)['id']
  # Rename inactive plan without first switching; duplicate name consistently gets suffix.
  go(p,'重命名');dialog(p,'重命名').get_by_role('button',name='每周四练',exact=True).click()
  form=dialog(p,'重命名');form.get_by_role('textbox',name='方案名称').fill('每周四练 2')
  btn(form,'保存').click();expect(form).not_to_be_visible()
  assert active(p)['id']==new_id
  renamed=next(x for x in doc(p)['plans'] if x['id']==orig['id']);assert renamed['name']=='每周四练 2 2'
  # Selected weekday and explicit scope are used for single-day import.
  before=copy.deepcopy(active(p))
  p.get_by_role('tab',name='周二',exact=False).click()
  pre=paste(p,{'weekday':2,'moves':[{'name':'高位下拉','target':'4 组 × 10 次'}]})
  expect(btn(pre,'替换周二计划')).to_be_visible()
  btn(pre,'替换周二计划').click()
  after=active(p);assert after['id']==before['id'] and after['days']['2']['moves'][0]['targetSets']==4
  assert {k:v for k,v in after['days'].items() if k!='2'}=={k:v for k,v in before['days'].items() if k!='2'}
  # Confirming active deletion names next plan; cancel preserves current.
  go(p,'删除方案');dialog(p,'删除方案').get_by_role('button',name='每周四练 2 在用',exact=True).click()
  confirm=dialog(p,'删除方案');expect(confirm.get_by_text('删除后启用「每周四练 2 2」')).to_be_visible()
  btn(confirm,'取消').click();assert active(p)['id']==new_id
  # Delete old inactive plan without swapping active; only plan removed.
  go(p,'删除方案');dialog(p,'删除方案').get_by_role('button',name='每周四练 2 2',exact=True).click()
  confirm=dialog(p,'删除方案');expect(confirm.get_by_text('训练记录不受影响')).to_be_visible()
  btn(confirm,'确认删除').click();expect(confirm).not_to_be_visible();assert active(p)['id']==new_id
  assert doc(p)['sets']==original['sets'] and next(x for x in doc(p)['plans'] if x['profileId']=='qa-other')==other_plan
  saved=copy.deepcopy(doc(p));go(p,'新建计划');dialog(p,'新建计划').get_by_role('button',name='自己安排',exact=False).click()
  editor=dialog(p,'编辑计划');expect(editor).to_be_visible();assert doc(p)==saved
  btn(editor,'添加动作').click();picker=dialog(p,'添加动作');picker.get_by_role('searchbox').fill('高位下拉');picker.get_by_role('button',name='高位下拉',exact=True).click()
  assert doc(p)==saved
  btn(editor,'保存计划').click();expect(editor).not_to_be_visible()
  created=active(p);assert created['id']!=new_id and created['days']['2']['moves'][0]['id']=='preset:lat-pulldown'
  assert doc(p)['sets']==original['sets']
  go(p,'删除方案');dialog(p,'删除方案').get_by_role('button',name=created['name']+' 在用',exact=True).click()
  confirm=dialog(p,'删除方案');expect(confirm.get_by_text('删除后启用「每周四练 2」')).to_be_visible()
  btn(confirm,'确认删除').click();expect(confirm).not_to_be_visible();assert active(p)['id']==new_id
  assert doc(p)['sets']==original['sets'] and next(x for x in doc(p)['plans'] if x['profileId']=='qa-other')==other_plan
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
  print('PASS legacy',w,t,flush=True)
 finally:c.close()
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
  for w,t in [(320,'dark'),(375,'light'),(390,'light'),(430,'dark')]:
   fresh(b,w,t);mapped(b,w,t)
  b.close()
finally:s.shutdown()
