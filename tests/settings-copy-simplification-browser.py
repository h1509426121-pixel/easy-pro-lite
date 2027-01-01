"""Local-only settings presentation regression, baseline/candidate actual screenshots.
DIST_DIR and SCREENSHOT_DIR can point at separate build and evidence directories."""
import json, os
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import legacy_document, seed_legacy, DB_KEY

DIST=Path(os.environ.get('DIST_DIR',Path(__file__).resolve().parents[1]/'dist')).resolve()
OUT=Path(os.environ.get('SCREENSHOT_DIR','/tmp/settings-copy-simplification'))
BASELINE=os.environ.get('BASELINE')=='1'
OUT.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def fixture():
    doc=legacy_document('合成甲')
    pid=doc['profiles'][0]['id']
    doc['sets']=[{'id':'set-before','profileId':pid,'day':'2026-12-29','movementId':'preset:bench-press','movementName':'平板杠铃卧推','mode':'total','equipmentId':'eq-29','weight':40,'reps':12,'perSide':False,'note':'','updatedAt':'2026-12-29T10:00:00Z'}]
    doc['bodyStats']=[{'id':'b1','profileId':pid,'day':'2026-12-29','weight':75,'updatedAt':'2026-12-29T10:00:00Z'}]
    return doc

server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(DIST)))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
try:
  with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox'])
    dimensions=[(320,640),(360,800),(375,812),(390,844),(414,896),(430,932)]
    if os.environ.get('WIDTHS'): dimensions=[size for size in dimensions if str(size[0]) in os.environ['WIDTHS'].split(',')]
    for w,h in dimensions:
      for theme in ['light','dark']:
        ctx=browser.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,color_scheme=theme,timezone_id='Asia/Shanghai',service_workers='block')
        ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
        p=ctx.new_page()
        p.clock.set_fixed_time('2027-01-01T23:04:00+08:00')
        p.add_init_script("""window.EasyProShell={markReady(){},getUpdateStatus(){return JSON.stringify({state:'downloading'})},checkForUpdates(){throw Error('unexpected check')},applyUpdate(){throw Error('unexpected apply')}}""")
        doc=fixture();seed_legacy(p,doc)
        p.goto(url);p.get_by_role('button',name='设置',exact=True).click()
        p.get_by_text('账号与备份',exact=True).click()
        before=p.evaluate(f'localStorage.getItem({json.dumps(DB_KEY)})')
        backup=json.loads(before)
        after={**backup,'profiles':[{'id':'one','name':'合成甲'},{'id':'two','name':'合成乙'}],'plans':[],'bodyStats':[]}
        after['sets']=[{**doc['sets'][0],'id':f'new{n}','profileId':pid} for n,pid in enumerate(['one','two'])]
        filename='very-long-'+'安全备份文件'*20+'.json'
        p.locator('input[type=file]').set_input_files({'name':filename,'mimeType':'application/json','buffer':json.dumps(after,ensure_ascii=False).encode()})
        preview=p.locator('.backup-preview')
        expect(preview).to_be_visible()
        expect(preview).to_contain_text('替换本机全部数据，关闭云同步，不自动上传。建议先导出备份。')
        if not BASELINE:
          expect(preview.locator('.backup-comparison').first).to_contain_text('1 位 → 2 位')
          expect(preview.locator('.backup-comparison').first).to_contain_text('1 条 → 0 条')
          expect(preview).to_contain_text('2026年12月29日')
          expect(preview.locator('.backup-filename')).not_to_have_attribute('open','')
        p.wait_for_timeout(200);preview.scroll_into_view_if_needed()
        assert p.locator('.drawer-body').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        p.screenshot(path=str(OUT/f'backup-{w}-{theme}.png'),animations='disabled')
        print(json.dumps({'w':w,'theme':theme,'previewHeight':preview.evaluate('e=>e.scrollHeight'),'textChars':len(preview.inner_text())},ensure_ascii=False),flush=True)
        if not BASELINE:
          preview.get_by_text('查看文件名',exact=True).click()
          expect(preview.get_by_text(filename,exact=True)).to_be_visible()
          preview.get_by_text('查看文件名',exact=True).click()
        preview.get_by_role('button',name='取消',exact=True).click()
        assert p.evaluate(f'localStorage.getItem({json.dumps(DB_KEY)})')==before
        p.get_by_role('button',name='返回',exact=True).click()
        p.get_by_text('关于 Easy Pro',exact=True).click()
        upd=p.get_by_role('region',name='软件更新')
        expect(upd).to_be_visible()
        expect(upd.get_by_role('progressbar')).to_be_visible()
        if not BASELINE:expect(upd.get_by_role('button')).to_have_count(0)
        p.screenshot(path=str(OUT/f'update-{w}-{theme}.png'),animations='disabled')
        if not BASELINE:
          p.evaluate("document.documentElement.style.fontSize='20px'")
          assert p.locator('.drawer-body').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
          p.screenshot(path=str(OUT/f'update-{w}-{theme}-large.png'),animations='disabled')
        ctx.close()
    browser.close()
finally:
  server.shutdown()
