"""Full application responsiveness profiling; isolated synthetic records only.
Run: CHROMIUM_PATH=... python tests/app-performance-browser.py DIST OUT [repeats]
A real browser with 4x CPU slowdown, not a physical-device latency claim.
"""
import sys,os,time,json,copy,collections
from pathlib import Path
from datetime import timedelta,timezone
from functools import partial
from threading import Thread
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy
fixture=SourceFileLoader('mrfixture',str(Path(__file__).with_name('ux-muscle-readiness.py'))).load_module()
dist=Path(sys.argv[1]).resolve();out=Path(sys.argv[2]).resolve();out.mkdir(parents=True,exist_ok=True)
repeats=int(sys.argv[3]) if len(sys.argv)>3 else 1
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)));Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
def doc_for(stress):
 doc=fixture.training_document();base=copy.deepcopy(doc['sets']);pid=doc['profiles'][0]['id']
 doc['profiles'].append({'id':'synthetic-profile-b','name':'合成乙','gymMode':'generic'})
 for i in range(1,stress+1):
  for s in base:
   row=copy.deepcopy(s);dt=fixture.NOW.fromisoformat(s['performedAt'])-timedelta(days=21*i);instant=dt.astimezone(timezone.utc).isoformat().replace('+00:00','Z')
   row.update(id=s['id']+f'-{i}',day=dt.astimezone(fixture.NOW.tzinfo).date().isoformat(),performedAt=instant,createdAt=instant,updatedAt=instant,recordedAt=instant)
   doc['sets'].append(row)
 for s in base:
  row=copy.deepcopy(s);row.update(id=s['id']+'-b',profileId='synthetic-profile-b');doc['sets'].append(row)
 doc['bodyStats']=[dict(id='measure-'+str(i),profileId=pid,day=(fixture.NOW-timedelta(days=i)).date().isoformat(),weight=72+i%10/10,bodyFat=19.2,updatedAt=fixture.NOW.isoformat()) for i in range(180)]
 return doc
def get_hot(profile):
 nodes={x['id']:x['callFrame'] for x in profile['nodes']};samples=profile.get('samples',[]);deltas=profile.get('timeDeltas',[])
 totals=collections.Counter()
 for i,d in zip(samples,deltas):
  c=nodes[i];name=c['functionName'] or '(anonymous)'
  if name not in ('(idle)','(program)','(garbage collector)'):totals[(name,c['url'],c['lineNumber'])]+=d/1000
 return [{'fn':k[0],'file':k[1],'line':k[2],'self_ms':round(v,1)} for k,v in totals.most_common(12)]
def case(b,stress,run,mapped=False):
 doc=doc_for(stress)
 if mapped:doc['profiles'][0]['gymMode']='mapped'
 c=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',locale='zh-CN',service_workers='block',reduced_motion='reduce')
 c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
 p=c.new_page();p.set_default_timeout(20000);errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 p.clock.set_fixed_time(fixture.NOW);seed_legacy(p,doc)
 cdp=c.new_cdp_session(p);cdp.send('Emulation.setCPUThrottlingRate',{'rate':4});cdp.send('Profiler.enable')
 p.add_init_script("""window.metrics=[];new PerformanceObserver(l=>{for(const e of l.getEntries())window.metrics.push({start:e.startTime,duration:e.duration})}).observe({type:'longtask',buffered:true});window.gaps=[];let last=performance.now();function frame(t){window.gaps.push({t,d:t-last});last=t;requestAnimationFrame(frame)}requestAnimationFrame(frame)""")
 rows=[]
 def timed(name,action,ready,init=False):
  if not init:p.wait_for_timeout(180)
  if init: startnav=time.monotonic();ts=0
  else:ts=p.evaluate('performance.now()');startnav=time.monotonic()
  cdp.send('Profiler.start');action();ready()
  p.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
  elapsed=(time.monotonic()-startnav)*1000
  p.wait_for_timeout(150)
  profile=cdp.send('Profiler.stop')['profile']
  m=p.evaluate('t=>({longTasks:metrics.filter(x=>x.start>=t),maxFrameGap:Math.max(0,...gaps.filter(x=>x.t>=t).map(x=>x.d))})',ts)
  result={'name':name,'ready_ms':round(elapsed),'longest_task_ms':max([x['duration'] for x in m['longTasks']]+[0]),'max_frame_gap_ms':round(m['maxFrameGap']),'hot':get_hot(profile)}
  rows.append(result);print(stress,mapped,name,result['ready_ms'],result['longest_task_ms'],result['max_frame_gap_ms'],flush=True)
  (out/f'{stress}-{mapped}-{run}-{name}.cpuprofile').write_text(json.dumps(profile))
 def btn(name,scope=p):return scope.get_by_role('button',name=name,exact=True)
 def vis(l):expect(l).to_be_visible()
 def switch(name,screen):
  timed('tab-'+screen,lambda:btn(name).tap(),lambda:vis(p.locator(f'.panel[data-screen="{screen}"]:not([inert])')))
 def close(s):
  btn('关闭',s).tap();expect(s).to_have_count(0);p.wait_for_timeout(100)
 def open_sheet(name,ready=None,tag=None):
  s=p.get_by_role('dialog',name=name,exact=True)
  timed(tag or name,lambda:btn(name).tap(),lambda:vis(ready(s) if ready else s));return s
 timed('cold-start',lambda:p.goto(url),lambda:vis(btn('设置')),True)
 timed('warm-start',lambda:p.reload(),lambda:vis(btn('设置')),True)
 timed('profile-switch',lambda:btn('切换训练人，当前：小林').tap(),lambda:vis(btn('切换训练人，当前：合成乙')))
 timed('profile-return',lambda:btn('切换训练人，当前：合成乙').tap(),lambda:vis(btn('切换训练人，当前：小林')))
 timed('set-open',lambda:p.locator('.add-set').first.tap(),lambda:vis(p.locator('.record-set-sheet')))
 s=p.locator('.record-set-sheet')
 if s.locator('button[aria-label="增加重量"]').count():
  weight=s.get_by_role('spinbutton',name='重量',exact=True);previous=weight.input_value()
  timed('set-weight-increase',lambda:btn('增加重量',s).tap(),lambda:expect(weight).not_to_have_value(previous))
 timed('set-more',lambda:s.locator('.more-options summary').tap(),lambda:vis(btn('计重方式',s)))
 # Save a real new group on the disposable synthetic profile.
 if s.locator('.set-save').is_disabled():
  for field in s.get_by_role('spinbutton').all():
   if not field.input_value():field.fill('8')
 expect(s.locator('.set-save')).to_be_enabled()
 before=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length")
 timed('set-save',lambda:s.locator('.set-save').tap(),lambda:expect(s).to_have_count(0))
 assert p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length")==before+1
 timed('movement-picker',lambda:btn('选择自由加练动作').tap(),lambda:vis(p.get_by_role('dialog',name='选择自由加练动作')))
 s=p.get_by_role('dialog',name='选择自由加练动作')
 timed('movement-search',lambda:s.get_by_role('searchbox').fill('卧推'),lambda:vis(s.get_by_text('平板杠铃卧推',exact=True).first));close(s)
 timed('week-tab',lambda:p.get_by_role('tab',name='周计划',exact=True).tap(),lambda:vis(p.locator('.panel[data-screen="week"]:not([inert])')))
 switch('地图','map')
 if mapped:
  timed('map-search',lambda:p.get_by_role('searchbox',name='搜索器械').fill('挂片上斜推胸机'),lambda:vis(p.locator('.map-results .record').first))
  timed('equipment-detail',lambda:p.locator('.map-results .record').first.tap(),lambda:vis(p.locator('.eq-card')))
  btn('关闭',p.locator('.eq-card')).tap()
 else:
  s=open_sheet('添加器械',tag='personal-equipment-picker');close(s)
 switch('数据','data')
 s=open_sheet('训练历史',tag='history-open')
 timed('history-month-picker',lambda:s.locator('.cal-title-btn').tap(),lambda:vis(s.locator('.cal-title-btn')));close(s)
 s=open_sheet('全部身体数据',tag='body-detail')
 expect(s.locator('.body-history-row')).to_have_count(180)
 timed('body-scroll-oldest',lambda:s.locator('.body-history-row').last.scroll_into_view_if_needed(),lambda:expect(s.locator('.body-history-row').last).to_be_in_viewport())
 close(s)
 s=open_sheet('肌群与恢复',lambda s:s.locator('.mr-panel'),tag='recovery-open');close(s)
 s=open_sheet('今日营养',lambda s:s.get_by_role('button',name='早餐，未记录'),tag='nutrition-open');close(s)
 s=open_sheet('健康数据与导入',tag='health-open');close(s)
 s=open_sheet('AI 分析导出',tag='ai-open');close(s)
 s=open_sheet('设置',tag='settings-open');close(s)
 assert not errors,errors
 c.close();return {'sets':len(doc['sets']),'mapped':mapped,'measurements':rows}
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
  results=[]
  for run in range(repeats):
   for stress,mapped in ([(32,True)] if os.getenv('MAPPED_ONLY')=='1' else [(8,False),(32,False),(32,True)]):
    results.append(case(b,stress,run,mapped));(out/'report.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
  b.close()
finally:server.shutdown();server.server_close()
