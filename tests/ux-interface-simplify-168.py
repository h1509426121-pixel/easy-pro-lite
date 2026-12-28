"""Official-mode interface reduction: locally saved synthetic data only."""
import json,os,threading
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]; DIST=Path(os.environ.get('SIMPLIFY_DIST',ROOT/'dist')).resolve()
class H(SimpleHTTPRequestHandler):
 def log_message(self,*_):pass
s=ThreadingHTTPServer(('127.0.0.1',0),partial(H,directory=str(DIST)));threading.Thread(target=s.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{s.server_port}/'
errors=[]
def check(name,condition):
 print(('PASS' if condition else 'FAIL')+' '+name,flush=True)
 if not condition:errors.append(name)
def btn(p,name):return p.get_by_role('button',name=name,exact=True)
def doc(p):return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
def pick(p,n):
 btn(p,'添加动作').or_(btn(p,'选择自由加练动作')).click()
 p.get_by_role('searchbox').fill(n);p.get_by_role('button',name=n,exact=False).first.click();expect(p.locator('.record-set-sheet')).to_be_visible()
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--no-sandbox','--disable-dev-shm-usage'])
  for width,theme in [(320,'light'),(390,'dark')]:
   c=b.new_context(viewport={'width':width,'height':844},has_touch=True,is_mobile=True,color_scheme=theme,service_workers='block',timezone_id='Asia/Shanghai')
   outside=[];c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else (outside.append(r.request.url),r.abort()))
   p=c.new_page();p.clock.set_fixed_time('2026-12-28T09:00:00+08:00');p.goto(url);expect(btn(p,'设置')).to_be_visible()
   label=f'{width} {theme}'
   pick(p,'哑铃弯举'); reps=p.get_by_role('spinbutton',name='次数');save=p.locator('.set-save')
   check(label+' first reps blank',reps.input_value()=='');check(label+' blank save disabled',not save.is_enabled())
   reps.fill('8');expect(save).to_be_disabled();check(label+' cannot save pending',doc(p)['sets']==[]);p.get_by_role('spinbutton',name='重量').fill('0');save.click();expect(save).to_have_count(0)
   btn(p,'哑铃弯举，记一组').click();p.get_by_role('spinbutton',name='重量').fill('10');p.get_by_role('spinbutton',name='次数').fill('8');save.click();expect(save).to_have_count(0)
   rows=doc(p)['sets'];check(label+' saved two actual groups',len(rows)==2 and rows[0]['weight']==0 and rows[0]['reps']==8 and rows[1]['weight']==10)
   check(label+' no end button',btn(p,'结束训练').count()==0)
   # Synthetic unresolved legacy attribution, including a currently active session.
   # Captured slots no longer exist, so no auto-assignment is allowed.
   p.evaluate("""row=>{const k='easy-pro-device-v1',d=JSON.parse(localStorage.getItem(k)),state=d.friendTrialSessions[row.profileId];state.review=[{id:row.id,day:row.day,slots:['old-slot-a','old-slot-b']}];localStorage.setItem(k,JSON.stringify(d))}""",rows[1])
   p.reload();expect(btn(p,'设置')).to_be_visible()
   expect(p.get_by_role('group',name='确认训练动作')).not_to_be_visible();btn(p,'哑铃弯举，查看已记录组').click();expect(p.get_by_role('group',name='确认训练动作')).to_be_visible()
   check(label+' no automatic plan attribution',doc(p)['sets']==rows)
   btn(p,'不计入计划').click();expect(p.get_by_role('group',name='确认训练动作')).to_have_count(0);check(label+' dismissal preserves row bytes',doc(p)['sets']==rows)
   p.clock.set_fixed_time('2026-12-28T14:00:00+08:00');p.reload();expect(btn(p,'设置')).to_be_visible()
   check(label+' no stale reminder',p.get_by_text('上次训练还没结束',exact=True).count()==0)
   check(label+' no stale one-tap repeat',btn(p,'哑铃弯举，再记一组与刚才相同').count()==0)
   check(label+' prior records unchanged',doc(p)['sets']==rows)
   p.get_by_role('tab',name='周计划').click();expect(p.locator('.week-day-content')).to_be_visible()
   check(label+' unset plan distinct',p.locator('.week-day-content h3').inner_text()=='未安排')
   check(label+' obvious add action',p.locator('.week-day-content').get_by_role('button',name='添加动作',exact=True).count()==1)
   p.get_by_role('tab',name='今日训练').click();btn(p,'添加动作').click();expect(p.get_by_role('searchbox')).to_be_visible()
   check(label+' no repeat recent badges',p.get_by_text('近期使用',exact=True).count()==0)
   check(label+' recent still first',p.locator('.movement-picker-body .list-title').first.inner_text()=='哑铃弯举');btn(p,'关闭').click()
   btn(p,'设置').click();check(label+' new user four settings',p.locator('[data-settings-view=main] .list-row .list-title').all_text_contents()==['账号与备份','训练搭子','外观','帮助与反馈']);btn(p,'帮助与反馈').click();sw=p.get_by_role('switch',name='每周发送使用及报错统计');expect(sw).to_have_attribute('aria-checked','true');check(label+' 09 remains default on',True);btn(p,'关闭').click()
   btn(p,'地图').click();expect(btn(p,'添加器械')).to_be_visible();btn(p,'添加器械').click()
   p.get_by_role('searchbox').fill('腿举');p.get_by_role('button',name='添加 腿举机 倒蹬',exact=True).click();btn(p,'添加').click();btn(p,'调整位置').click()
   check(label+' no redundant hide map',btn(p,'收起地图').count()==0)
   check(label+' no misleading plus',not any('＋' in t for t in p.locator('.personal-gym-cell.is-empty').all_text_contents()))
   btn(p,'腿举机').click();btn(p,'位置 9').click();btn(p,'完成').click()
   check(label+' map movement preserves records',doc(p)['sets']==rows)
   btn(p,'数据').click();expect(p.locator('.data-summary-grid')).to_be_visible()
   check(label+' counts real completed groups only',all('2 组' in t and '待补' not in t for t in p.locator('.data-summary-meta').all_text_contents()))
   check(label+' no empty body history',btn(p,'全部身体数据').count()==0)
   btn(p,'记录').click();expect(p.get_by_role('dialog')).to_be_visible()
   # New body record restores history entry; do not hide existing data.
   p.get_by_role('spinbutton',name='体重（kg）').fill('72.5');btn(p,'保存').click();expect(p.get_by_role('dialog')).to_have_count(0)
   check(label+' body history reappears',btn(p,'全部身体数据').count()==1)
   check(label+' no horizontal overflow',p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'));check(label+' no external requests',not outside);c.close()
  b.close()
finally:s.shutdown();s.server_close()
if errors:raise SystemExit('Failed: '+', '.join(errors))
