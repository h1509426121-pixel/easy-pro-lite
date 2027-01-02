"""Two independently verified synthetic devices, actual account bridge and
isolated mocked HTTP. SQL contract is tested separately in PGlite."""
from importlib.machinery import SourceFileLoader
from pathlib import Path
from os import environ
from urllib.parse import urlparse
from copy import deepcopy
from playwright.sync_api import sync_playwright,expect
base=SourceFileLoader('account_fixture',str(Path(__file__).with_name('ux-account-sync-v4-browser.py'))).load_module()
original=base.fulfill
rows={};receipts={};calls=[];revision=0;lose_ack=True
def route_handler(route):
 global revision,lose_ack
 req=route.request;path=urlparse(req.url).path
 if path not in ['/rest/v1/rpc/easy_lite_nutrition_pull','/rest/v1/rpc/easy_lite_nutrition_push'] or req.method=='OPTIONS':
  return original(route)
 assert req.headers.get('authorization')=='Bearer test-access-'+base.A
 calls.append(path)
 body=req.post_data_json
 if path.endswith('_pull'):
  after=int(body['p_after']);result={'owner_id':base.A,'profile_id':base.A,'rows':[deepcopy(r) for r in rows.values() if int(r['revision'])>after],'next':str(revision),'more':False}
 else:
  op=body['p_operation'];day=op['date']
  if op['id'] not in receipts:
   receipts[op['id']]=deepcopy(op);old=rows.get(day,{'fields':{}})
   fields={**old['fields'],**op['patch']}
   if op['waterDelta']:fields['waterMl']=max(0,old['fields'].get('waterMl',0)+op['waterDelta'])
   revision+=1;rows[day]={'date':day,'fields':fields,'revision':str(revision),'updatedAt':op['updatedAt']}
   if op['waterDelta'] and lose_ack:
    lose_ack=False
    return route.fulfill(status=503,json={'message':'simulated lost ACK after commit'},headers=base.headers)
  else:assert receipts[op['id']]==op
  result={'owner_id':base.A,'profile_id':base.A,'operation_id':op['id'],'row':deepcopy(rows[day])}
 return route.fulfill(status=200,json=result,headers=base.headers)
base.fulfill=route_handler
def open_nutrition(p):
 p.get_by_role('button',name='数据',exact=True).click();p.get_by_role('button',name='今日营养',exact=True).click()
 s=p.get_by_role('dialog',name='今日营养');expect(s.get_by_role('combobox',name='早餐')).to_be_visible()
 return s
def enable(s):
 s.get_by_text('备注与备份',exact=True).click();s.get_by_role('button',name='私人营养同步',exact=True).click()
 expect(s.get_by_role('button',name='私人营养同步',exact=True)).to_have_attribute('aria-pressed','true')
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox'])
  ca,a=base.context_page(b);cb=None
  try:
   a.clock.set_fixed_time('2027-01-02T18:00:00Z');a.goto(base.URL)
   base.enter_credentials(a,base.NAME,base.PASSWORD);a.get_by_role('button',name='开始使用',exact=True).click()
   a.get_by_role('button',name='自由训练',exact=True).click();base.check_account_ui(a)
   sa=open_nutrition(a);sa.get_by_role('combobox',name='早餐').select_option('standard');sa.get_by_role('button',name='+500',exact=True).click();expect(sa.locator('.nutrition-water strong')).to_have_text('500')
   assert not calls,'nutrition leaked before consent'
   enable(sa)
   base.wait_until(a,lambda:bool(rows) and list(rows.values())[0]['fields'].get('waterMl')==500,'initial upload')
   # A lost ACK must not add another 500; subsequent retry uses same exact id.
   a.wait_for_timeout(17000)
   assert list(rows.values())[0]['fields']['waterMl']==500
   cb,other=base.context_page(b,430,'dark');other.clock.set_fixed_time('2027-01-02T18:00:00Z');other.goto(base.URL);base.login(other);base.check_account_ui(other)
   sb=open_nutrition(other);expect(sb.get_by_role('combobox',name='早餐')).to_have_value('')
   enable(sb);expect(sb.get_by_role('combobox',name='早餐')).to_have_value('standard',timeout=30000);expect(sb.locator('.nutrition-water strong')).to_have_text('500')
   ca.set_offline(True);cb.set_offline(True)
   sa.get_by_role('button',name='肌酸',exact=True).click();expect(sa.get_by_role('button',name='肌酸',exact=True)).to_have_attribute('aria-pressed','true')
   sb.get_by_role('combobox',name='晚餐').select_option('chicken');sb.get_by_role('button',name='+500',exact=True).click();expect(sb.locator('.nutrition-water strong')).to_have_text('1000')
   ca.set_offline(False);cb.set_offline(False)
   base.wait_until(a,lambda:list(rows.values())[0]['fields'].get('meals.dinner')=='chicken' and list(rows.values())[0]['fields'].get('supplements.creatine') is True and list(rows.values())[0]['fields'].get('waterMl')==1000,'offline merge')
   expect(sa.get_by_role('combobox',name='晚餐')).to_have_value('chicken',timeout=30000)
   expect(sb.get_by_role('button',name='肌酸',exact=True)).to_have_attribute('aria-pressed','true',timeout=30000)
   assert not base.page_errors,base.page_errors
   assert not base.unknown,base.unknown
   assert set(base.row_map())=={('profile',base.A),('scheme','scheme:default:'+base.A)}
   print('PASS real verified account bridge, no traffic before consent, lost ACK, fresh device pull, offline disjoint fields + water, training cloud unmodified')
  finally:
   ca.close()
   if cb:cb.close()
   b.close()
finally:base.server.shutdown();base.server.server_close()
