"""Synthetic UI: concise lists, disambiguation only when needed, exact history edit."""
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy,legacy_document
import os,json,re
ROOT=Path(__file__).resolve().parents[1]
DIST=Path(os.environ.get('DATA_COPY_DIST',ROOT/'dist')).resolve()
OUT=Path(os.environ.get('DATA_COPY_OUT','/tmp/easy-data-copy'));OUT.mkdir(parents=True,exist_ok=True)
BASE=os.environ.get('DATA_COPY_BASELINE')=='1'
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(DIST)))
Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
d=legacy_document('合成训练人');pid=d['profiles'][0]['id'];d['profiles'][0]['gymMode']='mapped'
def row(id,day,mid,name,eq,mode,weight,reps,**kw):
 return dict(id=id,profileId=pid,day=day,movementId=mid,movementName=name,equipmentId=eq,mode=mode,weight=weight,reps=reps,perSide=False,createdAt=day+'T10:00:00Z',updatedAt=day+'T10:00:00Z',note='',**kw)
d['sets']=[
 row('lateral-old','2026-12-28','preset:cable-lateral-raise','绳索侧平举','eq-03d','total',2.5,12),
 row('lateral','2026-12-31','preset:cable-lateral-raise','绳索侧平举','eq-03d','total',2.5,19,recordSource='live'),
 row('lateral2','2026-12-31','preset:cable-lateral-raise','绳索侧平举','eq-03d','total',2.5,15),
 row('press1','2026-12-31','preset:machine-chest-press','坐姿器械推胸','eq-17','total',40,12),
 row('press2','2026-12-31','preset:machine-chest-press','坐姿器械推胸','eq-35','plates',12.5,12,recordSource='live'),
 row('leg','2026-12-31','preset:lying-leg-curl','俯卧腿弯举','eq-41','total',40,12),
 row('raise','2026-12-31','preset:hanging-leg-raise','悬垂举腿','eq-03d','body',None,10),
]
def btn(p,name):return p.get_by_role('button',name=name,exact=True)
def snap(p,label):
 p.wait_for_timeout(300);p.screenshot(path=str(OUT/f'{label}.png'),animations='disabled')
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
  for w,h,theme,large in ([(390,844,'light',False)] if BASE else [(320,640,'light',False),(390,844,'light',False),(430,932,'dark',True)]):
   context=browser.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,color_scheme=theme,timezone_id='Asia/Shanghai',service_workers='block')
   context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
   p=context.new_page();p.clock.set_fixed_time('2027-01-01T19:00:00+08:00');seed_legacy(p,d);p.goto(url)
   btn(p,'数据').click();p.wait_for_timeout(250)
   if large:p.add_style_tag(content='html{font-size:20px!important}')
   initial=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
   growth=p.locator('.data-growth-list');expect(growth).to_be_visible();expect(growth).to_contain_text('+7')
   if not BASE:
    expect(growth).not_to_contain_text('龙门架');expect(growth).not_to_contain_text('地图');expect(growth).to_contain_text('12月31日')
   snap(p,f'{w}-{theme}-growth')
   p.locator('.data-history-card summary').click()
   trend=p.locator('.data-history-card .record-list');expect(trend).to_be_visible()
   if not BASE:
    expect(trend).not_to_contain_text('地图');expect(trend).not_to_contain_text('现场记录')
    expect(trend.get_by_role('button').filter(has_text='绳索侧平举')).to_have_text('绳索侧平举')
    expect(trend).to_contain_text('挂片上斜推胸机');expect(trend).to_contain_text('坐姿推胸机')
   trend.scroll_into_view_if_needed();snap(p,f'{w}-{theme}-trend')
   if not BASE:
    trend.get_by_role('button').filter(has_text='绳索侧平举').click();ch=p.get_by_role('dialog',name='绳索侧平举 趋势');expect(ch).to_be_visible();expect(ch.locator('.chart-context')).to_have_text('龙门架 · 总重');btn(ch,'关闭').click()
   btn(p,'训练历史').click();hist=p.get_by_role('dialog',name='训练历史');expect(hist).to_be_visible()
   day=hist.locator('details.day[data-day="2026-12-31"]');expect(day).to_be_visible()
   if not day.evaluate('el=>el.open'):day.locator('summary').click()
   day.locator('summary').scroll_into_view_if_needed();snap(p,f'{w}-{theme}-history')
   if not BASE:
    rows=day.locator('button.record');expect(rows).to_have_count(6);expect(day.locator('.record-list')).not_to_contain_text('地图');expect(day.locator('.record-list')).not_to_contain_text('龙门架')
    expect(rows.and_(day.get_by_role('button',name=re.compile('绳索侧平举'))).first).to_contain_text('2.5 kg')
    expect(day.locator('.history-run-title').filter(has_text='绳索侧平举')).to_have_count(1)
    expect(day.locator('.history-run-set')).to_have_count(2)
    expect(day.get_by_role('button',name=re.compile('第 1 组，绳索侧平举'))).to_be_visible()
    expect(day.get_by_role('button',name=re.compile('第 2 组，绳索侧平举'))).to_be_visible()
    expect(rows.filter(has_text='坐姿器械推胸')).to_have_count(2)
    rows.filter(has_text='挂片上斜推胸机').click();form=p.get_by_role('dialog',name='记组');expect(form).to_be_visible();expect(form.get_by_role('spinbutton',name='重量')).to_have_value('12.5');btn(form,'关闭').click()
    assert p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")==initial
   context.close();print('PASS',w,theme,'baseline' if BASE else 'compact and exact detail',flush=True)
  browser.close()
finally:server.shutdown()
