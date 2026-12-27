"""Browser-only regression for the recovered private trial; every remote request blocked."""
import os, sys, tempfile, threading, json
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[1]
DIST=Path(os.environ.get('TRIAL_DIST',ROOT/'dist')).resolve()
class Handler(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(DIST)))
threading.Thread(target=server.serve_forever,daemon=True).start()
URL=f'http://127.0.0.1:{server.server_port}/'
ART=Path(os.environ.get('TRIAL_SCREENSHOTS','/tmp/easypro-auth-ui-evidence'));ART.mkdir(parents=True,exist_ok=True)

def btn(page,text): return page.get_by_role('button',name=text,exact=True)
def visible(loc):expect(loc).to_be_visible(timeout=3000)
def stores(page):return page.evaluate("Object.fromEntries(Object.entries(localStorage).filter(([k])=>/store|trial|session/.test(k)))")
def form(page,heading):
 visible(page.get_by_role('heading',name=heading,exact=True)); assert page.locator('.trial-auth-screen').count()==1,'shared form template absent'
 assert page.get_by_label('账号名',exact=True).count()==1
 assert page.get_by_label('密码',exact=True).count()==1
 assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
 assert page.locator('.trial-auth-fields').count()==1
 assert page.locator('.trial-auth-fields .trial-auth-row').count()==2

with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/easypro-test-runtime/chrome-headless-shell-linux64/chrome-headless-shell'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in [320,375,430]:
  for theme in ['light','dark']:
   context=b.new_context(viewport={'width':width,'height':790},is_mobile=True,has_touch=True,color_scheme=theme,device_scale_factor=1,service_workers='block')
   page=context.new_page();external=[];errors=[]
   def route(r):
    if r.request.url.startswith(URL):r.continue_()
    else:external.append(r.request.url.split('/')[2]);r.abort()
   context.route('**/*',route);page.on('pageerror',lambda e:errors.append(str(e)))
   page.goto(URL);visible(btn(page,'设置'));page.wait_for_timeout(120)
   baseline=stores(page);btn(page,'设置').click();page.get_by_text('训练搭子',exact=True).click();visible(page.get_by_text('添加搭子',exact=True));assert page.locator('input[autocomplete=username]:visible').count()==0
   page.wait_for_timeout(350); buddy_el=page.get_by_role('heading',name='训练搭子',exact=True); buddy_head=buddy_el.bounding_box(); assert buddy_head; buddy_head['x']+=buddy_el.evaluate('(e)=>parseFloat(getComputedStyle(e).paddingLeft)||0')
   page.screenshot(path=str(ART/f'{width}-{theme}-buddy.png'),animations='disabled')
   page.get_by_text('添加搭子',exact=True).click();form(page,'注册账号'); auth_head=page.get_by_role('heading',name='注册账号',exact=True).bounding_box(); assert abs(auth_head['x']-buddy_head['x'])<=3 and abs(auth_head['y']-buddy_head['y'])<=3,(auth_head,buddy_head); page.screenshot(path=str(ART/f'{width}-{theme}-register.png'),animations='disabled')
   page.get_by_text('已有账号？登录',exact=True).click();form(page,'登录账号');page.screenshot(path=str(ART/f'{width}-{theme}-login.png'),animations='disabled')
   page.get_by_label('账号名',exact=True).fill('trial_qa');page.get_by_label('密码',exact=True).fill('temporary-password');btn(page,'显示密码').click();expect(page.get_by_label('密码',exact=True)).to_have_attribute('type','text');btn(page,'隐藏密码').click()
   page.get_by_label('密码',exact=True).focus();page.set_viewport_size({'width':width,'height':480});page.wait_for_timeout(200);page.locator('.trial-auth-screen button[type=submit]').scroll_into_view_if_needed();page.wait_for_timeout(150)
   bb=page.locator('.trial-auth-screen button[type=submit]').bounding_box();assert bb and bb['height']>=44 and bb['y']>=0 and bb['y']+bb['height']<=480+1,bb
   page.screenshot(path=str(ART/f'{width}-{theme}-short.png'),animations='disabled')
   btn(page,'关闭').click();visible(btn(page,'设置'));assert stores(page)==baseline,'UI navigation changed records/session storage';assert not external and not errors,(external,errors)
   page.set_viewport_size({'width':width,'height':790});btn(page,'设置').click();page.get_by_text('账号与备份',exact=True).click();page.get_by_text('账号登录',exact=True).click();form(page,'注册账号');btn(page,'暂时跳过').click();visible(btn(page,'设置'));assert stores(page)==baseline
   print(f'PASS {width} {theme}: unified buddy/account entry, correct navigation, short viewport, no network/storage changes',flush=True); context.close()
 b.close()
