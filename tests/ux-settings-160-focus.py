"""Actual file chooser focus/cancel and compact About details, isolated synthetic pair."""
import os
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import legacy_document,seed_legacy,DB_KEY
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*_):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(Path(__file__).resolve().parents[1]/'dist')))
Thread(target=server.serve_forever,daemon=True).start();url=f'http://127.0.0.1:{server.server_port}/'
out=os.getenv('SETTINGS_160_EVIDENCE')
try:
 with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w in (320,375,430):
     for theme in ('light','dark'):
      ctx=b.new_context(viewport={'width':w,'height':820},color_scheme=theme,is_mobile=True,has_touch=True,service_workers='block')
      ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
      p=ctx.new_page();d=legacy_document('何');d['profiles'].append({'id':'test-yu','name':'玉'});seed_legacy(p,d);p.goto(url)
      original=p.evaluate('k=>localStorage.getItem(k)',DB_KEY)
      p.get_by_role('button',name='设置',exact=True).click();p.get_by_role('button',name='账号与备份',exact=False).click()
      file=p.locator('.file-btn input');row=p.locator('.file-btn');expect(row).to_be_visible()
      with p.expect_file_chooser():file.tap()
      expect(row).to_have_attribute('data-pointer-focus','true')
      assert row.evaluate("e=>getComputedStyle(e,'::after').content")== 'none'
      assert row.evaluate("e=>getComputedStyle(e).outlineStyle")=='none'
      assert p.evaluate('k=>localStorage.getItem(k)',DB_KEY)==original
      if out:
       Path(out).mkdir(parents=True,exist_ok=True);p.screenshot(path=str(Path(out)/f'backup-touch-{w}-{theme}.png'),animations='disabled')
      p.get_by_role('button',name='导出备份文件',exact=True).focus();p.keyboard.press('Tab');expect(file).to_be_focused()
      assert file.evaluate("e=>e.matches(':focus-visible')")
      assert row.evaluate("e=>getComputedStyle(e,'::after').borderTopWidth")=='2px'
      assert row.evaluate("e=>parseFloat(getComputedStyle(e,'::after').borderTopLeftRadius)>0")
      if out:p.screenshot(path=str(Path(out)/f'backup-keyboard-{w}-{theme}.png'),animations='disabled')
      p.get_by_role('button',name='返回',exact=True).click();p.get_by_role('button',name='关于 Easy Pro',exact=False).click()
      # v1.2.14+ deliberately keeps About to the product name/version; the
      # removed privacy disclosure was not part of the file-focus contract.
      # Keep the navigation, compactness and correct version assertions.
      import json
      version=json.loads((Path(__file__).resolve().parents[1]/'package.json').read_text())['version']
      about=p.get_by_role('dialog',name='设置')
      expect(about.get_by_role('heading',name='关于 Easy Pro')).to_be_visible()
      expect(about.get_by_text('v'+version,exact=True)).to_be_visible()
      expect(about.locator('.settings-data-info')).to_have_count(0)
      assert not p.evaluate("document.documentElement.scrollWidth>innerWidth")
      if out:p.screenshot(path=str(Path(out)/f'about-{w}-{theme}.png'),animations='disabled')
      assert p.evaluate('k=>localStorage.getItem(k)',DB_KEY)==original
      ctx.close();print(f'PASS {w} {theme}: touch no ring, keyboard intact rounded ring, compact About version, records unchanged',flush=True)
    b.close()
finally:server.shutdown();server.server_close()
