"""Synthetic Playwright flow for grouped station choices, swap-day and full custom-name creation."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy,legacy_document
import sys,os
root=Path(__file__).resolve().parents[1]
baseline=os.environ.get('TRAINING_COPY_BASELINE')=='1'
out=Path(os.environ.get('TRAINING_COPY_OUTPUT','/tmp/easy-training-copy'))
out.mkdir(parents=True,exist_ok=True)
dist=Path(os.environ.get('TRAINING_COPY_DIST',str(root/'dist'))).resolve()
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
d=legacy_document('合成训练人'); pid=d['profiles'][0]['id'];d['profiles'][0]['gymMode']='mapped'
d['plans'][0]['days']['1']={'title':'胸背训练','isFreeDay':False,'moves':[{'id':'preset:bench-press','name':'平板杠铃卧推','target':'3 组 × 12 次','targetSets':3,'pointId':'eq-29'}]}
d['sets']=[dict(id='last',profileId=pid,day='2026-12-10',movementId='preset:bench-press',movementName='平板杠铃卧推',equipmentId='eq-29',mode='total',weight=45,reps=10,perSide=False,createdAt='2026-12-10T10:00:00Z',updatedAt='2026-12-10T10:00:00Z',note='')]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for w,h,theme in [(320,640,'dark'),(360,800,'light'),(375,812,'dark'),(390,844,'light'),(414,896,'dark'),(430,932,'light')]:
  ctx=b.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,color_scheme=theme,timezone_id='Asia/Shanghai',service_workers='block')
  ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
  p=ctx.new_page();p.clock.set_fixed_time('2026-12-14T12:00:00+08:00');seed_legacy(p,d);p.goto(url)
  p.get_by_role('button',name='调休换天').click()
  shift=p.get_by_role('dialog',name='调休换天' if baseline else '今天练哪天的计划？')
  expect(shift).to_be_visible();p.wait_for_timeout(350);p.screenshot(path=str(out/f'{w}-shift.png'))
  if not baseline:
   expect(shift.locator('.list-row')).to_have_count(7)
   assert shift.locator('.list-row').first.inner_text().startswith('周一')
  shift.get_by_role('button',name='关闭').click()
  p.get_by_role('button',name='管理',exact=True).click()
  p.get_by_role('button',name='平板杠铃卧推，换器械').click()
  rep=p.get_by_role('dialog',name='换器械');expect(rep).to_be_visible();p.wait_for_timeout(350);p.screenshot(path=str(out/f'{w}-replace.png'))
  print('replacement',w,'text',len(rep.inner_text()),'scrollHeight',rep.locator('.sheet-body').evaluate('el=>el.scrollHeight'),flush=True)
  if not baseline:
   expect(rep.get_by_role('heading',name='坐姿器械推胸',exact=True)).to_have_count(1)
   group=rep.locator('section.replace-group[aria-label="坐姿器械推胸"]')
   expect(group.locator('button')).to_have_count(5)
   group.locator('button').first.click()
   sheet=p.get_by_role('dialog',name='记组');expect(sheet).to_be_visible();expect(sheet.get_by_role('heading',name='坐姿器械推胸')).to_be_visible()
   sheet.get_by_role('button',name='关闭').click()
  else: rep.get_by_role('button',name='关闭').click()
  p.get_by_role('button',name='选择自由加练动作').click()
  picker=p.get_by_role('dialog',name='选择自由加练动作');expect(picker).to_be_visible()
  long_name='专项合成自定义超长动作名称仅用于浏览器回归验证不会上传'
  picker.locator('input').fill(long_name)
  p.wait_for_timeout(350);p.screenshot(path=str(out/f'{w}-create.png'))
  if not baseline:
   btn=picker.get_by_role('button',name='新建并选择',exact=True);expect(btn).to_be_visible();assert btn.inner_text()=='新建并选择';btn.click()
   sheet=p.get_by_role('dialog',name='记组');expect(sheet.get_by_role('heading',name=long_name,exact=True)).to_be_visible()
   sheet.get_by_role('button',name='关闭').click()
   actual=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).movements")
   assert any(x['name']==long_name for x in actual),actual
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
  print(w,theme,'OK',flush=True)
  ctx.close()
 b.close()
server.shutdown()
