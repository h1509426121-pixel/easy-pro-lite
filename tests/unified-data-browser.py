"""Synthetic, offline parity: the map and trainer type must not choose data semantics."""
import json, os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import legacy_document

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*_): pass

day='2026-12-27'
key='easy-pro-store-v1'
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(Path(__file__).resolve().parents[1]/'dist')))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
out=Path(os.getenv('EVIDENCE_DIR','/tmp/easy-unified-data-evidence'));out.mkdir(parents=True,exist_ok=True)
try:
 with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or None,args=['--no-sandbox'])
    for width,theme in [(320,'light'),(390,'dark'),(430,'light')]:
      reference=None
      for kind in ['old','friend','friend-with-map','old-without-map']:
        doc=legacy_document('测试甲');owner=doc['profiles'][0]['id']
        if kind.startswith('friend'): doc['profiles'][0]['gymMode']='generic'
        device={'gymModeByProfile':{owner:'mapped' if kind=='friend-with-map' else 'generic'}} if kind in ['old-without-map','friend-with-map'] else {}
        doc['profiles'].append({'id':'test-other','name':'测试乙'})
        def row(id,**x):
          return dict({'id':id,'profileId':owner,'day':day,'movementId':'preset:leg-press','movementName':'倒蹬','equipmentId':'','mode':'total','weight':30,'reps':12,'perSide':False,'note':'','setType':'work','createdAt':day+'T01:00:00Z','updatedAt':day+'T01:00:00Z'},**x)
        doc['sets']=[row('w1',loadContext='machine:靠窗'),row('p1',loadContext='machine:靠门',weight=None),row('warm',equipmentId='eq-26',setType='warmup'),row('other',profileId='test-other',weight=99)]
        context=browser.new_context(viewport={'width':width,'height':800},color_scheme=theme,service_workers='block',timezone_id='Asia/Shanghai')
        context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
        seed=json.dumps(json.dumps(doc,ensure_ascii=False));prefs=json.dumps(json.dumps(device))
        context.add_init_script(f"if(!localStorage.getItem('{key}')){{localStorage.setItem('{key}',{seed});localStorage.setItem('easy-pro-device-v1',{prefs});}}")
        p=context.new_page();p.set_default_timeout(6000);p.clock.install(time=day+'T12:00:00+08:00')
        errors=[];p.on('pageerror',lambda e:errors.append(str(e)));p.goto(url)
        p.get_by_role('button',name='数据',exact=True).click()
        total=p.locator('.data-summary-card[aria-label="累计训练"]')
        expect(total.locator('.data-summary-value')).to_have_text('1天')
        expect(total.locator('.data-summary-meta')).to_have_text('3 组 · 1 周')
        expect(total.locator('.data-summary-completed')).to_have_text('1 组完成')
        expect(p.locator('.data-pending-card summary')).to_have_text('1 组待补')
        expect(p.locator('.data-page')).not_to_contain_text('99 kg')
        before=p.locator('.data-page').inner_text()
        if reference is not None: assert before==reference,(kind,before,reference)
        else: reference=before
        p.locator('.data-pending-card summary').click()
        expect(p.locator('.data-pending-card button.record')).to_contain_text('重量未填')
        p.locator('.data-pending-card summary').click()
        p.get_by_text('动作趋势',exact=True).click()
        expect(p.locator('.data-history-card')).to_contain_text('靠窗')
        expect(p.locator('.data-history-card')).to_contain_text('靠门')
        p.get_by_role('button',name='训练历史',exact=True).click()
        h=p.get_by_role('dialog',name='训练历史')
        expect(h.locator('button.record')).to_have_count(3)
        expect(h.locator('button.record').filter(has_text='靠门')).to_contain_text('待补')
        expect(h.locator('button.record').filter(has_text='靠窗')).to_contain_text('30 kg')
        expect(h.locator('button.record').filter(has_text='热身')).to_have_count(1)
        assert not errors,errors
        if width==390 and kind=='friend':
           p.screenshot(animations='disabled',path=str(out/'390-dark-history.png'))
        h.get_by_role('button',name='关闭').click()
        if width==430 and kind=='old':
           p.locator('.data-page').scroll_into_view_if_needed()
           p.screenshot(animations='disabled',path=str(out/'430-light-data.png'))
        records=p.evaluate(f"JSON.parse(localStorage.getItem('{key}')).sets")
        assert records==doc['sets'],(kind,records)
        print('PASS',kind,width,theme,flush=True);context.close()
    browser.close()
finally: server.shutdown()
