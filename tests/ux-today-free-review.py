"""Built generic training review: first group, pending and zero, exact edit, reload, layout. All external requests blocked."""
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from os import environ
import re
from playwright.sync_api import sync_playwright,expect
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*_): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(Path(environ.get('QA_DIST',Path(__file__).resolve().parents[1]/'dist')).resolve())))
Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}/'
out=Path(environ.get('EVIDENCE_DIR','/tmp/easypro-today-evidence'));out.mkdir(parents=True,exist_ok=True)
def saved(p): return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
def screen(p,name): 
    p.wait_for_timeout(380)
    p.screenshot(path=str(out/name),animations='disabled')
try:
 with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
    for width,height,theme in [(320,640,'dark'),(375,812,'light'),(430,880,'light')]:
      external=[];errors=[]
      ctx=browser.new_context(viewport={'width':width,'height':height},color_scheme=theme,is_mobile=True,has_touch=True,device_scale_factor=1,service_workers='block',timezone_id='Asia/Shanghai')
      def route(r):
        if r.request.url.startswith(base): r.continue_()
        else: external.append(r.request.url);r.abort()
      ctx.route('**/*',route)
      p=ctx.new_page();p.set_default_timeout(7000);p.on('pageerror',lambda e:errors.append(str(e)))
      p.clock.set_fixed_time('2026-12-14T12:00:00+08:00');p.goto(base)
      # Older opt-in builds retain the named onboarding; release opens on Today.
      first=p.get_by_role('textbox',name='昵称');entry=p.get_by_role('button',name='添加动作',exact=True)
      expect(first.or_(entry).first).to_be_visible()
      if first.is_visible():
        first.fill('合成训练访客');p.get_by_role('button',name='开始使用',exact=True).click();p.get_by_role('button',name='自由训练',exact=True).click()
      expect(p.locator('[data-screen=today] h2').filter(has_text='自由训练')).to_be_visible()
      expect(p.locator('.rest-card')).to_have_count(0)
      expect(p.locator('.today-extra-actions').get_by_role('button',name='添加动作',exact=True)).to_be_visible()
      screen(p,f'{width}-{theme}-free-first.png')
      p.get_by_role('button',name='添加动作',exact=True).click()
      expect(p.get_by_role('dialog',name='选择动作',exact=True)).to_be_visible()
      rail=p.get_by_role('group',name='动作训练部位',exact=True)
      sizes=rail.locator('button').evaluate_all('(elements)=>elements.map(e=>[e.getBoundingClientRect().width,e.getBoundingClientRect().height])')
      assert all(x>=43.9 and y>=43.9 for x,y in sizes),sizes
      assert rail.evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
      expect(rail.get_by_role('button',name=re.compile('^腿(部)?$'))).to_be_in_viewport()
      screen(p,f'{width}-{theme}-picker.png')
      p.get_by_label('搜索动作，或输入新动作名称',exact=True).fill('平板杠铃卧推')
      p.get_by_role('dialog',name='选择动作').get_by_role('button',name='平板杠铃卧推',exact=False).first.click()
      weight=p.locator('.metric-input').first
      expect(weight).to_have_value('')
      expect(weight).to_have_attribute('placeholder','–')
      expect(p.locator('.set-save')).to_have_text('先存次数，重量后补')
      screen(p,f'{width}-{theme}-empty-weight.png')
      p.locator('.set-save').click()
      p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===1")
      expect(p.get_by_text('已保存待补',exact=True)).to_be_visible()
      row=saved(p)['sets'][0]
      assert row['weight'] is None and row['reps']>0
      p.reload()
      expect(p.locator('[data-screen=today] h2').filter(has_text='自由训练')).to_be_visible()
      expect(p.locator('.rest-card')).to_have_count(0)
      expect(p.locator('.today-manage-toggle')).to_have_count(0)
      expect(p.locator('.today-pending')).to_contain_text('补齐 1 组')
      screen(p,f'{width}-{theme}-saved-pending.png')
      p.locator('.today-pending').click()
      p.locator('.metric-input').first.fill('0')
      expect(p.locator('.set-save')).to_have_text('保存第1组')
      p.locator('.set-save').click()
      p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets[0].weight===0")
      p.reload(); expect(p.locator('.today-pending')).to_have_count(0)
      current=saved(p)['sets']
      assert len(current)==1 and current[0]['weight']==0 and all(current[0][k]==row[k] for k in ['id','profileId','day','movementId','reps'])
      expect(p.locator('.move-last').filter(has_text='0 kg')).to_be_visible()
      p.get_by_role('button',name='平板杠铃卧推，查看已记录组').first.click()
      p.locator('.record-list .record').first.click()
      p.locator('.metric-input').first.fill('40')
      expect(p.locator('.set-save')).to_have_text('保存第1组')
      p.locator('.set-save').click()
      p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets[0].weight===40")
      p.reload()
      new=saved(p)['sets']
      assert len(new)==1 and new[0]['weight']==40 and all(new[0][k]==row[k] for k in ['id','profileId','day','movementId','reps'])
      expect(p.locator('[data-screen=today] h2').filter(has_text='自由训练')).to_be_visible()
      expect(p.locator('.rest-card')).to_have_count(0)
      screen(p,f'{width}-{theme}-completed.png')
      assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
      assert not errors,errors
      assert not external, external
      ctx.close()
      print(f'PASS {width} {theme}: no false rest, 44px picker, empty → same-ID zero → same-ID 40, reload, screenshots',flush=True)
    browser.close()
finally: server.shutdown();server.server_close()
