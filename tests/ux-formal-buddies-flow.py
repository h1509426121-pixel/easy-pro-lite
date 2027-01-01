"""Real Chromium on the *feature-enabled* Lite build; synthetic Auth/RPC only.
All remote traffic is intercepted; never tests with real account credentials/data.
"""
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from os import environ
from urllib.parse import urlparse,parse_qs
from datetime import datetime,timezone
import uuid,json
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import complete_first_launch
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*_):pass
root=Path(__file__).resolve().parents[1];server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'dist')));Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
names=['甲','乙','甲']; ids=[str(uuid.uuid4()) for _ in names]; phones=[str(i)*11 for i in [1,2,3]]; emails=[f'user{i}@synthetic.invalid' for i in range(3)]; pair=set();requests={};records=[];submitted={};calls=[];first_lost=[True]
headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST,GET,OPTIONS','access-control-allow-headers':'apikey,authorization,content-type'}
now='2026-12-25T14:00:00.000Z';later='2026-12-26T14:00:00.000Z'
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox']); errors=[]
  def handler(route):
   q=route.request;u=q.url
   if u.startswith(url):return route.continue_()
   if q.method=='OPTIONS':return route.fulfill(status=204,headers=headers,body='')
   path=urlparse(u).path;body=q.post_data_json if q.method=='POST' else {};token=q.headers.get('authorization','').removeprefix('Bearer ');actor=token.removeprefix('access-') if token.startswith('access-') else None
   def out(value,status=200):return route.fulfill(status=status,json=value,headers=headers)
   def auth(uid):return {'access_token':'access-'+uid,'refresh_token':'refresh-'+uid,'expires_in':3600,'user':{'id':uid}}
   if path=='/functions/v1/easy-phone-auth':
    return out({'email':emails[phones.index(body['phone'])]}) if body.get('phone') in phones else out({'message':'not found'},404)
   if path=='/auth/v1/token':
    uid=ids[emails.index(body['email'])] if body.get('email') in emails else str(body.get('refresh_token','')).removeprefix('refresh-');return out(auth(uid)) if uid in ids else out({'message':'invalid_credentials'},400)
   if path=='/auth/v1/logout':return out({})
   if actor not in ids:return out({'message':'ACCOUNT_REQUIRED'},403)
   if path=='/auth/v1/user':return out({'id':actor,'is_anonymous':False})
   if not path.startswith('/rest/v1/rpc/easy_v2_'):return route.abort()
   rpc=path.rsplit('/',1)[-1].removeprefix('easy_v2_');calls.append((actor,rpc))
   if rpc=='me':return out({'user_id':actor,'name':names[ids.index(actor)],'role':'member','legacy_profile_id':'claim-'+actor,'must_change_password':False,'activation_expired':False})
   if rpc=='partners':return out([{'user_id':other,'name':names[ids.index(other)],'can_record_for':(other,actor) in pair,'can_record_for_me':(actor,other) in pair} for other in ids if other!=actor and ((other,actor) in pair or (actor,other) in pair)])
   if rpc=='partner_link_list':return out({'owner_id':actor,'requests':[]})
   if rpc=='mutual_list':return out({'owner_id':actor,'requests':[{'request_id':rid,'direction':'incoming' if actor==r['to'] else 'outgoing','other_id':r['from'] if actor==r['to'] else None,'other_name':names[ids.index(r['from'])] if actor==r['to'] else '', 'created_at':now,'expires_at':later} for rid,r in requests.items() if actor in (r['from'],r['to']) and r['status']=='pending']})
   if rpc=='mutual_request':
    target=ids[emails.index(body['p_email'])];rid=str(uuid.uuid4());requests[rid]={'from':actor,'to':target,'status':'pending'};return out({'owner_id':actor,'request_id':rid,'status':'pending','direction':'outgoing','expires_at':later,'reused':False})
   if rpc=='mutual_respond':
    rid=body['p_request'];r=requests[rid];assert r['to']==actor;r['status']='accepted' if body['p_accept'] else 'declined'
    if body['p_accept']:pair.update([(actor,r['from']),(r['from'],actor)])
    return out({'owner_id':actor,'request_id':rid,'status':r['status']})
   if rpc=='mutual_unlink':
    other=body['p_partner'];pair.discard((actor,other));pair.discard((other,actor));return out({'owner_id':actor,'partner_id':other,'revoked':2,'cancelled':0})
   if rpc=='lite_partner_submit':
    owner=body['p_owner'];k=(actor,owner,body['p_client_id'])
    if (owner,actor) not in pair:return out({'message':'PARTNER_NOT_AUTHORIZED'},403)
    if k in submitted:
     original=submitted[k];assert original['set']==body['p_set'];return out({'owner_id':owner,'entry_id':original['id'],'duplicate':True})
    eid='lite-partner:'+str(uuid.uuid4());payload=body['p_set'];assert set(payload)=={'day','movementId','movementName','equipmentId','mode','weight','reps','perSide','note'};submitted[k]={'id':eid,'set':payload};records.append({'owner':owner,'cursor':str(len(records)+1),'entry_id':eid,'created_by':actor,'received_at':now,'payload':dict(payload,id=eid,createdAt=now,updatedAt=now)})
    if first_lost[0]:first_lost[0]=False;return route.abort()
    return out({'owner_id':owner,'entry_id':eid,'duplicate':False})
   if rpc=='lite_partner_pull':
    after=body['p_after'];rs=[{k:v for k,v in r.items() if k!='owner'} for r in records if r['owner']==actor and int(r['cursor'])>int(after)][:body['p_limit']];return out({'owner_id':actor,'records':rs,'server_cursor':rs[-1]['cursor'] if rs else after})
   return out({'message':'RPC_UNAVAILABLE'},404)
  def open_login(i):
   ctx=browser.new_context(viewport={'width':375,'height':780});ctx.route('**/*',handler);p=ctx.new_page();p.set_default_timeout(20000);p.on('pageerror',lambda e:errors.append(str(e)));p.goto(url);complete_first_launch(p);p.get_by_role('button',name='设置',exact=True).click();p.get_by_role('button',name='训练搭子',exact=False).click();p.get_by_role('button',name='开启训练搭子').click();p.get_by_label('已有账号').fill(phones[i]);p.get_by_label('密码').fill('synthetic-password');p.get_by_role('button',name='登录并开启').click();expect(p.get_by_role('heading',name='确认自己的训练档案')).to_be_visible();p.get_by_role('button',name='开启个人训练档案').click();expect(p.get_by_role('button',name='切换训练人，当前：'+names[i])).to_be_visible();return ctx,p
  def selector(p,i):p.get_by_role('button',name='切换训练人，当前：'+names[i]).click();expect(p.get_by_role('heading',name='选择训练人')).to_be_visible()
  ca,a=open_login(0);selector(a,0);a.get_by_role('button',name='添加训练搭子').click();a.get_by_label('对方账号').fill(phones[1]);a.get_by_role('button',name='发送邀请').click();expect(a.get_by_text('等待对方确认')).to_be_visible();assert not pair
  cb,b=open_login(1);selector(b,1);expect(b.get_by_role('button',name='确认互相帮记')).to_be_visible();b.get_by_role('button',name='确认互相帮记').click();expect(b.get_by_role('button',name='帮记',exact=True)).to_be_visible();expect(a.get_by_role('button',name='帮记',exact=True)).to_be_visible(timeout=20000);assert len(pair)==2
  cc,c=open_login(2);selector(c,2);expect(c.get_by_role('button',name='帮记',exact=True)).to_have_count(0);expect(c.get_by_text('乙',exact=True)).to_have_count(0)
  print('PASS real UI synthetic login, exact formal scope, mutual consent and same-name stranger isolation')
  # Formal account can also enter through Settings; record is a real child of
  # the existing settings layer and closing it restores that subpage.
  b.get_by_role('dialog',name='选择训练人').get_by_role('button',name='关闭',exact=True).click()
  b.get_by_role('button',name='设置',exact=True).click()
  b.get_by_role('button',name='训练搭子 已开启',exact=True).click()
  expect(b.get_by_role('heading',name='训练搭子',exact=True)).to_be_visible()
  b.get_by_role('button',name='帮记',exact=True).click()
  expect(b.get_by_role('heading',name='帮 甲 记一组')).to_be_visible()
  b.get_by_role('dialog',name='训练搭子代记').get_by_role('button',name='关闭',exact=True).click()
  expect(b.get_by_role('heading',name='训练搭子',exact=True)).to_be_visible()
  b.get_by_role('button',name='返回',exact=True).click()
  expect(b.get_by_role('heading',name='设置',exact=True)).to_be_visible()
  b.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
  selector(b,1)
  print('PASS formal Settings status and record/back layer',flush=True)

  a.get_by_role('button',name='帮记',exact=True).click();expect(a.get_by_role('heading',name='帮 乙 记一组')).to_be_visible();a.get_by_role('button',name='选择动作').click();a.get_by_text('农夫行走',exact=True).first.click();a.get_by_role('spinbutton',name='距离',exact=True).fill('30');a.get_by_role('button',name='提交一组').click();expect(a.get_by_role('button',name='重试确认本组')).to_be_visible();assert len(records)==1
  a.reload();selector(a,0);a.get_by_role('button',name='帮记',exact=True).click();expect(a.get_by_role('button',name='重试确认本组')).to_be_visible();a.get_by_role('button',name='重试确认本组').click();expect(a.get_by_text('原记录已确认，未重复提交。',exact=True)).to_be_visible();assert len(records)==1
  def own_sets(p,uid):return p.evaluate("uid=>JSON.parse(localStorage.getItem('easy-pro-lite-account-v2:'+uid+':easy-pro-store-v1')).sets",uid)
  for _ in range(24):
   if len(own_sets(b,ids[1]))==1:break
   b.wait_for_timeout(1000)
  assert len(own_sets(b,ids[1]))==1 and len(own_sets(a,ids[0]))==0 and len(own_sets(c,ids[2]))==0
  b.get_by_role('button',name='关闭搭子').click();expect(b.get_by_role('button',name='帮记',exact=True)).to_have_count(0);assert not pair;assert len(own_sets(b,ids[1]))==1
  print('PASS native all-owner scoped record, lost ACK reload/dedupe, revoke, prior record retained')
  assert not errors,errors
  browser.close()
finally:server.shutdown()
