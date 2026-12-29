"""Stage 2 guest settings: exactly four roots, nested access and map navigation; no remote calls."""
import os, threading
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]; DIST=Path(os.environ.get('TRIAL_DIST',ROOT/'dist')).resolve()
class H(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
s=ThreadingHTTPServer(('127.0.0.1',0),partial(H,directory=str(DIST)));threading.Thread(target=s.serve_forever,daemon=True).start();URL=f'http://127.0.0.1:{s.server_port}/'
EXE=os.environ.get('CHROMIUM_PATH','/tmp/easypro-stage2-runtime/chrome-headless-shell-linux64/chrome-headless-shell')
def btn(p,t):return p.get_by_role('button',name=t,exact=True)
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=EXE,args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in (320,375,430):
  for theme in ('light','dark'):
   c=b.new_context(viewport={'width':width,'height':790},has_touch=True,is_mobile=True,color_scheme=theme);p=c.new_page();external=[];errors=[];p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(URL) else (external.append(r.request.url.split('/')[2]),r.abort()));p.on('pageerror',lambda e:errors.append(str(e)));p.goto(URL);btn(p,'设置').click();main=p.locator('[data-settings-view=main]');expect(main).to_be_visible();rows=main.locator('.list-row .list-title').all_text_contents(); simple=main.get_attribute('data-simple-sharing')=='true'; assert rows==(['外观','账号与备份','反馈建议','关于 Easy Pro'] if simple else ['账号与备份','训练搭子','外观','帮助与反馈']),rows
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1');p.get_by_text('账号与备份',exact=True).click();expect(p.get_by_role('heading',name='账号与备份',exact=True)).to_be_visible();expect(p.get_by_text('登录账号',exact=True)).to_be_visible();expect(p.get_by_text('导出备份文件',exact=True)).to_be_visible();expect(p.get_by_text('从文件恢复',exact=True)).to_be_visible();btn(p,'返回').click();expect(main).to_be_visible()
   if simple:
    p.get_by_text('反馈建议',exact=True).click();expect(p.get_by_role('heading',name='反馈建议',exact=True)).to_be_visible();btn(p,'返回').click();expect(main).to_be_visible()
    p.get_by_text('关于 Easy Pro',exact=True).click();expect(p.get_by_role('heading',name='关于 Easy Pro',exact=True)).to_be_visible();btn(p,'返回').click();expect(main).to_be_visible()
   else:
    p.get_by_text('帮助与反馈',exact=True).click();expect(p.get_by_role('heading',name='帮助与反馈',exact=True)).to_be_visible();expect(p.get_by_text('关于 Easy Pro',exact=True)).to_be_visible();p.get_by_text('关于 Easy Pro',exact=True).click();expect(p.get_by_role('heading',name='关于 Easy Pro',exact=True)).to_be_visible();btn(p,'返回').click();expect(p.get_by_role('heading',name='帮助与反馈',exact=True)).to_be_visible();btn(p,'返回').click();expect(main).to_be_visible()
   btn(p,'关闭').click();btn(p,'地图').click();expect(p.get_by_role('dialog',name='设置')).to_have_count(0);expect(p.get_by_role('heading',name='地图',exact=True)).to_be_visible();assert not external and not errors,(external,errors);print(f'PASS {width} {theme}: four entries, nested backup/help, optional map route, no remote calls',flush=True);c.close()
 b.close()
