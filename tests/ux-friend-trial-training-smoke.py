"""Regression for training after the test-only UI patch. All external traffic blocked."""
from record_continue import continue_group
import os,threading,json
from datetime import datetime,timedelta,timezone
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[1]
class H(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
s=ThreadingHTTPServer(('127.0.0.1',0),partial(H,directory=str(Path(os.environ.get('TRIAL_DIST',root/'dist')).resolve())));threading.Thread(target=s.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{s.server_port}/'
def rows(p):return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
def btn(p,n):return p.get_by_role('button',name=n,exact=True)
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/easypro-test-runtime/chrome-headless-shell-linux64/chrome-headless-shell'),args=['--no-sandbox','--disable-dev-shm-usage']); c=b.new_context(viewport={'width':375,'height':790},has_touch=True,is_mobile=True,service_workers='block');p=c.new_page();external=[];errors=[]
 c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else (external.append(r.request.url.split('/')[2]),r.abort()));p.on('pageerror',lambda e:errors.append(str(e)))
 now=datetime(2026,12,27,8,0,tzinfo=timezone.utc);p.clock.set_fixed_time(now);p.goto(url);expect(btn(p,'添加动作')).to_be_visible();assert rows(p)==[];btn(p,'添加动作').click();p.get_by_role('searchbox').fill('平板杠铃卧推');p.get_by_role('button',name='平板杠铃卧推',exact=False).first.click();p.get_by_role('spinbutton',name='重量').fill('20');p.get_by_role('spinbutton',name='次数').fill('10');p.locator('.set-save').click();p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===1");old=rows(p);assert old[0]['weight']==20 and old[0]['reps']==10
 continue_group(p,'平板杠铃卧推');p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===2");both=rows(p);assert all(x['weight']==20 and x['reps']==10 for x in both)
 btn(p,'撤销').click();p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===1");assert rows(p)==old
 c.set_offline(True);p.wait_for_function('navigator.onLine===false');continue_group(p,'平板杠铃卧推');p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===2");saved=rows(p);c.set_offline(False);p.reload();expect(p.get_by_text('上次训练还没结束',exact=True)).to_have_count(0)
 p.evaluate("""()=>{const k='easy-pro-device-v1',d=JSON.parse(localStorage.getItem(k));
 for(const session of Object.values(d.friendTrialSessions||{}))if(session.active)session.active.startedAt=session.active.lastActivityAt=Date.now()-4*3600000-1000;
 localStorage.setItem(k,JSON.stringify(d))}""");p.reload();expect(p.get_by_text('上次训练还没结束',exact=True)).to_have_count(0);assert rows(p)==saved;expect(btn(p,'继续记录')).to_have_count(0);expect(btn(p,'结束训练')).to_have_count(0);expect(p.get_by_text('注册后换手机也不丢',exact=True)).to_have_count(0);assert rows(p)==saved
 # Exercise the lazy map module, whose imports had to be cache-busted alongside the UI bundle.
 btn(p,'地图').click();expect(p.get_by_role('heading',name='地图',exact=True)).to_be_visible();p.wait_for_timeout(400);assert not errors and not external,(errors,external);btn(p,'训练').click();assert rows(p)==saved
 print('PASS: first set, repeat, undo, offline repeat, reload, automatic session expiry without prompts, lazy map import, exact retained records. No remote calls.');b.close()
