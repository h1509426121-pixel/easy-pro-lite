"""Presentation-only regression. Synthetic records; all non-local requests blocked."""
import copy, json, os
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import legacy_document, seed_legacy

ROOT=Path(__file__).resolve().parents[1]
DIST=Path(os.getenv('UI_COPY_DIST', ROOT/'dist')).resolve()
OUT=Path(os.getenv('UI_COPY_SHOTS','/tmp/ui-content-plan-map'));OUT.mkdir(parents=True,exist_ok=True)
BASELINE=os.getenv('UI_COPY_BASELINE')=='1'
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(DIST)))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
db='easy-pro-store-v1'
day='2027-01-01'
def snapshot(p,label,scope=None):
 p.wait_for_timeout(150)
 p.screenshot(path=str(OUT/(label+'.png')),animations='disabled')
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
 if scope:
  print(label,scope.evaluate("(node)=>({chars:[...node.innerText].filter(x=>!(/\\s/.test(x))).length,height:node.scrollHeight,visibleHeight:node.clientHeight})"),flush=True)
def b(p,name):return p.get_by_role('button',name=name,exact=True)
def d(p,name):return p.get_by_role('dialog',name=name,exact=True)
def doc(p):return p.evaluate('k=>JSON.parse(localStorage.getItem(k))',db)
def context(browser,w,h,t,seed):
 c=browser.new_context(viewport={'width':w,'height':h},is_mobile=True,has_touch=True,service_workers='block',color_scheme=t,timezone_id='Asia/Shanghai',permissions=['clipboard-read','clipboard-write'])
 c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
 p=c.new_page();p.set_default_timeout(12000);p.clock.set_fixed_time(day+'T20:00:00+08:00')
 seed_legacy(p,seed)
 p.goto(url);return c,p
def open_menu(p,name):
 b(p,'方案管理').click();b(d(p,'方案管理'),name).click()
def week(browser,w,h,t):
 c,p=context(browser,w,h,t,legacy_document('合成训练人'))
 try:
  p.get_by_role('tab',name='周计划').click()
  original=doc(p)
  names=['独有合成动作'+str(i)+'长名称训练动作' for i in range(1,10)]
  plan={'name':'合成周计划','days':{'1':{'moves':[{'name':name,'target':'3 组 × 10 次'} for name in names]}}}
  # Clipboard failure must still allow importing; capture visible preview.
  p.evaluate('v=>navigator.clipboard.writeText(v)',json.dumps(plan,ensure_ascii=False))
  open_menu(p,'导入计划');b(d(p,'导入计划'),'粘贴计划').click()
  preview=d(p,'计划预览');expect(preview).to_be_visible()
  label=f'{w}-{t}-plan'
  snapshot(p,label,preview.locator('.sheet-body'))
  if not BASELINE:
   expect(preview.get_by_text('将新增 9 个动作',exact=True)).to_be_visible()
   expect(preview.get_by_text(names[0],exact=True)).not_to_be_visible()
   expect(preview.get_by_text('未安排的星期为自由日')).to_have_count(0)
   expect(preview.get_by_text('原有计划将保留',exact=True)).to_be_visible()
   preview.get_by_text('将新增 9 个动作',exact=True).click()
   expect(preview.get_by_text(names[0],exact=True)).to_be_visible()
   expect(preview.get_by_text('新增',exact=True)).to_have_count(9)
   preview.get_by_text(names[0],exact=True).scroll_into_view_if_needed()
   assert preview.locator('.plan-preview-days li > .t-sub').evaluate_all('els=>els.every(el=>el.clientHeight<=parseFloat(getComputedStyle(el).lineHeight)+2)')
   snapshot(p,label+'-expanded',preview.locator('.sheet-body'))
  assert doc(p)==original
  b(preview,'关闭').click();expect(preview).not_to_be_visible()
  open_menu(p,'复制给 AI');txt=p.evaluate('navigator.clipboard.readText()')
  assert '可用动作清单' in txt
  p.evaluate("Object.defineProperty(navigator.clipboard,'writeText',{value:()=>Promise.reject(new Error('denied')),configurable:true})")
  open_menu(p,'复制给 AI');manual=d(p,'复制给 AI')
  expect(manual.get_by_role('textbox',name='训练资料')).to_have_value(txt)
  snapshot(p,f'{w}-{t}-copy',manual.locator('.sheet-body'))
  if not BASELINE:
   area=manual.get_by_role('textbox',name='训练资料')
   assert area.evaluate('el=>el.rows')==4
   assert area.evaluate('el=>el.clientHeight<=parseFloat(getComputedStyle(el).lineHeight)*4+24 && el.scrollHeight>el.clientHeight')
   b(manual,'全选').click();assert area.evaluate('el=>el.selectionStart===0 && el.selectionEnd===el.value.length')
   b(manual,'展开全文').click();assert area.evaluate('el=>el.rows')>4
   expect(area).to_have_value(txt)
  assert doc(p)==original
 finally:c.close()
def record(pid,i,name,move):
 return dict(id=f'fixture-{i}',profileId=pid,day='2026-12-31',movementId=move,movementName=name,equipmentId='',mode='total',weight=30+i,reps=10,perSide=False,note='回忆' if i==1 else '',createdAt='2026-12-31T09:00:00Z',updatedAt='2026-12-31T09:00:00Z')
def gym(browser,w,h,t):
 seed=legacy_document('合成训练人');seed['profiles'][0]['gymMode']='generic';pid=seed['profiles'][0]['id']
 seed['sets']=[record(pid,1,'倒蹬','preset:leg-press'),record(pid,2,'高位下拉','preset:lat-pulldown')]
 c,p=context(browser,w,h,t,seed)
 try:
  b(p,'地图').click();expect(p.locator('[data-personal-gym]')).to_be_visible()
  before=doc(p);b(p,'添加器械').click();picker=d(p,'添加器械')
  b(picker,'添加 倒蹬 倒蹬').click();b(picker,'添加 高位下拉 高位下拉').click()
  snapshot(p,f'{w}-{t}-gym',picker.locator('.sheet-body'))
  if not BASELINE:
   expect(picker.get_by_text('新名称从下一组生效，旧记录不变。',exact=True)).to_have_count(1)
   expect(picker.get_by_text('待确认',exact=False)).to_be_visible()
  assert doc(p)==before
  b(picker,'关闭').click()
  assert doc(p)==before
 finally:c.close()
def guide(browser,w,h,t):
 seed=legacy_document('合成训练人');seed['profiles'][0]['gymMode']='mapped'
 c,p=context(browser,w,h,t,seed)
 try:
  b(p,'地图').click();p.get_by_role('searchbox',name='搜索器械').fill('挂片上斜推胸机')
  p.locator('.map-results .record').first.click();card=p.locator('.eq-card');expect(card).to_be_visible()
  card.get_by_text('动作指导',exact=True).click()
  snapshot(p,f'{w}-{t}-guide',card.locator('.eq-card-body'))
  if not BASELINE:
   expect(card.get_by_text('把手对齐胸口中部略偏上。',exact=True)).to_be_visible()
   expect(card.get_by_text('避免借力、砸限位',exact=False)).to_be_visible()
   expect(card.get_by_text('45°–60°',exact=False)).not_to_be_visible()
   card.get_by_text('姿势细节',exact=True).click()
   expect(card.get_by_text('45°–60°',exact=False)).to_be_visible()
   snapshot(p,f'{w}-{t}-guide-detail',card.locator('.eq-card-body'))
   card.get_by_text('动作指导',exact=True).click()
   card.get_by_text('器械参数',exact=True).click()
   expect(card.get_by_placeholder('不确定可留空')).to_have_value('')
 finally:c.close()
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
  dims=[(390,844,'light')] if BASELINE else [(320,640,'dark'),(360,800,'light'),(375,812,'dark'),(390,844,'light'),(414,896,'dark'),(430,932,'light')]
  if os.getenv('UI_COPY_DIMS'):
   widths={int(x) for x in os.environ['UI_COPY_DIMS'].split(',')}
   dims=[d for d in dims if d[0] in widths]
  for w,h,t in dims:
   week(browser,w,h,t);gym(browser,w,h,t);guide(browser,w,h,t)
  browser.close()
finally:server.shutdown()
