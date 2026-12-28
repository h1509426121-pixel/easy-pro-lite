"""Local, synthetic Chromium QA; run from built checkout. Set DIST, CHROMIUM_PATH, and optionally RESULT_PATH."""
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy
import json,re,sys,traceback,os
class Handler(SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
sv=ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=os.environ.get('DIST', 'dist')))
Thread(target=sv.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{sv.server_port}/'
errors=[];checks=[];ext=[];layouts=[]
def verify(case,value):
 if not value: raise AssertionError(case)
 checks.append(case)
def doc(p): return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
def button(p,name):return p.get_by_role('button',name=name,exact=True)
def tab(p,name):return p.get_by_role('tab',name=name,exact=True)
def new(b,size,theme):
 c=b.new_context(viewport={'width':size,'height':780},device_scale_factor=1,is_mobile=True,has_touch=True,color_scheme=theme,timezone_id='Asia/Shanghai',service_workers='block',reduced_motion='reduce')
 p=c.new_page();p.set_default_timeout(3500);p.on('pageerror',lambda e:errors.append(str(e)));p.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
 def guard(route):
  if route.request.url.startswith(url): return route.continue_()
  ext.append(route.request.url.split('?')[0]);return route.abort()
 c.route('**/*',guard)
 p.clock.set_fixed_time('2026-12-25T10:00:00+08:00');seed_legacy(p);p.goto(url);expect(tab(p,'今日训练')).to_be_visible()
 return c,p
def bounds(p,label,size,theme):
 observed=p.evaluate("""() => ({client:document.documentElement.clientWidth,outer:document.documentElement.scrollWidth,body:document.body.scrollWidth,theme:document.documentElement.dataset.theme,bg:getComputedStyle(document.body).backgroundColor})""")
 verify(f'{label} {size} {theme} root bounds',observed['client']==size and observed['outer']<=size and observed['body']<=size and observed['theme']==theme)
 layouts.append([size,theme,label,observed['outer'],observed['bg']])
def training(p):
 button(p,'平板杠铃卧推，记一组').click();p.get_by_role('spinbutton',name='每侧').fill('20');p.get_by_role('spinbutton',name='次数').fill('8');button(p,'保存第1组').click()
 expect(p.get_by_role('dialog')).to_have_count(0);d=doc(p);verify('new set',len(d['sets'])==1 and d['sets'][0]['reps']==8);rid=d['sets'][0]['id']
 p.reload();button(p,'平板杠铃卧推，查看已记录组').click();p.locator('.record').first.click();verify('read after reload',p.get_by_role('spinbutton',name='次数').input_value()=='8')
 p.get_by_role('spinbutton',name='次数').fill('9');button(p,'保存第1组').click();expect(p.get_by_role('dialog')).to_have_count(0);d=doc(p);verify('edited same set',len(d['sets'])==1 and d['sets'][0]['id']==rid and d['sets'][0]['reps']==9)
 p.reload();button(p,'平板杠铃卧推，查看已记录组').click();dr=button(p,'删除第 1 组');dr.click();verify('delete confirmation retains set',len(doc(p)['sets'])==1);dr.click();expect(dr).to_have_count(0);p.reload();expect(button(p,'平板杠铃卧推，记一组')).to_be_visible();d=doc(p);verify('deleted+reloaded+tombstone',not d['sets'] and rid in d['_tombstones'])
def sport(p):
 button(p,'记其他运动').click();button(p,'自定义').click();p.get_by_placeholder('输入运动名称').fill('本机测试骑行');p.get_by_label('时长（分钟）').fill('22');button(p,'保存').click();expect(p.get_by_role('dialog')).to_have_count(0);p.reload(); expect(p.get_by_text('本机测试骑行',exact=True)).to_be_visible();s=doc(p)['sports'];verify('custom sport survives reload',len(s)==1 and s[0]['duration']==22 and s[0]['sportName']=='本机测试骑行')
def body(p):
 button(p,'数据').click();button(p,'记录').click();p.get_by_label('体重（kg）').fill('72.5');p.get_by_label('体脂率（%）').fill('18');button(p,'保存').click();expect(p.get_by_role('dialog')).to_have_count(0);p.reload();button(p,'数据').click();button(p,'记录').click();verify('body inputs persisted',p.get_by_label('体重（kg）').input_value()=='72.5' and p.get_by_label('体脂率（%）').input_value()=='18');button(p,'关闭').click()
def plan(p):
 button(p,'训练').click();tab(p,'周计划').click();button(p,'方案管理').click();p.get_by_role('button',name='导入计划',exact=True).click();p.get_by_role('dialog',name='导入计划').get_by_role('button',name='AI 模板',exact=True).click()
 t=p.get_by_role('textbox',name='AI 计划文本');t.fill(json.dumps({'name':'本机回归方案','days':{'周一':{'moves':['平板杠铃卧推']},'周日':{'isFreeDay':True}}},ensure_ascii=False));button(p,'识别预览').click();expect(p.get_by_text('方案名称：本机回归方案')).to_be_visible();verify('preview did not commit',not any(x['name']=='本机回归方案' for x in doc(p)['plans']));button(p,'导入并启用新计划').click();expect(p.get_by_role('dialog')).to_have_count(0);p.reload();tab(p,'周计划').click();expect(button(p,'当前生效方案')).to_contain_text('本机回归方案');d=[x for x in doc(p)['plans'] if x['name']=='本机回归方案'];verify('import persists and active',len(d)==1 and d[0]['active'])
def view(p,size,theme):
 bounds(p,'today',size,theme);tab(p,'周计划').click();bounds(p,'week',size,theme);button(p,'地图').click();sb=p.get_by_role('searchbox',name='搜索器械');expect(sb).to_be_visible();sb.fill('哑铃');verify(f'map search input {size} {theme}',sb.input_value()=='哑铃');bounds(p,'map',size,theme);p.locator('.map-results button').first.click();card=p.get_by_role('dialog');expect(card).to_be_visible();expect(card.locator('button[aria-label=关闭]')).to_be_visible();bounds(p,'equipment',size,theme);button(card,'关闭').click();button(p,'数据').click();expect(button(p,'记录')).to_be_visible();bounds(p,'data',size,theme);button(p,'记录').click();expect(p.get_by_role('dialog')).to_be_visible();bounds(p,'sheet',size,theme);button(p,'关闭').click();button(p,'训练').click();expect(tab(p,'今日训练')).to_be_visible()
def run():
 with sync_playwright() as play:
  b=play.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage']); print('browser',b.version,flush=True)
  for item in [training,sport,body,plan]:
   c,p=new(b,375,'light')
   try: item(p);print('PASS',item.__name__,flush=True)
   except BaseException as e: print('FAIL',item.__name__,type(e).__name__,str(e)[:500],p.locator('body').inner_text()[-500:],flush=True);errors.append(item.__name__+':'+str(e)[:120])
   c.close()
  for size in (320,375,430):
   for theme in ('light','dark'):
    c,p=new(b,size,theme)
    try:view(p,size,theme);print('PASS view',size,theme,flush=True)
    except BaseException as e:print('FAIL view',size,theme,str(e)[:320],flush=True);errors.append(str(e)[:130])
    c.close()
  b.close()
try:run()
finally:
 sv.shutdown();sv.server_close();print('checks',len(checks),'layouts',len(layouts),'errors',len(errors),'external',len(ext),flush=True);Path(os.environ.get('RESULT_PATH','/tmp/easypro-browser-matrix-results.json')).write_text(json.dumps(dict(checks=checks,errors=errors,layouts=layouts,external=ext),ensure_ascii=False));sys.exit(1 if errors else 0)
