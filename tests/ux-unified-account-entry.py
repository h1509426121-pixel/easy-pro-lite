"""Real production-mode UI with only synthetic data and blocked external traffic."""
import json, os, threading
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import legacy_document,seed_legacy
ROOT=Path(__file__).resolve().parents[1]
class H(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
s=ThreadingHTTPServer(('127.0.0.1',0),partial(H,directory=str(ROOT/'dist')))
threading.Thread(target=s.serve_forever,daemon=True).start();URL=f'http://127.0.0.1:{s.server_port}/'
OUT=Path(os.environ.get('UNIFIED_SCREENSHOTS','/tmp/easy-unified-account-evidence'));OUT.mkdir(parents=True,exist_ok=True)
DB='easy-pro-store-v1';CLOUD='easy-pro-cloud-v1'
def btn(p,n):return p.get_by_role('button',name=n,exact=True)
def title(p,n):expect(p.get_by_role('heading',name=n,exact=True)).to_be_visible()
def raw(p,k):return p.evaluate('k=>localStorage.getItem(k)',k)
def capture(p,lab):p.screenshot(path=str(OUT/(lab+'.png')),animations='disabled')
def settings(p):btn(p,'设置').click();title(p,'设置')
def go(p,n):p.get_by_text(n,exact=True).click();title(p,n)
def cancel(p,origin):
 btn(p,'关闭').click();title(p,origin)
 assert p.locator('.settings-auth-form').count()==0
def form(p):
 title(p,'登录账号')
 expect(p.locator('.settings-auth-form')).to_be_visible()
 assert p.get_by_label('账号名',exact=True).count()==1
 assert p.get_by_label('密码',exact=True).count()==1
 expect(btn(p,'登录')).to_be_disabled()
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
def pair_data():
 d=legacy_document('甲');a=d['profiles'][0]['id'];b='synthetic-legacy-b'
 d['profiles'].append({'id':b,'name':'乙'})
 d['plans'].append({**d['plans'][0],'id':'scheme:default:'+b,'profileId':b})
 d['sets']=[{'id':'synthetic-'+str(i),'profileId':a if i<281 else b,'day':'2026-12-25','movementId':'preset:machine-curl','movementName':'器械弯举','equipmentId':'eq-07','mode':'total','weight':20+i%8,'reps':8+i%3,'perSide':False,'note':'合成测试','createdAt':'2026-12-25T01:00:00Z','updatedAt':'2026-12-25T01:00:00Z'} for i in range(513)]
 return d
def setup(b,w,t,pair=False,shared=False):
 c=b.new_context(viewport={'width':w,'height':790},is_mobile=True,has_touch=True,color_scheme=t,service_workers='block',device_scale_factor=1)
 p=c.new_page();p.set_default_timeout(7000);calls=[];errors=[]
 def route(r):
  if r.request.url.startswith(URL):r.continue_()
  else:calls.append(r.request.url);r.abort()
 p.route('**/*',route);p.on('pageerror',lambda e:errors.append(str(e)))
 if pair:seed_legacy(p,pair_data())
 if shared:
  room={'endpoint':'https://synthetic-release-fixture.invalid','anonKey':'synthetic-only','roomKey':'a'*64,'cursor':0,'stamps':{},'lastPushAt':'','offline':False}
  p.add_init_script('if(!localStorage.getItem('+json.dumps(CLOUD)+'))localStorage.setItem('+json.dumps(CLOUD)+','+json.dumps(json.dumps(room))+')')
 p.goto(URL);expect(btn(p,'设置')).to_be_visible();return c,p,calls,errors
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--no-sandbox','--disable-dev-shm-usage'])
  for w in [320,375,430]:
   for t in ['light','dark']:
    c,p,calls,errors=setup(b,w,t)
    baseline=raw(p,DB)
    settings(p);go(p,'账号与备份')
    expect(p.get_by_text('导出备份文件',exact=True)).to_be_visible()
    expect(p.get_by_text('从文件恢复',exact=True)).to_be_visible()
    assert p.locator('input[autocomplete=username]').count()==0
    capture(p,f'{w}-{t}-backup')
    p.get_by_text('登录账号',exact=True).click();form(p);capture(p,f'{w}-{t}-login')
    p.get_by_label('账号名',exact=True).fill('synthetic_user')
    p.get_by_label('密码',exact=True).fill('synthetic-only-password')
    btn(p,'显示密码').click();expect(p.get_by_label('密码',exact=True)).to_have_attribute('type','text')
    btn(p,'隐藏密码').click();expect(p.get_by_label('密码',exact=True)).to_have_attribute('type','password')
    p.set_viewport_size({'width':w,'height':480});p.locator('.settings-auth-form button[type=submit]').scroll_into_view_if_needed()
    box=p.locator('.settings-auth-form button[type=submit]').bounding_box();assert box and box['height']>=44 and box['y']>=0 and box['y']+box['height']<=481,box
    p.set_viewport_size({'width':w,'height':790})
    btn(p,'忘记密码？').click();title(p,'重置密码');expect(p.get_by_label('重置码')).to_be_visible()
    expect(p.get_by_label('怎样找回密码')).to_contain_text('反馈建议')
    expect(p.get_by_label('怎样找回密码')).to_contain_text('15 分钟内有效')
    expect(p.get_by_label('怎样找回密码')).to_contain_text('不要在反馈中填写密码或重置码')
    btn(p,'返回登录').click();form(p);expect(p.get_by_label('密码',exact=True)).to_have_value('')
    btn(p,'没有账号？注册').click();title(p,'注册账号');capture(p,f'{w}-{t}-register')
    btn(p,'返回').click();form(p)
    cancel(p,'账号与备份');btn(p,'返回').click();title(p,'设置')
    go(p,'训练搭子');capture(p,f'{w}-{t}-buddy')
    p.get_by_text('添加搭子',exact=True).click();form(p);expect(p.get_by_label('账号名',exact=True)).to_have_value('')
    page_title=p.get_by_role('heading',name='登录账号',exact=True)
    p.keyboard.press('Escape');title(p,'训练搭子');p.get_by_text('添加搭子',exact=True).click();form(p)
    # Actual browser Back must return to the same settings leaf.
    p.evaluate('history.back()');title(p,'训练搭子')
    btn(p,'关闭').click();expect(p.get_by_role('dialog',name='设置')).to_have_count(0)
    assert raw(p,DB)==baseline and not calls and not errors,(calls,errors)
    print(f'PASS {w} {t}: single login from both entries, register/reset/back, field cleanup, mobile viewport, no storage/network changes',flush=True);c.close()
  for shared in [False,True]:
   c,p,calls,errors=setup(b,375,'light',True,shared)
   old=raw(p,DB);cloud=raw(p,CLOUD)
   btn(p,'切换训练人，当前：甲').click();expect(btn(p,'切换训练人，当前：乙')).to_be_visible()
   settings(p);go(p,'训练搭子');expect(p.get_by_text('甲',exact=True)).to_be_visible()
   capture(p,'legacy-shared' if shared else 'legacy-local')
   p.get_by_text('添加搭子',exact=True).click()
   if shared:
    expect(p.get_by_text('暂不能添加新搭子',exact=True)).to_be_visible()
    expect(p.get_by_text('现有训练和共享不受影响。',exact=False)).to_be_visible()
    expect(p.get_by_text('改用个人账号',exact=True)).to_have_count(0)
    expect(p.get_by_role('group',name='确认关闭共享同步')).to_have_count(0)
    assert raw(p,CLOUD)==cloud
    expect(p.locator('.settings-auth-form')).to_have_count(0)
    capture(p,'legacy-shared-invite-blocked')
    btn(p,'查看同步设置').click();title(p,'数据与同步')
    expect(btn(p,'关闭同步')).to_be_visible()
    btn(p,'关闭同步').click();expect(p.get_by_role('group',name='确认关闭同步')).to_be_visible()
    btn(p,'取消').click();assert raw(p,CLOUD)==cloud
    btn(p,'返回').click();title(p,'设置')
   else:
    form(p);capture(p,'legacy-login')
    p.get_by_label('密码',exact=True).fill('only-in-memory')
    btn(p,'返回').click();title(p,'训练搭子')
    p.get_by_text('添加搭子',exact=True).click();form(p)
    expect(p.get_by_label('密码',exact=True)).to_have_value('')
    cancel(p,'训练搭子');btn(p,'返回').click();title(p,'设置')
   go(p,'账号与备份')
   expect(p.get_by_text('导出备份文件',exact=True)).to_be_visible()
   if shared:expect(p.get_by_text('登录账号',exact=True)).to_have_count(0)
   else:p.get_by_text('登录账号',exact=True).click();form(p);cancel(p,'账号与备份')
   btn(p,'关闭').click();expect(p.get_by_role('dialog',name='设置')).to_have_count(0)
   assert raw(p,DB)==old and raw(p,CLOUD)==cloud
   # Legacy daily use: switch and actually save a new set attributed only to 乙.
   btn(p,'训练').click();p.get_by_role('tab',name='今日训练').click()
   btn(p,'选择自由加练动作').click()
   p.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill('器械弯举')
   p.locator('.movement-picker-body').get_by_role('button',name='器械弯举',exact=False).first.click()
   p.get_by_role('spinbutton',name='次数',exact=True).fill('12')
   p.locator('.set-save').click()
   p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===514")
   before=json.loads(old);after=json.loads(raw(p,DB))
   assert {r['id']:r for r in after['sets'] if r['id'].startswith('synthetic-')}=={r['id']:r for r in before['sets']}
   new=[r for r in after['sets'] if not r['id'].startswith('synthetic-')]
   assert len(new)==1 and new[0]['profileId']=='synthetic-legacy-b'
   assert before['plans']==after['plans']
   btn(p,'切换训练人，当前：乙').click();expect(btn(p,'切换训练人，当前：甲')).to_be_visible()
   btn(p,'地图').click();expect(p.get_by_role('searchbox',name='搜索器械')).to_be_visible()
   assert raw(p,CLOUD)==cloud and not any('/auth/v1/' in x or 'easy_v4_' in x for x in calls) and not errors
   print(f'PASS legacy pair shared={shared}: 513 original rows exact, 1 new set for correct owner, plans/map/switch intact, cloud config unchanged',flush=True);c.close()
  b.close()
finally:s.shutdown()
