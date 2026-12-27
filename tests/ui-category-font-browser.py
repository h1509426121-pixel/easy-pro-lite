"""Check the actual secondary category rails, not main navigation/action buttons."""
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import legacy_document,seed_legacy
import os
root=Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'dist')))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
out=Path(os.environ.get('CATEGORY_EVIDENCE','/tmp/category-evidence'));out.mkdir(exist_ok=True)
d=legacy_document('合成用户');pid=d['profiles'][0]['id']
for n,day,weight in [(1,'2026-12-20',30),(2,'2026-12-22',40)]:
 d['sets'].append(dict(id=f'synthetic-{n}',profileId=pid,day=day,createdAt=day+'T08:00:00Z',updatedAt=day+'T08:00:00Z',movementId='preset:leg-press',movementName='倒蹬',equipmentId='eq-07',mode='total',weight=weight,reps=10,perSide=False,note=''))
d['bodyStats']=[dict(id='synthetic-body',profileId=pid,day='2026-12-22',createdAt='2026-12-22T08:00:00Z',updatedAt='2026-12-22T08:00:00Z',weight=72.5,bodyFat=19.5,skeletalMuscle=31.1)]
def b(p,n):return p.get_by_role('button',name=n,exact=True)
def check(p,name,w,t,tag=''):
 group=p.get_by_role('group',name=name,exact=True);expect(group).to_be_visible()
 sizes=group.get_by_role('button').evaluate_all("""els=>els.map(e=>({t:e.textContent,f:getComputedStyle(e).fontSize,h:e.getBoundingClientRect().height,w:e.getBoundingClientRect().width}))""")
 assert sizes and all(x['f']=='13px' and x['h']>=43.9 for x in sizes),(name,sizes)
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),name
 # Verify rendered materials, not just the computed font size.
 material=group.evaluate("""el=>{let generic=el.classList.contains('picker-parts-rail');
 const track=getComputedStyle(el,'::before');
 const thumb=generic?getComputedStyle(el.querySelector('[aria-pressed="true"]'),'::before'):getComputedStyle(el.querySelector('.choice-thumb'));
 const active=getComputedStyle(el.querySelector('[aria-pressed="true"]'));
 const ref=document.createElement('span');el.appendChild(ref);ref.style.background='var(--surface-2)';ref.style.boxShadow='var(--shadow-seg)';const trackBG=getComputedStyle(ref).backgroundColor,shadow=getComputedStyle(ref).boxShadow;ref.style.background='var(--track-on)';const thumbBG=getComputedStyle(ref).backgroundColor;ref.remove();
 return {track:track.backgroundColor,trackShadow:track.boxShadow,trackImage:track.backgroundImage,thumb:thumb.backgroundColor,thumbImage:thumb.backgroundImage,thumbShadow:thumb.boxShadow,trackBG,thumbBG,shadow,weight:active.fontWeight};
 }""")
 if os.environ.get('CATEGORY_EXPECT_STYLE','1')=='1':
  assert material['track']==material['trackBG'] and material['trackShadow']=='none' and material['trackImage']=='none' and material['thumb']==material['thumbBG'] and material['thumbImage']=='none' and material['thumbShadow']==material['shadow'] and material['weight']=='600',(name,material)
 print('PASS',w,t,tag or name,material,flush=True)
 if w==390:p.screenshot(path=str(out/f'{w}-{t}-{tag or name}.png'),animations='disabled')
def close(p,name=None):
 if name:p.get_by_role('dialog',name=name,exact=True).get_by_role('button',name='关闭',exact=True).click()
 else:p.get_by_role('dialog').last.get_by_role('button',name='关闭',exact=True).click()
 p.wait_for_timeout(180)
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/headless/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for w in map(int,os.environ.get('CATEGORY_WIDTHS','360,390,430').split(',')):
  for t in ('light','dark'):
   c=browser.new_context(viewport={'width':w,'height':850},device_scale_factor=2,is_mobile=True,has_touch=True,color_scheme=t,timezone_id='Asia/Shanghai',locale='zh-CN',reduced_motion='reduce',service_workers='block')
   c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
   p=c.new_page();p.set_default_timeout(5000);seed_legacy(p,d);p.clock.set_fixed_time('2026-12-28T12:00:00+08:00');p.goto(url)
   b(p,'训练').click();b(p,'选择自由加练动作').click();check(p,'动作训练部位',w,t,'动作分类');close(p)
   b(p,'记其他运动').click();p.get_by_role('group',name='运动预设').get_by_role('button',name='骑行',exact=True).click();check(p,'运动预设',w,t);close(p)
   b(p,'数据').click();b(p,'全部身体数据').click();check(p,'身体数据类型',w,t);close(p)
   p.locator('.data-growth-list .record').first.click();check(p,'趋势指标',w,t);close(p)
   b(p,'地图').click();check(p,'器械训练部位',w,t)
   p.get_by_role('searchbox',name='搜索器械').fill('龙门架');p.locator('.map-results .record').first.click();b(p,'全部动作').click();check(p,'筛选动作部位',w,t)
   p.locator('.eq-card').get_by_role('button',name='关闭',exact=True).click();b(p,'设置').click();check(p,'外观',w,t)
   c.close()
   # Validate the separate generic action-picker implementation as well.
   from copy import deepcopy
   g=deepcopy(d);g['profiles'][0]['gymMode']='generic';g['sets']=[];g['plans']=[]
   c=browser.new_context(viewport={'width':w,'height':850},device_scale_factor=2,is_mobile=True,has_touch=True,color_scheme=t,timezone_id='Asia/Shanghai',locale='zh-CN',reduced_motion='reduce',service_workers='block')
   c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
   p=c.new_page();p.set_default_timeout(5000);seed_legacy(p,g);p.clock.set_fixed_time('2026-12-28T12:00:00+08:00');p.goto(url)
   b(p,'训练').click();start=b(p,'开始训练');extra=b(p,'选择自由加练动作');expect(start.or_(extra)).to_be_visible();(start if start.is_visible() else extra).click();check(p,'动作训练部位',w,t,'新用户动作分类');c.close()
 browser.close()
server.shutdown()
