"""Real built UI, all non-loopback requests intercepted. Synthetic local profiles only."""
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from os import environ
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import complete_first_launch, legacy_document, seed_legacy
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*_):pass
root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'dist')))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/';dbkey='easy-pro-store-v1';cloudkey='easy-pro-cloud-v1'
room={'endpoint':'https://test.invalid','anonKey':'synthetic-public','roomKey':'a'*64,'cursor':0,'stamps':{},'lastPushAt':''}
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
  def page(w=375,theme='light',legacy=False,with_room=False):
   c=b.new_context(viewport={'width':w,'height':780},color_scheme=theme);calls=[]
   def route(r):
    if r.request.url.startswith(url):r.continue_()
    else:calls.append(r.request.url);r.abort()
   c.route('**/*',route);p=c.new_page();p.set_default_timeout(9000)
   if legacy:
    d=legacy_document('甲');d['profiles'].append({'id':'synthetic-profile-yu','name':'乙'})
    seed_legacy(p,d)
    if with_room:
     import json
     p.add_init_script('if(location.hostname==="127.0.0.1" && localStorage.getItem("'+cloudkey+'")===null)localStorage.setItem("'+cloudkey+'",'+json.dumps(json.dumps(room))+')')
   p.goto(url)
   if not legacy and p.get_by_role('heading',name='怎么称呼你？').is_visible():complete_first_launch(p)
   expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
   return c,p,calls
  def no_auth(calls): assert not any('/auth/v1/' in x or 'easy-phone-auth' in x or 'easy_v2_' in x for x in calls),calls
  def settings(p):p.get_by_role('button',name='设置',exact=True).click();expect(p.get_by_role('heading',name='设置',exact=True)).to_be_visible()
  def buddies(p):p.get_by_role('button',name='训练搭子',exact=False).click();expect(p.get_by_role('heading',name='训练搭子',exact=True)).to_be_visible()
  folder=environ.get('OPTIN_SCREENSHOTS')
  def picture(p,label):
   if folder:
    Path(folder).mkdir(parents=True,exist_ok=True);p.screenshot(path=str(Path(folder)/(label+'.png')))
  if environ.get('FEATURE_OFF')=='1':
   c,p,calls=page();expect(p.locator('.switch-pill')).to_have_count(0)
   settings(p);expect(p.get_by_role('button',name='训练搭子',exact=True)).to_have_count(0);no_auth(calls);c.close()
   print('PASS default-off UI unchanged',flush=True)
  else:
   c,p,calls=page()
   expect(p.locator('.switch-pill')).to_have_count(0)
   expect(p.get_by_role('button',name='开启训练搭子')).to_have_count(0)
   settings(p);buddies(p)
   expect(p.get_by_role('button',name='添加搭子')).to_be_visible()
   p.get_by_role('button',name='添加搭子').click();expect(p.get_by_label('账号名',exact=True)).to_be_visible()
   no_auth(calls);p.get_by_role('button',name='返回',exact=True).click();expect(p.get_by_role('heading',name='训练搭子',exact=True)).to_be_visible()
   p.get_by_role('button',name='返回',exact=True).click();expect(p.get_by_role('heading',name='设置',exact=True)).to_be_visible()
   p.get_by_role('button',name='关闭',exact=True).click();expect(p.get_by_role('button',name='设置',exact=True)).to_be_focused()
   no_auth(calls);c.close();print('PASS 1 single guest unchanged, Settings opt-in and back, zero account calls',flush=True)
   c,p,calls=page(legacy=True)
   p.get_by_role('button',name='切换训练人，当前：甲').click();expect(p.get_by_role('button',name='切换训练人，当前：乙')).to_be_visible()
   baseline=p.evaluate("localStorage.getItem('"+dbkey+"')")
   settings(p);expect(p.get_by_role('button',name='训练搭子 本机协作')).to_be_visible();buddies(p)
   expect(p.get_by_text('甲',exact=True)).to_be_visible()
   expect(p.get_by_text('本机',exact=True)).to_be_visible()
   expect(p.get_by_text('旧同步仍开启',exact=False)).to_have_count(0)
   expect(p.get_by_role('button',name='改用个人账号',exact=False)).to_have_count(0)
   expect(p.get_by_label('账号名',exact=True)).to_have_count(0)
   picture(p,'offline-existing')
   p.get_by_role('button',name='添加搭子',exact=False).click();expect(p.get_by_label('账号名',exact=True)).to_be_visible()
   no_auth(calls);assert p.evaluate("localStorage.getItem('"+dbkey+"')")==baseline
   c.close();print('PASS 2 offline existing pair remains enabled without remote claim or login',flush=True)
   for width in [320,375,430]:
    for theme in ['light','dark']:
     c,p,calls=page(width,theme,legacy=True,with_room=True)
     baseline=p.evaluate("localStorage.getItem('"+dbkey+"')");cloud_before=p.evaluate("localStorage.getItem('"+cloudkey+"')")
     p.get_by_role('button',name='切换训练人，当前：甲').click()
     expect(p.get_by_role('button',name='切换训练人，当前：乙')).to_be_visible()
     expect(p.get_by_role('dialog')).to_have_count(0)
     p.get_by_role('button',name='切换训练人，当前：乙').click()
     expect(p.get_by_role('button',name='切换训练人，当前：甲')).to_be_visible();expect(p.get_by_role('dialog')).to_have_count(0)
     assert p.evaluate("localStorage.getItem('"+dbkey+"')")==baseline
     assert p.evaluate("localStorage.getItem('"+cloudkey+"')")==cloud_before
     no_auth(calls);picture(p,f'local-{width}-{theme}')
     settings(p);expect(p.get_by_role('button',name='训练搭子 共享中')).to_be_visible();buddies(p)
     expect(p.get_by_text('乙',exact=True)).to_be_visible()
     expect(p.get_by_text('共享中',exact=True)).to_be_visible()
     expect(p.get_by_role('button',name='改用个人账号',exact=False)).to_have_count(0)
     picture(p,f'legacy-default-{width}-{theme}')
     p.get_by_role('button',name='添加搭子',exact=False).click()
     expect(p.get_by_text('暂不能添加新搭子',exact=True)).to_be_visible()
     expect(p.get_by_role('button',name='改用个人账号',exact=False)).to_have_count(0)
     assert p.evaluate("localStorage.getItem('"+cloudkey+"')")==cloud_before
     assert p.evaluate("localStorage.getItem('"+dbkey+"')")==baseline
     no_auth(calls);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
     picture(p,f'optin-{width}-{theme}')
     p.get_by_role('button',name='返回',exact=True).click();expect(p.get_by_role('heading',name='设置',exact=True)).to_be_visible()
     p.get_by_role('button',name='关闭',exact=True).click()
     expect(p.get_by_role('button',name='切换训练人，当前：甲')).to_be_visible()
     no_auth(calls);c.close()
     print(f'PASS old pair cycles exactly and Settings entry opt-in only: {width} {theme}',flush=True)
  b.close()
finally:server.shutdown()
