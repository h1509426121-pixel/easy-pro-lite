"""Optional synthetic Chromium check: npm run build; CHROMIUM_PATH=/path/to/chromium python tests/ux-body-stats-browser.py."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from os import environ
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import seed_legacy

class Quiet(SimpleHTTPRequestHandler):
    def log_message(*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(Path(__file__).resolve().parents[1] / 'dist')))
Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}/'
with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None)
  page=browser.new_page(viewport={'width':375,'height':812},has_touch=True,is_mobile=True,timezone_id='Asia/Shanghai')
  page.route('**/*', lambda r:r.continue_() if r.request.url.startswith(origin) else r.abort())
  failures=[]
  page.on('pageerror', lambda error: failures.append(str(error)))
  page.clock.install(time='2026-12-25T12:00:00+08:00')
  seed_legacy(page)
  page.goto(origin)
  page.get_by_role('button',name='设置',exact=True).wait_for()
  rejected_raw = page.evaluate("""() => {
    const key='easy-pro-store-v1', doc=JSON.parse(localStorage.getItem(key)), pid=doc.profiles[0].id
    doc.bodyStats=[{id:'body-tomorrow',day:'2026-12-26',profileId:pid,weight:999},{id:'body-today',day:'2026-12-25',profileId:pid,weight:70},{id:'body-yesterday',day:'2026-12-24',profileId:pid,weight:69}]
    localStorage.setItem(key+'.bak',JSON.stringify({...doc,bodyStats:doc.bodyStats.filter(row=>row.id==='body-yesterday')}))
    const rejected=JSON.stringify({...doc,bodyStats:[{id:'body-x',day:20261225,profileId:pid,weight:987},...doc.bodyStats]})
    localStorage.setItem(key,rejected)
    localStorage.setItem('easy-pro-cloud-v1',JSON.stringify({offline:true,roomKey:'',cursor:0,stamps:{}}))
    return rejected
  }""")
  page.reload()
  expect(page.locator('.banner')).to_contain_text('日期异常记录')
  # A malformed date cannot hide newer valid primary rows merely because an
  # older healthy snapshot exists. The complete malformed row and raw bytes survive.
  assert page.evaluate("localStorage.getItem('easy-pro-store-v1.corrupt')")==rejected_raw
  assert page.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).bodyStats.map(x=>x.id)")==['body-tomorrow','body-today','body-yesterday']
  page.get_by_role('button',name='设置',exact=True).click()
  page.get_by_role('button',name='账号与备份',exact=False).click()
  with page.expect_download() as download:
    page.get_by_role('button',name='导出历次异常原文',exact=True).click()
  assert download.value.path().read_bytes()==rejected_raw.encode()
  page.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
  page.get_by_role('button',name='数据',exact=True).click()
  expect(page.locator('.data-body-card .body-value').first).to_have_text('70kg')
  page.get_by_role('button',name='全部身体数据',exact=True).click()
  dlg=page.get_by_role('dialog',name='全部身体数据')
  expect(dlg.locator('.metric-latest')).to_contain_text('70')
  expect(dlg).to_contain_text('未来日期')
  assert page.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1.corrupt')).bodyStats[0].weight")==987
  delete=dlg.get_by_role('button',name='删除 2026-12-25 的身体数据')
  delete.click()
  expect(delete).to_have_text('确认删除')
  dlg.get_by_role('button',name='关闭',exact=True).click()
  page.get_by_role('button',name='全部身体数据',exact=True).click()
  expect(delete).not_to_have_text('确认删除')
  assert page.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).bodyStats.length")==3
  dlg.get_by_role('button',name='关闭',exact=True).click()
  page.get_by_role('button',name='记录',exact=True).click()
  form=page.get_by_role('dialog',name='身体数据')
  w=form.get_by_role('spinbutton',name='体重（kg）')
  w.fill('72.5')
  form.get_by_role('button',name='日期').click()
  page.get_by_role('dialog',name='选择日期').get_by_role('button',name='12月25日',exact=True).click()
  expect(w).to_have_value('72.5')
  form.get_by_role('button',name='日期').click()
  page.get_by_role('dialog',name='选择日期').get_by_role('button',name='12月24日',exact=True).click()
  expect(form).to_contain_text('已有未保存修改')
  expect(form.get_by_role('button',name='保存',exact=True)).to_be_disabled()
  form.get_by_role('button',name='继续编辑',exact=True).click()
  expect(w).to_have_value('72.5')
  form.get_by_role('button',name='日期').click()
  page.get_by_role('dialog',name='选择日期').get_by_role('button',name='12月24日',exact=True).click()
  form.get_by_role('button',name='切换日期',exact=True).click()
  expect(w).to_have_value('69')
  assert page.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).bodyStats.find(s=>s.id==='body-today').weight")==70
  assert not failures, failures
  print('PASS 375px actual Chromium: latest cutoff, future indication/byte-exact malformed-record quarantine, close/reopen disarm, same-day draft, dirty switch cancel/confirm and exact storage retention')
  browser.close()
server.shutdown()
