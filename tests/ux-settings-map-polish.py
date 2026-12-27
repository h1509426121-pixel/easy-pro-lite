"""Offline screenshot/layout regression for scoped settings and map changes."""
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from os import environ
from playwright.sync_api import sync_playwright, expect
import json

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass

root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'dist')))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
out=Path(environ.get('UX_EVIDENCE_PATH','/tmp/settings-map-evidence'));out.mkdir(parents=True,exist_ok=True)
doc={'_schemaVersion':1,'profiles':[{'id':'example-only','name':'合成甲','gymMode':'generic'}],'movements':[],'sets':[],'activities':[],'sports':[],'bodyStats':[],'plans':[],'correctionBackups':[],'_tombstones':{}}
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
  for width in (320,375,430):
   for theme in ('light','dark'):
    c=browser.new_context(viewport={'width':width,'height':640},color_scheme=theme,service_workers='block')
    c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    c.add_init_script(f"localStorage.setItem('easy-pro-store-v1',{json.dumps(json.dumps(doc,ensure_ascii=False))});")
    p=c.new_page();p.set_default_timeout(7000);p.goto(url)
    p.get_by_role('button',name='地图',exact=True).click()
    expect(p.locator('.map-layout-preview')).to_be_visible()
    assert p.locator('[data-eq]').count()==0
    if width==375:p.screenshot(path=str(out/f'{width}-{theme}-map-preview.png'))
    p.get_by_role('button',name='返回训练',exact=True).click()
    expect(p.get_by_text('今日训练',exact=True)).to_be_visible()
    p.get_by_role('button',name='地图',exact=True).click()
    p.get_by_role('button',name='启用这份地图').click()
    expect(p.locator('.map-viewport')).to_be_visible()
    expect(p.locator('[data-eq]')).to_have_count(45)
    expect(p.locator('.map-viewport')).to_have_attribute('data-compact-overview','true')
    p.wait_for_timeout(100)
    assert p.locator('.is-small-label .map-station-label').first.evaluate("e=>getComputedStyle(e).visibility")=='hidden'
    box=p.locator('.map-viewport').bounding_box();p.mouse.move(box['x']+box['width']/2,box['y']+box['height']/2);p.mouse.wheel(0,-400)
    expect(p.locator('.map-viewport')).to_have_attribute('data-zoomed','true')
    assert p.locator('.is-small-label .map-station-label').first.evaluate("e=>getComputedStyle(e).visibility")=='visible'
    p.get_by_role('button',name='恢复地图全览').click()
    expect(p.locator('.map-viewport')).to_have_attribute('data-zoomed','false')
    p.get_by_role('searchbox',name='搜索器械').fill('倒蹬')
    expect(p.locator('.map-results')).to_be_visible()
    p.get_by_role('button',name='清空搜索').click()
    if width==375:p.screenshot(path=str(out/f'{width}-{theme}-mapped.png'))
    p.get_by_role('button',name='关闭这份地图').click()
    p.get_by_role('button',name='返回训练',exact=True).click()
    p.get_by_role('button',name='设置',exact=True).click()
    row=p.locator('[data-theme-row]')
    expect(row).to_be_visible()
    for scale in (1,1.5,2):
     # Scale all typographic tokens while keeping the actual mobile viewport.
     p.evaluate("""scale=>{const style=document.documentElement.style;
      const base={'--fs-body':15,'--fs-sub':13,'--fs-cap':12,'--fs-title':17,'--fs-head':21};
      for(const [name,size] of Object.entries(base))style.setProperty(name,size*scale+'px')
     }""",scale)
     row.scroll_into_view_if_needed();p.wait_for_timeout(150)
     result=row.evaluate("""r=>{const rect=e=>e.getBoundingClientRect(), title=r.querySelector('.list-title'), choices=[...r.querySelectorAll('button.chip')], rowRect=rect(r);
      return {height:rect(title).height,line:parseFloat(getComputedStyle(title).lineHeight),label:rect(title).width,
       choices:choices.map(c=>{const range=document.createRange();range.selectNodeContents(c);const t=range.getBoundingClientRect(),b=rect(c);return {text:c.textContent,visible:t.left>=b.left-1&&t.right<=b.right+1&&t.left>=rowRect.left&&t.right<=rowRect.right}}),
       rowOverflow:r.scrollWidth>r.clientWidth+1}}""")
     assert result['height']<=result['line']+2 and all(x['visible'] for x in result['choices']) and not result['rowOverflow'],(width,theme,scale,result)
     if width==320 or width==375:p.screenshot(path=str(out/f'{width}-{theme}-appearance-{scale}.png'))
     print('PASS appearance',width,theme,scale,result,flush=True)
    p.evaluate("document.documentElement.removeAttribute('style')")
    if width==375:
     for label,view in [('账号与备份','backup'),('反馈建议','feedback'),('关于 Easy Pro','about')]:
      p.get_by_role('button',name=label,exact=False).click()
      expect(p.locator(f'[data-settings-view="{view}"]')).to_be_visible()
      p.screenshot(path=str(out/f'{width}-{theme}-{view}.png'))
      p.get_by_role('button',name='返回',exact=True).click()
    c.close()
  legacy={**doc,'profiles':[{'id':'synth-old-a','name':'合成甲'},{'id':'synth-old-b','name':'合成乙'}]}
  c=browser.new_context(viewport={'width':375,'height':640},service_workers='block')
  c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
  c.add_init_script(f"localStorage.setItem('easy-pro-store-v1',{json.dumps(json.dumps(legacy,ensure_ascii=False))});")
  p=c.new_page();p.goto(url)
  p.get_by_role('button',name='地图',exact=True).click()
  expect(p.locator('[data-eq]')).to_have_count(45)
  p.wait_for_timeout(100)
  assert not p.locator('.map-viewport').get_attribute('data-compact-overview')
  assert p.locator('.is-small-label .map-station-label').first.evaluate("e=>getComputedStyle(e).visibility")=='visible'
  p.screenshot(path=str(out/'375-legacy-map-preserved.png'))
  p.get_by_role('button',name='切换训练人，当前：合成甲').click()
  expect(p.get_by_role('button',name='切换训练人，当前：合成乙')).to_be_visible()
  assert p.locator('.is-small-label .map-station-label').first.evaluate("e=>getComputedStyle(e).visibility")=='visible'
  print('PASS legacy map names and switch preserved',flush=True)
  c.close()
  browser.close()
finally:server.shutdown()
