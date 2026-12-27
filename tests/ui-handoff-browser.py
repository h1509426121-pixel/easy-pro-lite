"""Actual app handoff screenshots. Synthetic fixtures only, all network blocked outside loopback."""
import argparse,json,os,sys,traceback
from functools import partial
from pathlib import Path
from threading import Thread
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import legacy_document,seed_legacy,DB_KEY
from copy import deepcopy

ap=argparse.ArgumentParser()
ap.add_argument('--dist',required=True,type=Path);ap.add_argument('--out',required=True,type=Path)
ap.add_argument('--stage',choices=['before','after'],required=True);ap.add_argument('--width',type=int,action='append');ap.add_argument('--theme',choices=['light','dark'],action='append')
a=ap.parse_args();a.out.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(a.dist.resolve())));Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}/'
d=legacy_document('何');pid=d['profiles'][0]['id'];d['profiles'].append({'id':'synthetic-other','name':'玉'})
d['plans'][0]['days']['1']['title']='臀腿训练'
d['plans'].append({**deepcopy(d['plans'][0]),'profileId':'synthetic-other','id':'scheme:default:synthetic-other'})
def row(mid,name,equip,mode,day,weight,reps,idx):
 return dict(id=f'synthetic-{mid}-{day}-{idx}',profileId=pid,day=day,createdAt=f'{day}T08:{idx:02d}:00Z',updatedAt=f'{day}T08:{idx:02d}:00Z',movementId=mid,movementName=name,equipmentId=equip,mode=mode,weight=weight,reps=reps,perSide=False,note='')
for mid,name,equip,mode,weight,reps in [
 ('preset:leg-press','倒蹬','eq-07','total',75,10),('preset:seated-leg-curl','坐姿腿弯举','eq-11','total',25,11),
 ('preset:bench-press','平板杠铃卧推','eq-01','plates',20,8),('preset:cable-lateral-raise','绳索侧平举','eq-21','total',8.75,12),
 ('preset:machine-reverse-fly','反向飞鸟','eq-20','total',25,10),('preset:lat-pulldown','高位下拉','eq-03','total',45,10),
 ('preset:crunch','卷腹','','body',None,14)]:
 for day,w,r in [('2026-12-07',None if weight is None else max(0,weight-5),reps-2),('2026-12-10',None if weight is None else max(0,weight-5),reps),('2026-12-21',weight,reps),('2026-12-24', (None if weight is None else weight+10 if mid=='preset:bench-press' else weight+1.25 if mid=='preset:cable-lateral-raise' else weight+5 if mid=='preset:machine-reverse-fly' else weight), reps if mid in ('preset:bench-press','preset:cable-lateral-raise','preset:machine-reverse-fly') else reps+2)]:
  # Make the three distinctive weight records the most recent entries.
  # Other rows retain their synthetic rep progression.
  if mid in ('preset:bench-press','preset:cable-lateral-raise','preset:machine-reverse-fly'):
   if day=='2026-12-24':
    day={'preset:bench-press':'2026-12-27','preset:cable-lateral-raise':'2026-12-26','preset:machine-reverse-fly':'2026-12-25'}[mid]
   else:w=weight
  # Do not prepopulate current day, current rows explicitly follow below.
  for k in range(2): d['sets'].append(row(mid,name,equip,mode,day,w,r,k))
for k in range(3):d['sets'].append(row('preset:leg-press','倒蹬','eq-07','total','2026-12-28',75,10,k))
for k,r in enumerate([12,11]):d['sets'].append(row('preset:seated-leg-curl','坐姿腿弯举','eq-11','total','2026-12-28',25,r,k))
d['bodyStats']=[{'id':'synthetic-body','profileId':pid,'day':'2026-12-16','createdAt':'2026-12-16T08:00:00Z','updatedAt':'2026-12-16T08:00:00Z','weight':72.5,'bodyFat':19.5,'skeletalMuscle':31.1}]
def b(p,name):return p.get_by_role('button',name=name,exact=True)
def wait(p):p.evaluate('document.fonts.ready');p.wait_for_timeout(260)
def css(p,sel,prop):return p.locator(sel).first.evaluate(f"e=>getComputedStyle(e).getPropertyValue('{prop}')")
def measured(p,sel):
 return p.locator(sel).first.evaluate("e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return {width:r.width,height:r.height,fs:s.fontSize,weight:s.fontWeight,padding:s.padding,gap:s.gap,color:s.color,bg:s.backgroundColor}}")
def capture(p,w,t,name,detail=None):
 wait(p); assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),name
 if w==390 or a.stage=='after':
  p.screenshot(path=str(a.out/f'{w}-{t}-{name}.png'),animations='disabled')
 return {'name':name,'width':w,'theme':t,'detail':detail}
result=[]; failures=[]; cosmetic=[]
def check(ok,desc,w,t):
 if not ok:cosmetic.append(f'{w}/{t}: {desc}')
def run(browser,w,t):
 c=browser.new_context(viewport={'width':w,'height':850},device_scale_factor=2,is_mobile=True,has_touch=True,color_scheme=t,timezone_id='Asia/Shanghai',locale='zh-CN',service_workers='block',reduced_motion='reduce')
 c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base) else r.abort())
 p=c.new_page();p.set_default_timeout(6500)
 errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 try:
  seed_legacy(p,d);p.clock.set_fixed_time('2026-12-27T12:00:00+08:00');p.goto(base);expect(b(p,'设置')).to_be_visible()
  b(p,'训练').click();wait(p)
  rest=p.locator('[data-screen=today] .rest-card');expect(rest).to_be_visible()
  check(rest.get_by_text('好好休息，也是训练的一部分。',exact=True).count()==1,'休息文案',w,t)
  assert abs(rest.locator('.mascot').bounding_box()['width']-112)<1
  result.append(capture(p,w,t,'01-自由日'))
  p.get_by_role('tab',name='周计划').click();wait(p);expect(p.locator('.week-calendar')).to_be_visible()
  check(css(p,'.week-calendar','padding')=='6px 8px 12px','周历内边距',w,t)
  check(css(p,'.week-day strong','font-size')=='16px','日期字号',w,t)
  result.append(capture(p,w,t,'04-周计划'))
  p.clock.set_fixed_time('2026-12-28T12:00:00+08:00');p.reload();expect(b(p,'设置')).to_be_visible();b(p,'训练').click();p.get_by_role('tab',name='今日训练').click();wait(p)
  moves=p.locator('[data-screen=today] .moves .move');expect(moves).to_have_count(4)
  assert moves.nth(0).locator('.set-progress-text').text_content()=='3/3 组'
  assert moves.nth(1).locator('.set-progress-text').text_content()=='2/3 组'
  assert moves.nth(2).locator('.set-progress-text').text_content()=='0/3 组'
  btnStyle=moves.locator('.add-set').evaluate_all("""els=>els.map(e=>{const b=e.getBoundingClientRect(),s=getComputedStyle(e,'::before'),r=e.closest('.move-line').getBoundingClientRect();return {w:b.width,h:b.height,bg:s.backgroundColor,icon:getComputedStyle(e).color,delta:Math.abs((b.top+b.height/2)-(r.top+r.height/2))}})""")
  check(all(x['w']==48 and x['h']==48 and x['bg']==btnStyle[0]['bg'] and x['icon']==btnStyle[0]['icon'] and x['delta']<2 for x in btnStyle),'加号一致和居中',w,t)
  expected='rgb(245, 184, 0)' if t=='light' else 'rgb(255, 202, 40)'
  check(all(x['bg']==expected for x in btnStyle),'加号亮黄色',w,t)
  check(css(p,'[data-screen=today] .move-name','font-weight')=='600','动作名600',w,t)
  check(css(p,'[data-screen=today] .move-last','font-size')=='14px','重量字号14',w,t)
  check(css(p,'[data-screen=today] .set-progress-bars > i','width')=='16px' and css(p,'[data-screen=today] .set-progress-bars > i','height')=='4px','分段 16×4',w,t)
  result.append(capture(p,w,t,'02-训练进行中',btnStyle))
  moves.nth(1).locator('.move-detail').click();wait(p);expect(moves.nth(1).locator('.record-list > li')).to_have_count(2)
  result.append(capture(p,w,t,'03-展开组次明细'))
  # Verify original editing entry actually opens (no save in edit path).
  moves.nth(1).locator('.record-list .record').first.click();expect(p.locator('.set-save')).to_be_visible();p.keyboard.press('Escape');wait(p)
  if p.locator('.set-save').is_visible():p.get_by_role('button',name='关闭',exact=True).last.click();wait(p)
  b(p,'地图').click();expect(p.locator('.map-viewport')).to_be_visible();wait(p)
  original=p.locator('.station[data-eq] rect').evaluate_all("els=>els.map(x=>[x.parentElement.dataset.eq,x.getAttribute('x'),x.getAttribute('y'),x.getAttribute('width'),x.getAttribute('height')])")
  assert len(original)>=40
  check(css(p,'.station[data-eq] rect','stroke-width') in ('0.7px','0.7'),'器械普通描边0.7',w,t)
  if t=='light':check(css(p,'.station[data-eq] rect','stroke')=='rgb(224, 220, 211)','器械浅色边框',w,t)
  check(css(p,'.map-tools .chip','font-size')=='13px','地图筛选13px',w,t)
  chip_sizes=p.locator('.map-tools .chips--parts .chip').evaluate_all('els=>els.map(e=>({w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height}))')
  check(len(chip_sizes)==8 and all(x['w']>=43.9 and x['h']>=43.9 for x in chip_sizes),'八个筛选触控热区≥44px',w,t)
  result.append(capture(p,w,t,'05-地图总览',original))
  group=p.get_by_role('group',name='器械训练部位');group.get_by_text('胸',exact=True).click();wait(p)
  assert p.locator('.station.is-dim').count()>0
  assert p.locator('.station.is-filtered-match:not(.is-dim)').count()>0
  assert abs(float(css(p,'.station.is-dim','opacity'))-.3)<.01
  assert p.locator('.map-results').count()==0
  assert p.locator('.station.is-selected').count()==0
  normal_color=css(p,'.station.is-filtered-match:not(.is-selected) rect','fill')
  assert normal_color==css(p,'.station.is-dim rect','fill')
  result.append(capture(p,w,t,'06-地图筛选'))
  group.get_by_text('全部',exact=True).click();wait(p)
  assert p.locator('.station.is-dim').count()==0
  search=p.get_by_role('searchbox',name='搜索器械');search.fill('倒蹬');expect(p.locator('.map-results')).to_be_visible();b(p,'清空搜索').click();expect(p.locator('.map-results')).to_have_count(0)
  search.fill('倒蹬');expect(p.locator('.map-results .record').first).to_be_visible();p.locator('.map-results .record').first.click();wait(p)
  expect(p.locator('.station.is-selected')).to_have_count(1)
  assert css(p,'.station.is-selected rect','stroke-width') in ('2.5','2.5px')
  p.locator('.eq-card').get_by_role('button',name='关闭',exact=True).click();wait(p)
  b(p,'数据').click();wait(p)
  check(css(p,'.data-summary-grid','gap')=='14px','数据双列14px',w,t)
  check(css(p,'.data-summary-value .t-display','font-weight')=='700','数据主数字700',w,t)
  expect(p.locator('.data-growth-list .delta').first).to_be_visible()
  colors=p.locator('.data-growth-list .delta').evaluate_all("""els=>els.map(e=>[e.textContent,getComputedStyle(e).color,getComputedStyle(e.querySelector('.delta-num')).color,getComputedStyle(e.querySelector('.delta-unit')).color,getComputedStyle(e.querySelector('.delta-unit')).opacity])""")
  expected='rgb(18, 118, 55)' if t=='light' else 'rgb(74, 222, 128)'
  check(all(x[1]==x[2]==x[3]==expected and x[4]=='1' for x in colors),'首页进步数值/单位均绿',w,t)
  check(any('kg/侧' in x[0] for x in colors) and any('1.25kg' in x[0] for x in colors) and any('次' in x[0] for x in colors),'进步样例覆盖每侧、1.25kg、次数',w,t)
  result.append(capture(p,w,t,'07-数据',colors))
  if b(p,'全部').count():
   b(p,'全部').click();expect(p.get_by_role('dialog',name='全部进步')).to_be_visible()
   morecolors=p.locator('.growth-sheet-body .delta').evaluate_all("""els=>els.map(e=>[e.textContent,getComputedStyle(e).color,getComputedStyle(e.querySelector('.delta-num')).color,getComputedStyle(e.querySelector('.delta-unit')).color])""")
   check(len(morecolors)>5 and all(x[1]==x[2]==x[3]==expected for x in morecolors),'详情进步数值/单位均绿',w,t)
   p.get_by_role('dialog',name='全部进步').get_by_role('button',name='关闭',exact=True).click()
  b(p,'设置').click();wait(p);expect(p.locator('[data-settings-view=main]')).to_be_visible()
  check(css(p,'[data-settings-view=main] .profile-card .avatar','width')=='44px','设置头像44px',w,t)
  check(css(p,'[data-settings-view=main] .list-row','min-height')=='52px','设置行52px',w,t)
  result.append(capture(p,w,t,'08-设置'))
  s=p.locator('[data-settings-view=main]');s.get_by_role('button',name='深色' if t=='light' else '浅色',exact=True).click();wait(p)
  assert p.evaluate('document.documentElement.dataset.theme')==('dark' if t=='light' else 'light')
  # All screenshot navigation must leave source synthetic records untouched.
  sets=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
  assert sets==d['sets'], 'existing synthetic records changed'
  s.get_by_role('button',name='跟随系统',exact=True).click();p.get_by_role('button',name='关闭',exact=True).last.click();wait(p)
  b(p,'训练').click();p.get_by_role('tab',name='今日训练').click();wait(p)
  # Completed action still allows a fourth group, and the control stays identical.
  moves.nth(0).locator('.add-set').click();expect(p.locator('.set-save')).to_be_visible()
  weight=p.get_by_role('spinbutton',name='重量',exact=True)
  if weight.count()==0: weight=p.locator('input[type=number]').first
  if weight.input_value()=='':weight.fill('75')
  p.locator('.set-save').click();expect(moves.nth(0).locator('.set-progress-text')).to_have_text('4/3 组')
  check(moves.nth(0).locator('.add-set').evaluate("e=>getComputedStyle(e,'::before').backgroundColor")==btnStyle[0]['bg'],'超过目标加号仍相同',w,t)
  assert len(p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets"))==len(d['sets'])+1
  assert not errors,errors
  print('PASS interaction',w,t,flush=True)
 except Exception as e:
  failures.append(f'{w}/{t}: {e}');print('FAIL',w,t,str(e)[:500],flush=True);p.screenshot(path=str(a.out/f'FAIL-{w}-{t}.png'));traceback.print_exc()
 finally:c.close()
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/headless/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
  for w in a.width or [360,390,430]:
   for t in a.theme or ['light','dark']:run(browser,w,t)
  browser.close()
finally:server.shutdown()
(a.out/'measurements.json').write_text(json.dumps({'stage':a.stage,'captures':result,'interactionFailures':failures,'cosmeticDifferences':cosmetic},ensure_ascii=False,indent=2))
print('RESULT',len(result),'captures',len(failures),'interaction failures',len(cosmetic),'cosmetic differences',flush=True)
for f in cosmetic:print('DIFF',f,flush=True)
if failures or (a.stage=='after' and cosmetic):sys.exit(1)
