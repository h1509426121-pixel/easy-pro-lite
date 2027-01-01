"""Offline Chromium regression for raw units, identity, confirmations and the small-screen reference."""
import json, os
from pathlib import Path
from functools import partial
from threading import Thread
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import legacy_document, seed_legacy

day='2026-12-14'
d=legacy_document('合成训练人')
pid=d['profiles'][0]['id']
d['profiles'][0]['gymMode']='mapped'
bench='preset:bench-press'
d['plans'][0]['days']['1']={'title':'胸背训练','isFreeDay':False,'moves':[{'id':bench,'name':'平板杠铃卧推','target':'3 组 × 12 次','targetSets':3,'pointId':'eq-29'}]}
def row(id,name,mid,date,weight,unit,equipment=''):
 return dict(id=id,profileId=pid,day=date,movementId=mid,movementName=name,equipmentId=equipment,mode='plates' if equipment else 'total',weight=weight,weightUnit=unit,reps=12,perSide=True,createdAt=date+'T01:00:00Z',updatedAt=date+'T01:00:00Z',note='')
d['sets']=[row('oldA','拉力训练甲','custom:retired-A',day,17.25,'lb'),row('oldB','拉力训练乙','custom:retired-B',day,37.5,'jin'),row('last1','平板杠铃卧推',bench,'2026-12-10',112.75,'lb','eq-29'),row('last2','平板杠铃卧推',bench,'2026-12-10',117.25,'jin','eq-29')]
d['sports']=[dict(id='sport:zero',profileId=pid,day=day,sportName='健走',duration=0,note='')]
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
root=Path(__file__).resolve().parents[1];out=Path(os.environ.get('TRAINING_REVIEW_OUTPUT','/tmp/easy-training-unit-review'));out.mkdir(exist_ok=True,parents=True)
sv=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=os.environ.get('QA_DIST',str(root/'dist'))));Thread(target=sv.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{sv.server_port}/'
sizes=[(320,640),(360,800),(375,812),(390,844),(414,896),(430,932)]
matrix=[(w,h,t,False) for w,h in sizes for t in ('light','dark')]+[(320,640,t,True) for t in ('light','dark')]
if os.getenv('QA_QUICK'):matrix=[(320,640,'dark',True),(390,844,'light',False)]
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
  for w,h,theme,large in matrix:
   tag=f'{w}-{theme}'+('-125' if large else '')
   c=b.new_context(viewport={'width':w,'height':h},color_scheme=theme,timezone_id='Asia/Shanghai',is_mobile=True,has_touch=True,service_workers='block',reduced_motion='reduce')
   c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort());p=c.new_page();p.set_default_timeout(8000);errors=[];p.on('pageerror',lambda e:errors.append(str(e)));p.clock.set_fixed_time(day+'T12:00:00+08:00');seed_legacy(p,d);p.goto(url)
   p.locator('.today-view .day-head').wait_for()
   if large:p.add_style_tag(content='html{font-size:125% !important}')
   def shot(scene):
    p.screenshot(path=str(out/f'{tag}-{scene}.png'),animations='disabled')
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
   def rows():return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
   def button(name,parent=p):return parent.get_by_role('button',name=name,exact=True)
   def close(s):button('关闭',s).click();expect(s).not_to_be_visible()
   def sheet():return p.get_by_role('dialog',name='记组')
   assert p.locator('.free-moves .move-name').all_text_contents()==['拉力训练甲','拉力训练乙']
   assert '17.25 lb' in p.locator('.free-moves .move-main').first.inner_text()
   assert '37.5 斤' in p.locator('.free-moves .move-main').last.inner_text()
   assert '0 分钟' in p.locator('.today-extra .record').inner_text()
   p.locator('.today-extra .record').scroll_into_view_if_needed();shot('originals')
   button('平板杠铃卧推，记一组').click();s=sheet();expect(s).to_be_visible();summary=s.locator('.ref-bar > summary')
   expect(summary).to_contain_text('112.75 lb/侧');expect(s.get_by_role('spinbutton',name='重量')).to_have_value('');expect(s.locator('.set-save')).to_be_disabled()
   assert summary.locator('span').first.evaluate('e=>e.getBoundingClientRect().height/parseFloat(getComputedStyle(e).lineHeight)<1.3')
   shot('new');summary.click();expect(s.locator('.ref-ladder')).to_contain_text('117.25 斤/侧');expect(s.locator('.ref-ladder')).to_contain_text('112.75 lb/侧')
   s.get_by_role('spinbutton',name='重量').fill('115');expect(s.locator('.diff-row')).to_have_count(0);shot('reference');close(s);assert rows()==d['sets']
   button('拉力训练甲，记一组').click();s=sheet();expect(s.get_by_role('heading',name='拉力训练甲')).to_be_visible();close(s)
   button('拉力训练甲，查看已记录组').click();p.locator('.free-moves .record').first.click();s=sheet()
   expect(s.locator('.metric-unit').first).to_have_text('lb 总重');expect(s.locator('.metric-input').first).to_have_value('17.25');shot('edit')
   if w==390 and theme=='light':
    s.locator('.metric-input').first.fill('18.125');s.locator('.set-save').click();expect(s).not_to_be_visible()
    old=next(x for x in rows() if x['id']=='oldA');assert (old['weightUnit'],old['weight'],old['movementName'])==('lb',18.125,'拉力训练甲')
    button('删除第 1 组').first.click();assert len(rows())==4;button('删除第 1 组').first.click();p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===3")
    button('平板杠铃卧推，记一组').click();s=sheet();s.get_by_role('spinbutton',name='重量').fill('115');s.locator('.set-save').click();p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===4");assert rows()[-1]['weight']==115 and rows()[-1]['weightUnit']=='kg';assert not p.locator('.move-feedback').count()
   else:close(s);assert rows()==d['sets']
   assert not errors,errors
   c.close();print('PASS',tag,flush=True)
  b.close()
finally:sv.shutdown();sv.server_close()
