"""Audit actual deeper views via the same isolated synthetic browser routes.
BASELINE=1 records inconsistencies without failing design assertions.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from pathlib import Path
from threading import Thread
import json,os,sys
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy,legacy_document

fixture=SourceFileLoader('training_fixture',str(Path(__file__).with_name('ux-muscle-readiness.py'))).load_module()
dist,out=map(lambda x:Path(x).resolve(),sys.argv[1:3]);out.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)));Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
baseline=os.getenv('BASELINE')=='1';records=[];issues=[]
def verify(ok,tag,detail=None):
 records.append({'check':tag,'pass':bool(ok),'detail':detail})
 if not ok:issues.append(tag)
def scene(b,w,h,theme,big):
 tag=f'{w}-{theme}'+('-large' if big else '')
 def start(doc):
  c=b.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,device_scale_factor=1,color_scheme=theme,
   timezone_id='Asia/Shanghai',locale='zh-CN',service_workers='block',reduced_motion='reduce')
  c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
  p=c.new_page();p.set_default_timeout(8000);p.clock.set_fixed_time(fixture.NOW)
  seed_legacy(p,doc);p.goto(url)
  if big:p.add_style_tag(content='html{font-size:125%!important}')
  p.on('pageerror',lambda e:issues.append(tag+' page error '+str(e)))
  return c,p
 def btn(p,name):return p.get_by_role('button',name=name,exact=True)
 def close(s):
  label=s.get_attribute('aria-label')
  btn(s,'关闭').tap()
  if label:expect(p.get_by_role('dialog',name=label,exact=True)).to_have_count(0)
  else:expect(s).to_have_count(0)
 def shot(p,name,scope=None):
  p.wait_for_timeout(100);path=out/f'{tag}-{name}.png';p.screenshot(path=str(path))
  if scope is None:scope=p.locator('.panel:not([inert])').first
  if scope.count():
   values=scope.evaluate("""e=>({width:e.clientWidth,scroll:e.scrollWidth,sub:[...e.querySelectorAll('button,select,.input,.list-row,.option,.card,.sheet-head,.sheet-body,.sheet-foot,.list-group,.plan-preview-week,.plan-preview-detail,.eq-card-body')].filter(x=>x.clientWidth>0).map(x=>({cls:x.className,w:x.clientWidth,sw:x.scrollWidth,box:x.getBoundingClientRect().width,fs:getComputedStyle(x).fontSize,pad:getComputedStyle(x).paddingLeft}))})""")
   verify(values['scroll']<=values['width']+1,tag+' '+name+' container fits',values['scroll'])
   for node in values['sub']:verify(node['sw']<=node['w']+1,tag+' '+name+' '+str(node['cls'])+' fits',node)
  records.append({'scene':tag+' '+name,'file':path.name})
 def frame(p,name):
  dialog=p.get_by_role('dialog',name=name);expect(dialog).to_be_visible();return dialog
 # Generic training and all form/picker/date/other-sport modal paths.
 doc=fixture.training_document();doc['profiles'].append({'id':'audit-yu','name':'合成玉','gymMode':'generic'})
 c,p=start(doc)
 try:
  shot(p,'01-today')
  btn(p,'切换训练人，当前：小林').tap()
  expect(btn(p,'切换训练人，当前：合成玉')).to_be_visible();shot(p,'02-profile-switch')
  btn(p,'切换训练人，当前：合成玉').tap();expect(btn(p,'切换训练人，当前：小林')).to_be_visible()
  p.locator('.day-date').tap();s=p.get_by_role('dialog').last;expect(s).to_be_visible();shot(p,'03-date',s);close(s)
  p.locator('.add-set').first.tap();s=p.locator('.record-set-sheet');expect(s).to_be_visible();shot(p,'04-set',s)
  s.locator('.more-options summary').tap();shot(p,'05-set-advanced',s)
  btn(s,'计重方式').tap();nested=p.get_by_role('dialog').last;expect(nested).to_be_visible();shot(p,'06-weight-picker',nested);close(nested)
  close(s)
  btn(p,'选择自由加练动作').tap();s=frame(p,'选择自由加练动作');shot(p,'07-movement-picker',s)
  s.get_by_role('searchbox').fill('卧推');shot(p,'08-movement-results',s);close(s)
  btn(p,'记其他运动').tap();s=p.get_by_role('dialog').last;shot(p,'09-sport',s);btn(s,'自定义').tap();shot(p,'10-sport-custom',s);close(s)
  p.get_by_role('tab',name='周计划',exact=True).tap();shot(p,'11-week')
  btn(p,'方案管理').tap();s=frame(p,'方案管理');shot(p,'12-plan-menu',s)
  btn(s,'导入计划').tap();s=frame(p,'导入计划');shot(p,'13-import-menu',s)
  btn(s,'粘贴计划').tap();s.get_by_role('textbox',name='计划内容').fill(json.dumps({'name':'合成整周计划','days':{'周一':{'title':'上肢训练','moves':[{'name':'平板杠铃卧推','target':'3组×8次'}, {'name':'高位下拉','target':'2组×10次'}]},'周四':{'title':'下肢训练','moves':[{'name':'倒蹬','target':'3组×12次'}]}}},ensure_ascii=False))
  btn(s,'预览').tap();s=frame(p,'计划预览');shot(p,'14-plan-preview',s)
  s.locator('.plan-preview-detail > summary').tap();shot(p,'15-plan-preview-expanded',s);close(s)
  btn(p,'地图').tap();shot(p,'16-personal-map')
  btn(p,'添加器械').tap();s=frame(p,'添加器械');shot(p,'17-personal-add',s)
  s.get_by_role('searchbox').fill('倒蹬');shot(p,'18-personal-results',s)
  s.locator('.personal-gym-choice button').first.tap();shot(p,'19-personal-selected',s);close(s)
  btn(p,'设置').tap();d=frame(p,'设置');shot(p,'20-settings',d)
  d.locator('.profile-card').tap();shot(p,'21-profile-manage',d)
  btn(d,'返回').tap();d.get_by_role('button',name='账号与备份',exact=False).tap();shot(p,'22-account-backup',d)
  if d.get_by_role('button',name='登录账号',exact=False).count():
   d.get_by_role('button',name='登录账号',exact=False).tap();shot(p,'23-login',d);btn(d,'返回').tap()
  else: records.append({'scene':tag+' legacy identity login not offered; account-specific tests cover login'})
  btn(d,'返回').tap();d.get_by_role('button',name='反馈建议',exact=False).tap();shot(p,'24-feedback',d)
  close(d)
 finally:c.close()
 # Mapped equipment, guide and parameter disclosures.
 doc=legacy_document('合成训练人');doc['profiles'][0]['gymMode']='mapped'
 c,p=start(doc)
 try:
  btn(p,'地图').tap();shot(p,'25-mapped-map')
  p.get_by_role('searchbox',name='搜索器械').fill('挂片上斜推胸机');shot(p,'26-map-results')
  p.locator('.map-results .record').first.tap();s=p.locator('.eq-card');expect(s).to_be_visible();shot(p,'27-equipment-card',s)
  s.get_by_text('动作指导',exact=True).tap();shot(p,'28-equipment-guide',s)
  s.get_by_text('姿势细节',exact=True).tap();shot(p,'29-equipment-guide-depth',s)
  s.get_by_text('动作指导',exact=True).tap();s.get_by_text('器械参数',exact=True).tap();shot(p,'30-equipment-parameters',s);btn(s,'关闭').tap()
 finally:c.close()
 # Data history, actual body trend and growth chart with synthetic measures.
 doc=fixture.training_document();pid=doc['profiles'][0]['id']
 doc['bodyStats']=[dict(id='body-'+str(i),profileId=pid,day='2026-12-'+str(day),weight=weight,bodyFat=19.2,skeletalMuscle=31.0,updatedAt='2026-12-'+str(day)+'T01:00:00Z') for i,(day,weight) in enumerate([(20,72.4),(23,73.1),(28,72.8)])]
 c,p=start(doc)
 try:
  btn(p,'数据').tap();shot(p,'31-data')
  btn(p,'全部身体数据').tap();s=p.get_by_role('dialog').last;expect(s).to_be_visible();shot(p,'32-body-detail',s);close(s)
  btn(p,'记录').tap();s=p.get_by_role('dialog').last;shot(p,'33-body-record',s)
  s.get_by_text('更多身体数据',exact=True).tap();shot(p,'34-body-expanded',s);close(s)
  btn(p,'训练历史').tap();s=frame(p,'训练历史');shot(p,'35-history',s)
  s.locator('.cal-title-btn').tap();shot(p,'36-history-months',s);close(s)
 finally:c.close()
 print(tag,'deep scenes captured',flush=True)
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
  dims=[(390,844,'light',False),(320,640,'dark',True),(360,800,'light',False),(375,812,'dark',True),(414,896,'light',True),(430,932,'dark',False)]
  for dim in dims[:1] if os.getenv('ONE_CASE')=='1' else dims:scene(b,*dim)
  b.close()
finally:
 server.shutdown();server.server_close();(out/'audit.json').write_text(json.dumps(records,ensure_ascii=False,indent=2))
print('checks',sum('pass' in c for c in records),'issues',len(issues))
for issue in issues:print('ISSUE',issue)
if issues and not baseline:sys.exit(1)
