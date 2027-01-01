"""Synthetic mapped gym: search both existing stations, alternate one plan slot, preserve old curl."""
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy,legacy_document
import os
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
s=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(Path(__file__).resolve().parents[1]/'dist')))
Thread(target=s.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{s.server_port}/'
d=legacy_document('合成用户');pid=d['profiles'][0]['id'];d['profiles'][0]['gymMode']='mapped'
d['plans'][0]['days']['5']={'title':'下肢＋二头','category':'臂','isFreeDay':False,'moves':[{'id':'preset:cable-curl','name':'绳索弯举','target':'3 组 × 10–12 次','targetSets':3,'altId':'preset:dumbbell-incline-curl','altName':'上斜哑铃弯举','group':'solo'}]}
old={'id':'prior-curl','profileId':pid,'day':'2026-12-31','movementId':'preset:dumbbell-curl','movementName':'哑铃弯举','equipmentId':'eq-31','mode':'dumbbell','weight':8,'reps':11,'perSide':False,'createdAt':'2026-12-31T09:00:00Z','updatedAt':'2026-12-31T09:00:00Z','note':''}
d['sets']=[old]
def btn(p,n):return p.get_by_role('button',name=n,exact=True)
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
  c=b.new_context(viewport={'width':390,'height':844},has_touch=True,is_mobile=True,timezone_id='Asia/Shanghai',service_workers='block')
  c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
  p=c.new_page();p.set_default_timeout(8000);p.clock.set_fixed_time('2027-01-01T19:00:00+08:00');seed_legacy(p,d);p.goto(url)
  btn(p,'地图').click();p.get_by_role('searchbox',name='搜索器械').fill('上斜哑铃弯举')
  for label in ['哑铃区','可调节训练凳']:
   expect(p.locator('.map-results .record').filter(has_text=label)).to_be_visible()
  p.locator('.map-results .record').filter(has_text='可调节训练凳').click()
  card=p.locator('.eq-card');expect(card).to_be_visible();expect(btn(card,'上斜哑铃弯举')).to_have_attribute('aria-pressed','true')
  btn(card,'关闭').click();btn(p,'训练').click()
  btn(p,'管理').click();btn(p,'绳索弯举，改练：上斜哑铃弯举').click()
  form=p.locator('.record-set-sheet');expect(form).to_be_visible();expect(form.get_by_text('上斜哑铃弯举',exact=True)).to_be_visible()
  form.get_by_role('spinbutton',name='重量',exact=False).fill('10');form.get_by_role('spinbutton',name='次数').fill('10')
  form.locator('.set-save').click();expect(form).not_to_be_visible()
  doc=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
  assert doc['sets'][0]==old,doc['sets'][0]
  row=next(r for r in doc['sets'] if r['id']!='prior-curl')
  assert row['movementId']=='preset:dumbbell-incline-curl' and row['mode']=='dumbbell' and row['weight']==10 and row['reps']==10 and row['equipmentId'] in ('eq-31','eq-33c'),row
  p.wait_for_timeout(350);expect(p.locator('.day-count')).to_contain_text('1 / 3 组')
  print('PASS mapped searches both stations, alternate counts in same 3-group slot, per-dumbbell weight, unchanged old records')
  c.close();b.close()
finally:s.shutdown()
