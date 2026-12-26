"""Synthetic registration through the actual enabled app. Every remote request intercepted."""
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from os import environ
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import complete_first_launch
import uuid,json
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*_):pass
root=Path(__file__).resolve().parents[1];server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'dist')));Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
uid=str(uuid.uuid4());email='synthetic-registration@example.invalid';calls=[];registered=[]
headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST,GET,OPTIONS','access-control-allow-headers':'apikey,authorization,content-type'}
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox']);c=browser.new_context(viewport={'width':375,'height':780});p=c.new_page();p.set_default_timeout(12000)
  def handler(r):
   q=r.request
   if q.url.startswith(url):return r.continue_()
   if q.method=='OPTIONS':return r.fulfill(status=204,headers=headers,body='')
   path=urlparse(q.url).path;body=q.post_data_json if q.method=='POST' else {};calls.append(path)
   def out(value,status=200):return r.fulfill(status=status,json=value,headers=headers)
   if path=='/functions/v1/easy-phone-auth':
    assert body['phone']=='12345678901'
    if body['action']=='register':
     assert set(body)=={'action','phone','password'} and body['password']=='synthetic-password';registered.append(1);return out({'ok':True,'status':200})
    assert body['action']=='resolve';return out({'ok':True,'status':200,'email':email})
   if path=='/auth/v1/token':
    assert body['email']==email and registered;return out({'access_token':'access-'+uid,'refresh_token':'r-'+uid,'expires_in':3600,'user':{'id':uid,'is_anonymous':False}})
   if path=='/auth/v1/user':return out({'id':uid,'is_anonymous':False})
   rpc=path.rsplit('/',1)[-1]
   if rpc=='easy_v2_me':return out({'user_id':uid,'name':'合成新账户','role':'member','legacy_profile_id':None,'must_change_password':False,'activation_expired':False})
   if rpc=='easy_v2_partners':return out([])
   if rpc in ['easy_v2_mutual_list','easy_v2_partner_link_list']:return out({'owner_id':uid,'requests':[]})
   if rpc=='easy_v2_lite_partner_pull':return out({'owner_id':uid,'records':[],'server_cursor':'0'})
   return r.abort()
  c.route('**/*',handler);p.goto(url);complete_first_launch(p);expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible();expect(p.locator('.switch-pill')).to_have_count(0);assert not calls
  p.get_by_role('button',name='设置',exact=True).click();p.get_by_role('button',name='训练搭子',exact=False).click();p.get_by_role('button',name='开启训练搭子').click();p.get_by_role('button',name='没有账号？注册新账号').click()
  expect(p.get_by_label('新数字账号')).to_be_visible();expect(p.get_by_role('button',name='注册并开启')).to_be_disabled();assert not calls
  p.get_by_label('新数字账号').fill('12345678901');p.get_by_label('密码').fill('short');expect(p.get_by_role('button',name='注册并开启')).to_be_disabled();p.get_by_label('密码').fill('synthetic-password');p.get_by_role('button',name='注册并开启').click()
  expect(p.get_by_role('heading',name='确认自己的训练档案')).to_be_visible();assert len(registered)==1
  p.get_by_role('button',name='开启个人训练档案').click();expect(p.get_by_role('button',name='切换训练人，当前：合成新账户')).to_be_visible()
  print('PASS explicit new-user registration from settings only, invalid password blocked, existing auth+formal UID verified, private profile opened')
  browser.close()
finally:server.shutdown()
