"""Synthetic current-candidate acceptance: choose a plan, day-only replacement, keep real sets, true rest. No remote calls."""
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from os import environ
from playwright.sync_api import sync_playwright,expect

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(Path(__file__).resolve().parents[1]/'dist')))
Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}/'
key='easy-pro-store-v1'

def saved(p): return p.evaluate('(key)=>JSON.parse(localStorage.getItem(key))',key)
try:
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or '/usr/bin/google-chrome',args=['--no-sandbox'])
        for width,theme in [(320,'light'),(375,'dark'),(430,'light')]:
            calls=[]; errors=[]
            ctx=browser.new_context(viewport={'width':width,'height':812},is_mobile=True,has_touch=True,color_scheme=theme,timezone_id='Asia/Shanghai')
            def route(r):
                if r.request.url.startswith(base): r.continue_()
                else: calls.append(r.request.url);r.abort()
            ctx.route('**/*',route)
            p=ctx.new_page();p.set_default_timeout(8000);p.on('pageerror',lambda e:errors.append(str(e)))
            p.clock.set_fixed_time('2026-12-14T12:00:00+08:00');p.goto(base)
            p.get_by_role('textbox',name='昵称').fill('合成训练访客')
            p.get_by_role('button',name='开始使用',exact=True).click()
            p.get_by_role('button',name='建立训练计划',exact=True).click()
            expect(p.get_by_role('heading',name='选择训练计划')).to_be_visible()
            expect(p.get_by_text('每周练 4 天，上下肢交替')).to_be_visible()
            expect(p.get_by_text('自己选训练日和动作')).to_be_visible()
            expect(p.get_by_role('button',name='通用四日计划',exact=False)).to_be_visible()
            p.get_by_role('button',name='通用四日计划',exact=False).click()
            p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).plans.some(x=>x.active&&x.source==='generic-balanced')")
            d=saved(p);active=next(x for x in d['plans'] if x['active']);assert not d['sets']
            assert all(not m['id'].startswith('equipment:') and 'pointId' not in m for day in active['days'].values() for m in day['moves'])
            expect(p.get_by_role('button',name='去今日训练')).to_be_visible()
            p.get_by_role('button',name='去今日训练').click()
            p.get_by_role('tab',name='周计划').click()
            expect(p.get_by_role('button',name='去今日训练')).to_have_count(0)
            p.get_by_role('tab',name='今日训练').click()
            expect(p.get_by_role('button',name='倒蹬，记一组')).to_be_visible()
            p.get_by_role('button',name='管理',exact=True).click()
            p.get_by_role('button',name='倒蹬，换动作').click()
            p.get_by_placeholder('搜索替代动作').fill('哑铃高脚杯深蹲')
            p.get_by_role('dialog',name='仅今天换动作').get_by_role('button',name='哑铃高脚杯深蹲',exact=False).first.click()
            p.get_by_role('spinbutton').first.fill('12')
            p.get_by_role('spinbutton',name='次数',exact=True).fill('10')
            p.locator('.set-save').click()
            p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===1")
            row=saved(p)['sets'][0];assert row['movementId']=='preset:goblet-squat' and row['equipmentId']=='' and row['planSlotId']
            assert next(x for x in saved(p)['plans'] if x['active'])==active
            expect(p.get_by_role('progressbar',name='今日计划进度')).to_have_attribute('aria-valuenow','1')
            expect(p.get_by_text('原计划：倒蹬',exact=True)).to_be_visible()
            # Explicitly free training of the SAME movement must remain a
            # real group, without adding credit to the replacement slot.
            p.get_by_role('button',name='选择自由加练动作').click()
            p.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill('哑铃高脚杯深蹲')
            p.get_by_role('dialog',name='选择自由加练动作').get_by_role('button',name='哑铃高脚杯深蹲',exact=False).first.click()
            p.get_by_role('spinbutton').first.fill('12')
            p.get_by_role('spinbutton',name='次数',exact=True).fill('10')
            p.locator('.set-save').click()
            p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===2")
            freed=saved(p)['sets'][1]
            assert freed['id']!=row['id'] and freed['movementId']==row['movementId'] and 'planSlotId' in freed and freed['planSlotId'] is None
            expect(p.get_by_role('progressbar',name='今日计划进度')).to_have_attribute('aria-valuenow','1')
            p.reload();expect(p.get_by_role('button',name='哑铃高脚杯深蹲，记一组').first).to_be_visible()
            assert saved(p)['sets']==[row,freed]
            expect(p.get_by_role('progressbar',name='今日计划进度')).to_have_attribute('aria-valuenow','1')
            # True scheduled rest (Wednesday) remains a rest day, not first setup.
            p.clock.set_fixed_time('2026-12-16T12:00:00+08:00');p.reload()
            expect(p.locator('[data-screen=today][aria-hidden=false] h2').filter(has_text='自由日')).to_be_visible()
            expect(p.locator('[data-screen=today][aria-hidden=false] img[src*=mascot-rest]')).to_be_visible()
            expect(p.get_by_role('button',name='建立训练计划',exact=True)).to_have_count(0)
            assert saved(p)['sets']==[row,freed] and not calls and not errors
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            ctx.close(); print(f'PASS plan-first, explicit planned/free split, no template mutation, reload and rest: {width} {theme}',flush=True)
        browser.close()
finally: server.shutdown();server.server_close()
