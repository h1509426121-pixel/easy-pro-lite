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
names=['甲','乙','甲']; ids=[str(uuid.uuid4()) for _ in names]; phones=[str(i)*11 for i in [1,2,3]]; emails=[f'user{i}@synthetic.invalid' for i in range(3)]; pair=set();requests={};records=[];submitted={};calls=[];first_lost=[True];deny_next=[False]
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
   if path=='/rest/v1/rpc/easy_v3_lite_backup_get':return out({'owner_id':actor,'revision':'0','document':None})
   if path=='/rest/v1/rpc/easy_v3_lite_backup_put':raise AssertionError('private backup must remain off unless explicitly enabled')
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
    if deny_next[0]:
     deny_next[0]=False;pair.discard((owner,actor));pair.discard((actor,owner))
     return out({'message':'PARTNER_NOT_AUTHORIZED'},403)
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
   ctx=browser.new_context(viewport={'width':375,'height':780},service_workers='block')
   ctx.route('**/*',handler)
   p=ctx.new_page();p.set_default_timeout(20000);p.on('pageerror',lambda e:errors.append(str(e)));p.goto(url)
   # Older non-release builds still have the nickname setup; the unified
   # local entry reaches the same home directly.
   if p.get_by_role('heading',name='怎么称呼你？').is_visible():complete_first_launch(p)
   expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
   p.get_by_role('button',name='设置',exact=True).click()
   p.get_by_role('button',name='训练搭子',exact=False).click()
   p.get_by_role('button',name='添加搭子',exact=True).click()
   expect(p.get_by_role('heading',name='登录账号',exact=True)).to_be_visible()
   p.get_by_label('账号名',exact=True).fill(phones[i]);p.get_by_label('密码',exact=True).fill('synthetic-password')
   p.get_by_role('button',name='登录',exact=True).click()
   expect(p.get_by_role('heading',name='确认自己的训练档案')).to_be_visible()
   p.get_by_role('button',name='开启个人训练档案',exact=True).or_(p.get_by_role('button',name='使用空白个人档案（原记录保留）',exact=True)).click()
   expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
   # The unified login resumes the initiating settings leaf on success.
   if p.get_by_role('dialog',name='设置').is_visible():p.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
   expect(p.get_by_role('button',name='切换训练人，当前：'+names[i])).to_have_count(0)
   return ctx,p
  def selector(p,i):p.get_by_role('button',name='切换训练人，当前：'+names[i]).click();expect(p.get_by_role('heading',name='选择训练人')).to_be_visible()
  def settings_buddy(p):
   p.get_by_role('button',name='设置',exact=True).click()
   p.get_by_role('dialog',name='设置').get_by_role('button',name='训练搭子',exact=False).click()
   expect(p.get_by_role('heading',name='训练搭子',exact=True)).to_be_visible()
  def close_settings(p):
   p.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
   expect(p.get_by_role('dialog',name='设置')).to_have_count(0)
  ca,a=open_login(0);settings_buddy(a);a.get_by_role('button',name='添加训练搭子').click();a.get_by_label('对方账号').fill(phones[1]);a.get_by_role('button',name='发送邀请').click();expect(a.get_by_text('等待对方确认')).to_be_visible();assert not pair
  cb,b=open_login(1);settings_buddy(b);expect(b.get_by_role('button',name='确认互相帮记')).to_be_visible();b.get_by_role('button',name='确认互相帮记').click();expect(b.get_by_role('button',name='帮记',exact=True)).to_be_visible();expect(a.get_by_role('button',name='帮记',exact=True)).to_be_visible(timeout=20000);assert len(pair)==2
  close_settings(a);close_settings(b);selector(a,0);selector(b,1)
  cc,c=open_login(2);settings_buddy(c);expect(c.get_by_role('button',name='帮记',exact=True)).to_have_count(0);expect(c.get_by_text('乙',exact=True)).to_have_count(0);close_settings(c)
  expect(c.get_by_role('button',name='切换训练人，当前：'+names[2])).to_have_count(0)
  print('PASS real UI synthetic login, exact formal scope, mutual consent and same-name stranger isolation')
  # New real UI integration scenarios. All requests are handled by the synthetic service above.
  def own_sets(p,uid):return p.evaluate("uid=>JSON.parse(localStorage.getItem('easy-pro-lite-account-v2:'+uid+':easy-pro-store-v1')).sets",uid)
  def open_own(p,move='哑铃弯举'):
   p.get_by_role('tab',name='今日训练').click()
   p.get_by_role('button',name='开始训练',exact=True).or_(p.get_by_role('button',name='选择自由加练动作',exact=True)).click()
   p.get_by_role('searchbox',name='搜索动作，或输入新动作名称').fill(move)
   p.get_by_role('dialog',name='选择自由加练动作').get_by_role('button',name=move,exact=False).first.click()
   dlg=p.get_by_role('dialog',name='记组')
   expect(dlg).to_be_visible()
   return dlg
  def close_dlg(p,name):
   p.get_by_role('dialog',name=name).get_by_role('button',name='关闭',exact=True).click()
   expect(p.get_by_role('dialog',name=name)).to_have_count(0)
  def set_values(dlg,w,r):
   x=dlg.get_by_role('spinbutton')
   expect(x).to_have_count(2)
   x.nth(0).fill(str(w));x.nth(1).fill(str(r))
  def verify_values(dlg,w,r):
   x=dlg.get_by_role('spinbutton');expect(x).to_have_count(2);expect(x.nth(0)).to_have_value(str(w));expect(x.nth(1)).to_have_value(str(r))
  def quick(dlg):return dlg.get_by_role('button',name='保存并帮乙记',exact=True)
  def quick_pending(dlg):return dlg.get_by_role('button',name='先保存并帮乙记',exact=True)
  def any_quick(dlg):
   # Both legal labels must be absent if there is no uniquely authorized peer.
   return dlg.get_by_role('button',name='保存并帮乙记',exact=True).or_(quick_pending(dlg))
  def own_next(dlg):return dlg.get_by_role('button',name='记我的下一组',exact=True)
  def buddy_dlg(p):return p.get_by_role('dialog',name='训练搭子代记')
  def check_layout(p,dlg,buttons,tag):
   folder=environ.get('ALTERNATING_SCREENSHOTS')
   for width,height in [(320,760),(375,812),(430,932)]:
    for theme in ['light','dark']:
     p.set_viewport_size({'width':width,'height':height});p.emulate_media(color_scheme=theme);p.wait_for_timeout(220)
     expect(dlg).to_be_visible()
     assert dlg.evaluate('el=>el.scrollWidth<=el.clientWidth+1'),(tag,width,theme)
     for btn in buttons:
      expect(btn).to_be_visible();box=btn.bounding_box();assert box['x']>=0 and box['x']+box['width']<=width+1 and box['height']>=44,(tag,width,theme,box)
     if folder:
      Path(folder).mkdir(exist_ok=True,parents=True);p.screenshot(path=str(Path(folder)/(f'{tag}-{width}-{theme}.png')))
  # 1. Isolated same-name stranger has no shortcut. Local form still usable.
  cs=open_own(c)
  expect(any_quick(cs)).to_have_count(0);close_dlg(c,'记组')
  print('PASS 1: no quick buddy for ungranted same-name stranger',flush=True)
  # 2. Normal own save with an authorized buddy remains normal, does not open partner modal.
  close_dlg(a,'选择训练人');os=open_own(a)
  expect(os.get_by_role('spinbutton').nth(0)).to_have_value('')
  expect(os.get_by_role('button',name='先存次数，重量后补',exact=True)).to_be_visible()
  expect(quick_pending(os)).to_be_visible();expect(quick(os)).to_have_count(0)
  # Entering a valid weight must update both labels before any commit occurs.
  set_values(os,20,5)
  expect(quick(os)).to_be_visible();expect(quick_pending(os)).to_have_count(0)
  os.get_by_role('button',name='保存第1组',exact=True).click()
  expect(os).to_have_count(0);expect(buddy_dlg(a)).to_have_count(0);assert len(own_sets(a,ids[0]))==1 and not records
  print('PASS 2: ordinary own save unchanged and no partner submission',flush=True)
  # 3. Named explicit shortcut commits own group & opens same-action partner, no auto submit.
  os=open_own(a);set_values(os,21,6);check_layout(a,os,[quick(os),os.get_by_role('button',name='保存第2组',exact=True)],'own')
  quick(os).click();bd=buddy_dlg(a);expect(bd.get_by_role('heading',name='帮 乙 记一组')).to_be_visible()
  expect(bd.get_by_role('button',name='选择动作')).to_contain_text('哑铃弯举')
  assert len(own_sets(a,ids[0]))==2 and not records
  assert all(row.get('equipmentId')=='' and row.get('loadContext')=='standard-free-weight' for row in own_sets(a,ids[0]))
  print('PASS 3: explicit own→buddy same-action transition only after own commit',flush=True)
  # 4. Never copy own metrics, notes, or data.
  verify_values(bd,'','');expect(own_next(bd)).to_have_count(0)
  print('PASS 4: buddy starts with own metrics absent and no early next-own',flush=True)
  # 5. Lost ACK preserves durable payload; cannot alternate before confirmed.
  set_values(bd,11,12);bd.get_by_text('更多选项',exact=True).click();bd.get_by_placeholder('可不填').fill('peer-only-note');bd.get_by_role('button',name='提交一组').click()
  expect(bd.get_by_role('button',name='重试确认本组')).to_be_visible()
  expect(own_next(bd)).to_have_count(0);assert len(records)==1
  bd.get_by_role('button',name='重试确认本组').click()
  expect(bd.get_by_text('本组此前已收到',exact=False)).to_be_visible()
  assert len(records)==1 and records[0]['owner']==ids[1] and records[0]['created_by']==ids[0]
  assert records[0]['payload']['equipmentId']=='' and 'loadContext' not in records[0]['payload'] and 'planSlotId' not in records[0]['payload']
  print('PASS 5: lost ACK retries exact payload and no next-own until acknowledgement',flush=True)
  # 6. Return to original local action with ordinary own history prefill.
  expect(own_next(bd)).to_be_visible();check_layout(a,bd,[own_next(bd),bd.get_by_role('button',name='再记一组')],'buddy')
  own_next(bd).click();os=a.get_by_role('dialog',name='记组')
  expect(os).to_be_visible();verify_values(os,21,6)
  assert len(own_sets(a,ids[0]))==2 and len(records)==1
  print('PASS 6: buddy→own same-action transition with own values, not peer values',flush=True)
  # 7. Repeat with same peer/action/station, prefill only their verified values, reset note.
  set_values(os,22,7);quick(os).click();bd=buddy_dlg(a);expect(bd).to_be_visible()
  verify_values(bd,11,12);expect(bd.get_by_text('本组已提交。',exact=False)).to_have_count(0)
  bd.get_by_text('更多选项',exact=True).click();expect(bd.get_by_placeholder('可不填')).to_have_value('')
  expect(bd.get_by_role('button',name='提交一组')).to_be_visible();expect(own_next(bd)).to_have_count(0)
  bd.get_by_role('button',name='提交一组').click();expect(bd.get_by_text('本组已提交。',exact=False)).to_be_visible();assert len(records)==2
  print('PASS 7: scoped acknowledgement reuse across alternating forms, cleared notes and stale feedback',flush=True)
  # 8. Back on a quick flow closes current modal (never switches profiles).
  a.keyboard.press('Escape');expect(bd).to_have_count(0)
  expect(a.get_by_role('button',name='切换训练人，当前：甲')).to_be_visible()
  assert len(own_sets(a,ids[0]))==3
  print('PASS 8: Escape closes buddy flow and keeps local profile unchanged',flush=True)
  # 9. Different action gets blank values, not previous buddy or my local values.
  os=open_own(a,'平板杠铃卧推');set_values(os,33,9);quick(os).click();bd=buddy_dlg(a);expect(bd.get_by_role('button',name='选择动作')).to_contain_text('平板杠铃卧推')
  verify_values(bd,'','');close_dlg(a,'训练搭子代记')
  print('PASS 9: different action gets no stale metric reuse',flush=True)
  # 10. Multiple allowed peers suppress named quick shortcut, no guessing.
  pair.update([(ids[2],ids[0]),(ids[0],ids[2])]);selector(a,0)
  expect(a.get_by_role('button',name='帮记',exact=True)).to_have_count(2,timeout=20000)
  close_dlg(a,'选择训练人');os=open_own(a)
  expect(any_quick(os)).to_have_count(0);close_dlg(a,'记组')
  print('PASS 10: multiple eligible peers never auto-select one',flush=True)
  # 11. Receiver stores only peer submission, helper owns only the locally saved groups.
  for _ in range(24):
   if len(own_sets(b,ids[1]))==2:break
   b.wait_for_timeout(1000)
  assert len(own_sets(b,ids[1]))==2 and len(own_sets(a,ids[0]))==4 and len(own_sets(c,ids[2]))==0
  print('PASS 11: correct account partition after alternating groups',flush=True)
  # 12. Terminal 403 stays stopped; explicit regrant and new open restores
  # the durable pending payload, never silently resubmits.
  selector(a,0)
  def peer_row(page,name):return page.get_by_role('listitem').filter(has=page.get_by_text(name,exact=True)).filter(has=page.get_by_role('button',name='帮记',exact=True))
  peer_row(a,'乙').get_by_role('button',name='帮记',exact=True).click()
  bd=buddy_dlg(a);expect(bd).to_be_visible()
  verify_values(bd,11,12);set_values(bd,13,8)
  deny_next[0]=True
  bd.get_by_role('button',name='提交一组').click()
  expect(bd.get_by_role('button',name='授权已失效',exact=True)).to_be_disabled()
  assert len(records)==2
  close_dlg(a,'训练搭子代记')
  expect(peer_row(a,'乙')).to_have_count(0,timeout=20000)
  expect(b.get_by_role('button',name='帮记',exact=True)).to_have_count(0,timeout=20000)
  if b.get_by_role('dialog',name='选择训练人').count():close_dlg(b,'选择训练人')
  expect(b.get_by_role('button',name='切换训练人，当前：乙')).to_have_count(0)
  settings_buddy(b)
  a.get_by_role('button',name='添加训练搭子').click()
  a.get_by_label('对方账号').fill(phones[1]);a.get_by_role('button',name='发送邀请').click()
  expect(b.get_by_role('button',name='确认互相帮记')).to_be_visible(timeout=20000)
  b.get_by_role('button',name='确认互相帮记').click()
  expect(peer_row(a,'乙')).to_have_count(1,timeout=20000)
  peer_row(a,'乙').get_by_role('button',name='帮记',exact=True).click()
  bd=buddy_dlg(a);expect(bd.get_by_role('button',name='重试确认本组')).to_be_visible()
  verify_values(bd,13,8);assert len(records)==2
  bd.get_by_role('button',name='重试确认本组').click()
  expect(bd.get_by_text('本组已提交。',exact=False)).to_be_visible();assert len(records)==3
  assert (ids[2],ids[0]) in pair and (ids[0],ids[2]) in pair
  print('PASS 12: actual terminal 403, mutual regrant, explicit reopen and exact manual retry; unrelated pair intact',flush=True)
  # Both genuinely authorized peers can have identical names; selection remains
  # ID-based and the quick shortcut stays absent until only one is authorized.
  close_dlg(a,'训练搭子代记')
  names[2]='乙'
  suffix=lambda uid:uid[-6:] if ids[1][-6:]!=ids[2][-6:] else uid[-6:]+'-'+str(sorted(ids[1:]).index(uid)+1)
  labels=['乙（编号 '+suffix(uid)+'）' for uid in ids[1:]]
  for label in labels:expect(peer_row(a,label)).to_have_count(1,timeout=20000)
  peer_row(a,labels[1]).get_by_role('button',name='帮记',exact=True).click()
  bd=buddy_dlg(a);expect(bd.get_by_role('heading',name='帮 '+labels[1]+' 记一组',exact=True)).to_be_visible()
  expect(bd.get_by_role('spinbutton')).to_have_count(0) # no prior action from the other peer
  bd.get_by_role('button',name='选择动作').click()
  a.get_by_role('dialog',name='选择动作').get_by_role('button',name='哑铃弯举',exact=True).click()
  verify_values(bd,'','');assert len(records)==3
  print('PASS 13: duplicate authorized peer names have distinct ID-backed labels and no draft leakage',flush=True)
  # 14. A deliberately incomplete own group may start an explicit partner
  # flow, but remains one local pending record and does not submit for the peer.
  close_dlg(a,'训练搭子代记')
  pair.discard((ids[2],ids[0]));pair.discard((ids[0],ids[2]))
  expect(peer_row(a,'乙')).to_have_count(1,timeout=20000)
  close_dlg(a,'选择训练人');os=open_own(a,'平板杠铃卧推')
  set_values(os,33,9);expect(quick(os)).to_be_visible()
  os.get_by_role('spinbutton').nth(0).fill('')
  expect(os.get_by_role('button',name='先存次数，重量后补',exact=True)).to_be_visible()
  expect(quick_pending(os)).to_be_visible();expect(quick(os)).to_have_count(0)
  before=own_sets(a,ids[0]);before_peers=len(records)
  quick_pending(os).click();bd=buddy_dlg(a)
  expect(bd.get_by_role('heading',name='帮 乙 记一组')).to_be_visible()
  expect(bd.get_by_role('button',name='选择动作')).to_contain_text('平板杠铃卧推')
  verify_values(bd,'','');expect(own_next(bd)).to_have_count(0)
  after=own_sets(a,ids[0]);assert len(after)==len(before)+1 and len(records)==before_peers
  assert after[:-1]==before and after[-1]['profileId']==before[0]['profileId'] and after[-1]['weight'] is None and after[-1]['reps']==9
  print('PASS 14: pending label/explicit transition persists exactly one incomplete own row, no unintended partner submission or values',flush=True)
  assert not errors,errors
  browser.close()
finally:server.shutdown()
