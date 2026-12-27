"""Six real-browser checks of the one-tap legacy-to-private onboarding screen.
All non-loopback traffic is intercepted. No real account, sync room, or data.
"""
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from os import environ
import json
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import complete_first_launch, seed_legacy
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*_):pass
root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'dist')))
Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
cloudkey='easy-pro-cloud-v1';dbkey='easy-pro-store-v1'
room={'endpoint':'https://test.invalid','anonKey':'synthetic-public','roomKey':'a'*64,'cursor':0,'stamps':{},'lastPushAt':''}
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
  def page(width=375,legacy=False):
   c=b.new_context(viewport={'width':width,'height':780}); calls=[]
   def route(r):
    if r.request.url.startswith(url):r.continue_()
    else:calls.append(r.request.url);r.abort()
   c.route('**/*',route);p=c.new_page();p.set_default_timeout(12000)
   if legacy:seed_legacy(p)
   p.goto(url)
   if not legacy and p.get_by_role('heading',name='怎么称呼你？').is_visible():complete_first_launch(p)
   expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible();return c,p,calls
  def seed(p,v,fail=False):
   p.evaluate('([key,v])=>localStorage.setItem(key, JSON.stringify(v))',[cloudkey,v]);p.reload();expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
   if fail:p.evaluate("key=>{const old=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k===key&&JSON.parse(v).roomKey==='')throw new Error('synthetic disk failure');return old.call(this,k,v)}}",cloudkey)
  def select(p):p.get_by_role('button',name='设置',exact=True).click();p.get_by_role('button',name='训练搭子',exact=False).click();expect(p.get_by_role('heading',name='训练搭子')).to_be_visible()
  for w in [320,375,430]:
   c,p,calls=page(w,legacy=True);seed(p,room);before=p.evaluate(f"JSON.parse(localStorage.getItem('{dbkey}'))");select(p)
   assert p.evaluate(f"JSON.parse(localStorage.getItem('{cloudkey}')).roomKey")==room['roomKey']
   expect(p.get_by_text('暂不能添加新搭子',exact=True)).to_be_visible()
   expect(p.get_by_role('button',name='改用个人账号',exact=False)).to_have_count(0)
   expect(p.get_by_label('账号名',exact=True)).to_have_count(0)
   assert p.evaluate('document.documentElement.scrollWidth===innerWidth')
   p.get_by_role('button',name='查看同步设置').click()
   p.get_by_role('button',name='关闭同步',exact=True).click()
   p.get_by_role('button',name='取消',exact=True).click()
   assert p.evaluate(f"JSON.parse(localStorage.getItem('{cloudkey}')).roomKey")==room['roomKey']
   after=p.evaluate(f"JSON.parse(localStorage.getItem('{dbkey}'))")
   assert before['profiles']==after['profiles'] and before['sets']==after['sets']
   assert not any('/auth/v1/' in x for x in calls)
   print(f'PASS ROOT-BR-{w}: invitation restricted, old management still available, cancel leaves exact records and room, no auth, no overflow'); c.close()
  c,p,calls=page(legacy=True);seed(p,room,True);select(p);p.get_by_role('button',name='查看同步设置').click();p.get_by_role('button',name='关闭同步',exact=True).click();p.get_by_role('button',name='确认关闭',exact=True).click();assert p.evaluate(f"JSON.parse(localStorage.getItem('{cloudkey}')).roomKey")==room['roomKey'];expect(p.get_by_label('账号名',exact=True)).to_have_count(0);print('PASS ROOT-BR-04: disk failure leaves old room and blocks login');c.close()
  c,p,calls=page(legacy=True);seed(p,{'roomKey':123});select(p);p.get_by_role('button',name='查看同步设置',exact=True).click();expect(p.get_by_role('heading',name='数据与同步')).to_be_visible();assert p.evaluate(f"JSON.parse(localStorage.getItem('{cloudkey}')).roomKey")==123;print('PASS ROOT-BR-05: corrupt legacy config routes review without modifying it');c.close()
  c,p,calls=page();select(p);p.get_by_role('button',name='添加搭子').click();expect(p.get_by_label('账号名',exact=True)).to_be_visible();assert not any('/auth/v1/' in x for x in calls);print('PASS ROOT-BR-06: local-only user opens sign-in without network');c.close()
  b.close()
finally:server.shutdown()
