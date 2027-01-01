"""Regression: full cross-year dates, non-overlapping chart labels and two-stage Esc.
Only a local build and disposable pre-generated readings; zero remote access.
"""
import os
from pathlib import Path
from threading import Thread
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import expect,sync_playwright
from ux_first_launch import legacy_document,seed_legacy

root=Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'dist')))
Thread(target=server.serve_forever,daemon=True).start();origin=f'http://127.0.0.1:{server.server_port}/'
fixture=legacy_document('合成训练人');profile=fixture['profiles'][0]['id']
fixture['bodyStats']=[dict(id='earlier',profileId=profile,day='2025-12-30',weight=100.125),dict(id='later',profileId=profile,day='2026-12-31',weight=102.875)]
def btn(target,name):return target.get_by_role('button',name=name,exact=True)
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
  page=browser.new_page(viewport={'width':320,'height':640},color_scheme='dark',has_touch=True,is_mobile=True,timezone_id='Asia/Shanghai',service_workers='block')
  page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin) else route.abort())
  page.clock.set_fixed_time('2027-01-01T19:00:00+08:00');seed_legacy(page,fixture);page.goto(origin);btn(page,'数据').click()
  page.add_style_tag(content='html{font-size:160%!important}')
  def open_history():
   btn(page,'全部身体数据').click()
   sheet=page.get_by_role('dialog',name='全部身体数据')
   expect(sheet).to_be_visible()
   return sheet
  snapshot=lambda:page.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).bodyStats")
  before=snapshot();sheet=open_history()
  correct_year='2026年12月31日' in sheet.locator('.metric-latest').inner_text()
  chart=sheet.locator('svg.chart').first
  bounds=chart.locator('text.chart-label:not([data-y-tick])').evaluate_all('els=>els.map(e=>{let b=e.getBBox();return [b.x,b.y,b.x+b.width,b.y+b.height]})')
  dates_fit=len(bounds)==2 and (bounds[0][2]+2<=bounds[1][0] or bounds[0][3]<=bounds[1][1] or bounds[1][3]<=bounds[0][1])
  chart.focus();chart.press('End');readout=sheet.locator('.chart-scrub-value');expect(readout).to_contain_text('102.875')
  readout_fits=readout.evaluate('''el=>{const r=el.getBoundingClientRect(),box=(el.ownerSVGElement || el.parentNode).getBoundingClientRect();return r.top>=box.top-1 && r.left>=box.left-1 && r.right<=box.right+1}''')
  chart.press('Escape');page.wait_for_timeout(450)
  first_escape_stays=sheet.is_visible()
  if first_escape_stays:
   expect(readout).to_have_count(0)
   chart.press('Escape');expect(sheet).not_to_be_visible()
  sheet=open_history();sheet.locator('.body-history-row').first.click();form=page.get_by_role('dialog',name='身体数据');expect(form).to_be_visible()
  date_fits=form.locator('.body-form-date .picker-label').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
  assert snapshot()==before
  results={'headline includes year':correct_year,'axis dates stay separate':dates_fit,'selected value fits':readout_fits,'first Escape only dismisses chart inspection':first_escape_stays,'edit date is visible in full':date_fits}
  print(results,'axis bounds:',bounds)
  assert all(results.values()),results
  browser.close()
finally:server.shutdown()
