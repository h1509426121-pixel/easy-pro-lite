"""Private trial plan-edit interaction and layout, synthetic guest only; block all backend traffic."""
import os, threading
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[1]
class H(SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
s=ThreadingHTTPServer(('127.0.0.1',0),partial(H,directory=str(ROOT/'dist')))
threading.Thread(target=s.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{s.server_port}/'
def btn(p,n): return p.get_by_role('button',name=n,exact=True)
def doc(p): return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
def geometry(p):
 p.wait_for_timeout(350)
 assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
 assert p.locator('.week-editor-sheet').evaluate("""e=>{const r=e.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1}""")
 assert p.locator('.week-editor-sheet .sheet-foot .btn').first.evaluate("e=>e.getBoundingClientRect().height>=44")
def open_editor(p):
 btn(p,'自定义周计划').click()
 e=p.get_by_role('dialog',name='编辑计划')
 expect(e).to_be_visible()
 return e
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in (320,375,430):
  for theme in ('light','dark'):
   c=b.new_context(viewport={'width':width,'height':790},has_touch=True,is_mobile=True,color_scheme=theme)
   p=c.new_page(); errors=[]; external=[]
   p.on('pageerror',lambda e:errors.append(str(e)))
   p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else (external.append(r.request.url),r.abort()))
   p.goto(url)
   p.get_by_role('tab',name='周计划').click()
   before=doc(p)
   e=open_editor(p)
   geometry(p)
   expect(e.get_by_text('保存修改？',exact=True)).to_have_count(0)
   expect(btn(e,'保存计划')).to_be_disabled()
   expect(e.locator('.plan-cols')).to_have_count(0)
   p.screenshot(path=f'/tmp/plan-editor-empty-{width}-{theme}.png',animations='disabled')
   btn(e,'关闭编辑').click()
   expect(e).to_have_count(0)
   assert doc(p)==before
   e=open_editor(p)
   nav=e.get_by_role('button',name='前一天')
   if nav.is_disabled(): nav=e.get_by_role('button',name='后一天')
   nav.click()
   expect(e.get_by_text('保存修改？',exact=True)).to_have_count(0)
   btn(e,'添加动作').click()
   p.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill('哈克深蹲')
   p.locator('.movement-picker-body').get_by_role('button',name='哈克深蹲',exact=False).first.click()
   expect(e.locator('.plan-moves')).to_be_visible()
   geometry(p)
   p.screenshot(path=f'/tmp/plan-editor-action-{width}-{theme}.png',animations='disabled')
   btn(e,'关闭编辑').click()
   expect(e.get_by_text('保存修改？',exact=True)).to_be_visible()
   geometry(p)
   p.screenshot(path=f'/tmp/plan-editor-confirm-{width}-{theme}.png',animations='disabled')
   btn(e.locator('.editor-confirm-title'),'继续编辑').click()
   expect(e.locator('.plan-moves')).to_be_visible()
   expect(e.get_by_text('保存修改？',exact=True)).to_have_count(0)
   btn(e,'关闭编辑').click()
   btn(e,'不保存').click()
   expect(e).to_have_count(0)
   assert doc(p)==before
   e=open_editor(p)
   btn(e,'添加动作').click()
   p.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill('哈克深蹲')
   p.locator('.movement-picker-body').get_by_role('button',name='哈克深蹲',exact=False).first.click()
   btn(e,'保存计划').click()
   expect(e).to_have_count(0)
   after=doc(p)
   assert after['sets']==before['sets']
   assert any(m['targetSets']==3 for pl in after['plans'] for d in pl['days'].values() for m in d['moves'] if '哈克深蹲' in m['name'])
   assert not errors and not external,(errors,external)
   print(f'PASS {width} {theme}: clean X/weekday, discard unchanged, save exact action/sets; geometry; no backend requests',flush=True)
   c.close()
 b.close()
s.shutdown()
