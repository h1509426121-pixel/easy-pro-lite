"""Real release-mode regression: no incomplete new entry or training debt,
legacy partial history remains editable, owner/map/plan bytes preserved.
All data synthetic; network confined to loopback."""
import os,re,threading,unittest
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy,legacy_document
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(Path(__file__).resolve().parents[1]/'dist')))
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
def btn(p,n):return p.get_by_role('button',name=n,exact=True)
def doc(p):return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
def page(browser,w,t):
 c=browser.new_context(viewport={'width':w,'height':844},color_scheme=t,device_scale_factor=1,is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',service_workers='block')
 c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort());p=c.new_page();p.set_default_timeout(6500);p.clock.install(time='2026-12-28T12:00:00+08:00')
 return c,p
def pick(p,n):
 btn(p,'添加动作').click();p.get_by_role('searchbox').fill(n);p.locator('.movement-picker-body').get_by_role('button',name=n,exact=False).first.click();return p.locator('.record-set-sheet')
def snap(p,name):
 if os.getenv('SCREENSHOT_DIR'):
  p.wait_for_timeout(300);p.screenshot(path=str(Path(os.environ['SCREENSHOT_DIR'])/(name+'.png')),animations='disabled')
def check_no_debt(p):
 expect(p.locator('.data-pending-card,.today-pending,.pending-set-label,.trial-inline')).to_have_count(0)
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
def fresh(browser,w,t):
 c,p=page(browser,w,t)
 try:
  p.goto(url);q=pick(p,'高位下拉');wgt=q.get_by_role('spinbutton',name='重量');reps=q.get_by_role('spinbutton',name='次数');save=q.locator('.set-save')
  expect(save).to_be_disabled();reps.fill('10');expect(save).to_be_disabled();assert doc(p)['sets']==[]
  # Optional equipment in More but no top-level challenge or forced mapping.
  context=q.get_by_role('button',name='器械标记（选填）');expect(context).not_to_be_visible()
  q.locator('.more-options summary').click();expect(context).to_be_visible()
  q.locator('.more-options summary').click();expect(context).not_to_be_visible()
  wgt.fill('0');expect(save).to_be_enabled();reps.fill('0');expect(save).to_be_disabled();reps.fill('10');expect(save).to_be_enabled()
  if w==390 and t=='light':snap(p,'record-clean')
  save.click();expect(q).not_to_be_visible();rows=doc(p)['sets'];assert len(rows)==1 and rows[0]['weight']==0 and rows[0]['reps']==10
  # A historical unresolved attribution must not appear as a homepage task,
  # but is still resolvable in the actual saved group's expanded details.
  p.evaluate("""row=>{const k='easy-pro-device-v1',d=JSON.parse(localStorage.getItem(k)),state=d.friendTrialSessions[row.profileId];state.review=[{id:row.id,day:row.day,slots:['old-slot-a','old-slot-b']}];localStorage.setItem(k,JSON.stringify(d))}""",rows[0])
  p.reload();expect(btn(p,'高位下拉，记一组')).to_be_visible();assert doc(p)['sets']==rows
  expect(p.get_by_role('group',name='确认训练动作')).not_to_be_visible()
  btn(p,'高位下拉，查看已记录组').click();expect(p.get_by_role('group',name='确认训练动作')).to_be_visible()
  btn(p,'不计入计划').click();expect(p.get_by_role('group',name='确认训练动作')).to_have_count(0);assert doc(p)['sets']==rows
  check_no_debt(p);print('PASS fresh',w,t,flush=True)
 finally:c.close()
def legacy(browser,w,t):
 c,p=page(browser,w,t)
 try:
  d=legacy_document('测试何');owner=d['profiles'][0]['id'];d['profiles'].append({'id':'other-qa','name':'测试玉'})
  if t=='light':d['profiles'][0]['gymMode']='generic'
  day='2026-12-28';before='2026-12-27'
  def row(id,date=day,**x):return dict({'id':id,'profileId':owner,'day':date,'movementId':'preset:leg-press','movementName':'倒蹬','equipmentId':'','mode':'total','weight':30,'reps':12,'perSide':False,'note':'','setType':'work','createdAt':date+'T01:00:00Z','updatedAt':date+'T01:00:00Z'},**x)
  d['sets']=[row('work'),row('partial-today',weight=None),row('partial-old',date=before,weight=None),row('warm',setType='warmup',weight=0),row('other',profileId='other-qa',weight=99)]
  seed_legacy(p,d);p.goto(url);expect(btn(p,'设置')).to_be_visible()
  original=doc(p);assert original['sets']==d['sets']
  check_no_debt(p)
  expect(p.locator('.day-count-unit')).to_contain_text('/ 12 组');expect(p.locator('.day-count strong')).to_have_text('2')
  btn(p,'管理').click();p.get_by_role('button',name='倒蹬，今日跳过').click()
  expect(btn(p,'恢复 倒蹬')).to_be_visible();btn(p,'完成').click();expect(btn(p,'恢复 倒蹬')).to_have_count(0)
  btn(p,'管理').click();btn(p,'恢复 倒蹬').click();btn(p,'完成').click();assert doc(p)['sets']==original['sets']
  btn(p,'数据').click()
  total=p.locator('.data-summary-card[aria-label="累计训练"]')
  expect(total.locator('.data-summary-value')).to_have_text('1天')
  expect(total.locator('.data-summary-meta')).to_contain_text('2 组')
  expect(total.locator('.data-summary-meta')).not_to_contain_text('组热身');check_no_debt(p)
  if w==390 and t=='light':snap(p,'data-clean')
  btn(p,'训练历史').click();history=p.get_by_role('dialog',name='训练历史')
  # Archived partial-only day remains reachable but does not get a completed-day dot.
  old=history.get_by_role('button',name=re.compile('^12月27日.*有历史记录'))
  expect(old).to_be_visible();expect(old.locator('.cal-dot')).to_have_count(0);old.click()
  archived=history.get_by_role('button',name=re.compile(r'编辑 2026-12-27.*— × 12 次'))
  expect(archived).to_be_visible();assert doc(p)['sets']==original['sets']
  if w==390 and t=='light':snap(p,'history-clean')
  archived.click();form=p.locator('.record-set-sheet')
  expect(form.locator('.set-save')).to_be_disabled()
  form.get_by_role('spinbutton',name='重量').fill('0');form.locator('.set-save').click();expect(form).not_to_be_visible()
  revised=doc(p)['sets'];assert len(revised)==len(d['sets'])
  byid={r['id']:r for r in revised}
  for r in original['sets']:
   assert byid[r['id']]==r if r['id']!='partial-old' else byid[r['id']]['weight']==0 and byid[r['id']]['reps']==r['reps'] and byid[r['id']]['profileId']==r['profileId'] and byid[r['id']]['day']==r['day']
  p.reload();assert doc(p)['sets']==revised
  print('PASS legacy',w,t,flush=True)
 finally:c.close()
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
  for w,t in [(320,'dark'),(375,'light'),(390,'light'),(430,'dark')]:
   fresh(b,w,t);legacy(b,w,t)
  b.close()
finally:server.shutdown()
