"""Verify advanced history reads only on request, confirmation + reversal and identity isolation.
Synthetic browser; no production calls.
"""
import os,sys,json
from pathlib import Path
from functools import partial
from threading import Thread
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy
fixture=SourceFileLoader('mrfixture',str(Path(__file__).with_name('ux-muscle-readiness.py'))).load_module()
dist=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[1]/'dist'
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)));Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
  c=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',locale='zh-CN',service_workers='block')
  c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
  p=c.new_page();p.set_default_timeout(15000);errors=[];p.on('pageerror',lambda e:errors.append(str(e)));p.clock.set_fixed_time(fixture.NOW)
  doc=fixture.training_document();doc['profiles'].append({'id':'synthetic-b','name':'合成乙','gymMode':'generic'})
  seed_legacy(p,doc);p.goto(url)
  btn=lambda name,scope=p:scope.get_by_role('button',name=name,exact=True)
  btn('数据').tap();btn('健康数据与导入').tap();health=p.get_by_role('dialog',name='健康数据与导入')
  day='2026-11-27';history=[dict(kind='resting_heart_rate',day=day,normalizedValue=60,normalizedUnit='bpm',sourceRecordId='rhr')]
  for i in range(7):history.append(dict(kind='heart_rate',day=day,startTime=f'{day}T10:{i*5:02d}:00Z',normalizedValue=120,normalizedUnit='bpm',sourceRecordId=f'hr{i}'))
  health.locator('input[type=file]').first.set_input_files({'name':'history.json','mimeType':'application/json','buffer':json.dumps(history).encode()})
  expect(health.get_by_text('健康参考值',exact=True)).to_be_visible()
  btn('关闭',health).tap();expect(health).to_have_count(0)
  original=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
  p.evaluate("""()=>{window.rawReads=0;const orig=IDBIndex.prototype.getAll;IDBIndex.prototype.getAll=function(...args){if(this.objectStore.name==='records'&&this.name==='by_profile')window.rawReads++;return orig.apply(this,args)}}""")
  def main_history():
   btn('训练历史').tap();s=p.get_by_role('dialog',name='训练历史');expect(s).to_be_visible();return s
  s=main_history();hp=s.locator('[aria-label="历史分析"]');entry=hp.locator('summary').filter(has_text='历史训练日');expect(entry).to_be_visible();p.wait_for_timeout(350)
  assert p.evaluate('window.rawReads')==0
  entry.tap();expect(hp.get_by_text(day,exact=True)).to_be_visible();assert p.evaluate('window.rawReads')>0
  candidate=hp.locator('.analysis-candidate').filter(has_text=day)
  btn('确认为训练',candidate).tap();expect(btn('撤销',candidate)).to_be_visible()
  btn('撤销',candidate).tap();expect(btn('确认为训练',candidate)).to_be_visible()
  btn('关闭',s).tap();expect(s).to_have_count(0)
  btn('切换训练人，当前：小林').tap();expect(btn('切换训练人，当前：合成乙')).to_be_visible()
  s=main_history();expect(s.get_by_text(day,exact=True)).to_have_count(0);expect(s.locator('[aria-label="历史分析"]')).to_have_count(0)
  btn('关闭',s).tap();btn('切换训练人，当前：合成乙').tap()
  assert p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")==original
  assert not errors,errors
  b.close();print('PASS no archive read before disclosure, confirmation/reversal, profile isolation, raw training sets unchanged')
finally:server.shutdown();server.server_close()
