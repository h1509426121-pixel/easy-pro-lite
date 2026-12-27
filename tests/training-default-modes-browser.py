"""Actual local release UI: verify saved record modes/units; no live data or network."""
import os,json,threading
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
DIST=Path(os.environ.get('QA_DIST',ROOT/'dist')).resolve()
OUT=Path(os.environ.get('QA_MODES_OUT','/tmp/easy-training-modes'));OUT.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(DIST)));threading.Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
cases=[
 ('平板杠铃卧推','preset:bench-press','total','重量','kg 总重','次数',60,10,False),
 ('哑铃弯举','preset:dumbbell-curl','dumbbell','重量','kg 每只','次数',12.5,10,False),
 ('倒蹬','preset:leg-press','total','重量','kg 总重','次数',40,12,False),
 ('史密斯臀推','preset:smith-hip-thrust','plates','重量','kg 每侧','次数',15,8,False),
 ('辅助引体向上','preset:assisted-pull-up','assisted','助力','kg 助力','次数',25,6,False),
 ('单臂哑铃划船','preset:dumbbell-row','dumbbell','重量','kg 每只','每侧次数',15,9,True),
 ('俯卧撑','preset:push-up','body',None,None,'次数',None,12,False),
 ('平板支撑','preset:plank','body',None,None,'时长',None,45,False),
 ('农夫行走','preset:farmers-walk','dumbbell','重量','kg 每只','距离',18,30,False),
 ('俄罗斯转体','preset:russian-twist','body',None,None,'每侧次数',None,12,True),
 ('相扑硬拉','preset:sumo-deadlift','total','重量','kg 总重','次数',40,9,False),
 ('坐姿提踵','preset:seated-calf-raise','total','重量','kg 总重','次数',20,15,False)]
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--no-sandbox','--disable-dev-shm-usage'])
  c=b.new_context(viewport={'width':390,'height':790},color_scheme='light',is_mobile=True,has_touch=True,service_workers='block')
  p=c.new_page();p.set_default_timeout(6000);remote=[];errors=[]
  c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else(remote.append(r.request.url),r.abort()))
  p.on('pageerror',lambda e:errors.append(str(e)))
  p.goto(url);rows=lambda: p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
  for i,(name,mid,mode,wlabel,wunit,replabel,weight,reps,side) in enumerate(cases):
   p.get_by_role('button',name='添加动作',exact=True).click()
   dlg=p.get_by_role('dialog',name='选择动作');expect(dlg).to_be_visible()
   dlg.get_by_role('searchbox').fill(name);dlg.locator('.movement-picker-body .list-row').filter(has_text=name).first.click()
   sheet=p.get_by_role('dialog',name='记组');expect(sheet).to_be_visible()
   fields=sheet.get_by_role('spinbutton');expect(fields).to_have_count(2 if wlabel else 1)
   if wlabel:
    expect(sheet.locator('.metric-unit').filter(has_text=wunit)).to_be_visible()
    sheet.get_by_role('spinbutton',name=wlabel,exact=True).fill(str(weight))
   f=sheet.get_by_role('spinbutton',name=replabel,exact=True);expect(f).to_be_visible();f.fill(str(reps));f.press('Tab')
   if name in ('史密斯臀推','辅助引体向上','平板支撑','农夫行走','俄罗斯转体'):
    p.screenshot(path=str(OUT/(mid.split(':')[1]+'.png')),animations='disabled')
   sheet.locator('.set-save').click();p.wait_for_function("(n)=>JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===n",arg=i+1)
   row=rows()[-1];assert row['movementId']==mid and row['mode']==mode and row['reps']==reps and row['perSide']==side,(name,row)
   assert (row['weight']==weight) if weight is not None else row['weight'] in (None,0),(name,row)
   assert not row.get('equipmentId') and row['planSlotId'] is None,(name,row)
   print('PASS',name,mode,wunit or '自重',replabel,reps,flush=True)
  p.reload();expect(p.get_by_role('button',name='添加动作',exact=True)).to_be_visible();assert len(rows())==len(cases)
  assert not remote and not errors,(remote,errors)
  print('PASS all 12 rows survived reload without external network',flush=True)
  c.close();b.close()
finally:server.shutdown()
