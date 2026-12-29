import sys,threading,json,os
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright,expect

from ux_first_launch import seed_legacy,legacy_document
from browser_rpc_fixture import RPC_ENDPOINT
class H(SimpleHTTPRequestHandler):
 def log_message(self,*_):pass
s=ThreadingHTTPServer(('127.0.0.1',0),partial(H,directory=str(Path(__file__).resolve().parents[1]/'dist')));threading.Thread(target=s.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{s.server_port}/'
out=Path(os.environ['SCREENSHOT_DIR']) if os.getenv('SCREENSHOT_DIR') else None
if out:out.mkdir(parents=True,exist_ok=True)
def btn(p,n):return p.get_by_role('button',name=n,exact=True)
def snap(p,name):
 p.wait_for_timeout(350);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
 if out:p.screenshot(path=str(out/(name+'.png')),animations='disabled')
 print('captured',name,flush=True)
def fixture():
 d=legacy_document('何');d['profiles'][0]['gymMode']='generic';d['profiles'].append({'id':'synthetic-second','name':'玉','gymMode':'generic'})
 day=d['plans'][0]['days']['1'];day.update(title='胸背训练',manualTitle='胸背训练',moves=[{'id':'preset:'+k,'name':n,'target':t} for k,n,t in [('bench-press','平板杠铃卧推','4 组 × 6–10 次'),('lat-pulldown','高位下拉','3 组 × 8–12 次'),('seated-cable-row','坐姿绳索划船','3 组 × 10–12 次'),('pec-deck','器械夹胸','3 组 × 10–15 次'),('cable-lateral-raise','绳索侧平举','3 组 × 12–20 次'),('dumbbell-hammer-curl','哑铃锤式弯举','3 组 × 10–12 次')]])
 return d
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
 def page():
  c=b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',service_workers='block')
  c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
  p=c.new_page();p.clock.install(time='2026-12-28T09:00:00+08:00');return c,p
 c,p=page();seed_legacy(p,fixture());p.goto(url)
 btn(p,'平板杠铃卧推，记一组').click();form=p.locator('.record-set-sheet')
 form.get_by_role('spinbutton',name='重量').fill('20');form.get_by_role('spinbutton',name='次数').fill('12');form.locator('.set-save').click();expect(form).not_to_be_visible()
 p.clock.fast_forward(12500)
 expect(btn(p,'撤销')).to_have_count(0);expect(btn(p,'平板杠铃卧推，再记一组与刚才相同')).to_have_count(0)
 expect(p.get_by_role('button',name='定位未完成动作',exact=False)).to_have_count(1)
 expect(btn(p,'平板杠铃卧推，查看已记录组')).to_have_count(1)
 # Both visible portions must activate the same single accessible control.
 p.evaluate("() => {window.progressJumps=0;const original=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(...args){if(this.matches('.move'))window.progressJumps++;return original.apply(this,args)}}")
 for selector in ('.day-count','.day-progress'):
  p.locator(selector).first.scroll_into_view_if_needed()
  rect=p.locator(selector).first.bounding_box()
  assert rect
  p.mouse.click(rect['x']+rect['width']/2,rect['y']+rect['height']/2)
  p.clock.fast_forward(400)
  p.evaluate("document.querySelector('.panel[data-screen=today]')?.scrollTo(0,0)")
 assert p.evaluate('window.progressJumps')==2

 snap(p,'01-今日训练-合并三个重复入口')
 btn(p,'平板杠铃卧推，查看已记录组').click();expect(p.locator('.set-rows')).to_be_visible();snap(p,'02-点击动作查看记录')
 btn(p,'平板杠铃卧推，记一组').click();expect(form.get_by_role('spinbutton',name='重量')).to_have_value('20');expect(form.get_by_role('spinbutton',name='次数')).to_have_value('12');snap(p,'03-加号延续记录');btn(p,'关闭').click()
 c.close()
 # new guest feedback and about
 c,p=page();p.goto(url);btn(p,'设置').click();simple=p.locator('[data-settings-view=main]').get_attribute('data-simple-sharing')=='true';p.get_by_text('反馈建议' if simple else '帮助与反馈',exact=True).click()
 snap(p,'04-帮助与反馈-默认')
 p.locator('.experience-notice-button').click();snap(p,'05-帮助与反馈-展开说明')
 if simple:btn(p,'返回').click()
 p.get_by_text('关于 Easy Pro',exact=True).click();expect(p.get_by_text('数据使用',exact=True)).to_have_count(0);snap(p,'06-关于EasyPro')
 c.close()
 # legacy sync, synthetic RPC success + failure; original room is untouched
 c,p=page();seed_legacy(p,fixture())
 cl={'endpoint':RPC_ENDPOINT,'anonKey':'fixture','roomKey':'synthetic-room','cursor':7,'lastPushAt':'2026-01-01T00:00:00.000Z','stamps':{}}
 p.add_init_script("""(() => {
  if(!localStorage.getItem('easy-pro-cloud-v1'))localStorage.setItem('easy-pro-cloud-v1',JSON.stringify(CLOUD));
  window.fixtureMode='ok';const orig=window.fetch.bind(window);
  window.fetch=async(url,opts)=>{if(!String(url).startsWith(ENDPOINT+'/rest/v1/rpc/easy_lite_'))return orig(url,opts);
   if(window.fixtureMode==='fail')throw new TypeError('Failed to fetch');
   const body=JSON.parse(opts.body);return {ok:true,json:async()=>String(url).endsWith('_pull')?[]:{applied:(body.p_items||[]).length,kept:0}};};
 })()""".replace('CLOUD',json.dumps(cl)).replace('ENDPOINT',json.dumps(RPC_ENDPOINT)))
 p.goto(url);btn(p,'设置').click()
 if simple:
  expect(p.get_by_role('button',name='数据与同步',exact=False)).to_have_count(0)
  p.get_by_role('button',name='账号与备份',exact=False).click()
  expect(p.locator('.sync-settings-state')).to_have_text('已同步',timeout=6000)
  expect(btn(p,'立即同步')).to_have_count(0);snap(p,'07-账号与备份-自动同步正常')
  p.evaluate("window.fixtureMode='fail'");p.clock.run_for(12000)
  expect(p.locator('.sync-settings-state')).to_have_text('同步失败',timeout=6000)
  expect(p.get_by_role('button',name='导出备份文件',exact=True)).to_be_visible();snap(p,'08-账号与备份-异常保留导出')
 else:
  p.get_by_role('button',name='数据与同步',exact=False).click()
  expect(p.locator('.sync-settings-state')).to_have_text('已同步',timeout=6000);expect(btn(p,'导出备份')).to_have_count(0);snap(p,'07-数据与同步-正常')
  p.evaluate("window.fixtureMode='fail'");btn(p,'立即同步').click();expect(p.locator('.sync-settings-state')).to_have_text('同步失败',timeout=6000)
  expect(p.get_by_role('button',name='导出备份',exact=False)).to_be_visible();snap(p,'08-数据与同步-异常保留导出')
  btn(p,'返回').click();p.get_by_role('button',name='账号与备份',exact=False).click()
 snap(p,'09-账号与备份')
 expect(p.get_by_role('button',name='导出备份文件',exact=True)).to_be_visible()
 expect(p.get_by_role('button',name='从文件恢复',exact=True)).to_be_visible()
 assert p.evaluate("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).roomKey")=='synthetic-room'
 c.close();b.close()
s.shutdown();s.server_close()
