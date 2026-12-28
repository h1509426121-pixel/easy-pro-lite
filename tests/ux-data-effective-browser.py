"""Synthetic actual Chromium data-page workflow; never touches network/real accounts."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from os import environ
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import complete_first_launch

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*_): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(Path(__file__).resolve().parents[1]/'dist')))
Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}/'
evidence=Path(environ.get('EVIDENCE_DIR','/workspace/shared/easypro-ui-evidence/data'))
evidence.mkdir(parents=True,exist_ok=True)
key='easy-pro-store-v1'
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
    for width,theme in [(320,'dark'),(375,'light'),(430,'light')]:
        page=browser.new_page(viewport={'width':width,'height':812},has_touch=True,is_mobile=True,color_scheme=theme,timezone_id='Asia/Shanghai')
        page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin) else r.abort())
        errors=[]; page.on('pageerror',lambda e:errors.append(str(e)))
        page.set_default_timeout(7000)
        page.clock.install(time='2026-12-27T12:00:00+08:00')
        page.goto(origin)
        complete_first_launch(page)
        print('started',width,flush=True)
        def rows(): return page.evaluate("(k)=>JSON.parse(localStorage.getItem(k)).sets",key)
        for movement in ("平板杠铃卧推","杠铃深蹲","平板杠铃卧推"):
            start=page.get_by_role('button',name='开始训练',exact=True)
            if start.is_visible(): start.click()
            else: page.get_by_role('button',name='添加动作',exact=True).or_(page.get_by_role('button',name='选择自由加练动作',exact=True)).click()
            page.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill(movement)
            print('searched',flush=True)
            page.locator('.movement-picker-body').get_by_role('button',name=movement,exact=False).first.click()
            page.get_by_role('spinbutton',name='重量',exact=True).fill('')
            page.get_by_role('spinbutton',name='次数',exact=True).fill('12')
            expect(page.locator('.set-save')).to_be_disabled()
            page.get_by_role('spinbutton',name='重量',exact=True).fill('0')
            page.locator('.set-save').click()
            expect(page.locator('.set-save')).to_have_count(0)
            print('saved',flush=True)
        # Emulate a historical imported partial file; do not save new incomplete rows.
        page.evaluate("k=>{const d=JSON.parse(localStorage.getItem(k));d.sets=d.sets.map(r=>({...r,weight:null}));localStorage.setItem(k,JSON.stringify(d));}",key)
        page.reload();original=rows()
        assert len(original)==3 and all(r['weight'] is None for r in original)
        page.get_by_role('button',name='数据',exact=True).click()
        expect(page.locator('.data-summary-card[aria-label="累计训练"] .data-summary-meta')).to_contain_text('0 组')
        expect(page.locator('.data-summary-card[aria-label="累计训练"] .data-summary-meta')).to_contain_text('0 组')
        expect(page.locator('.data-pending-card')).to_have_count(0)
        expect(page.locator('.data-growth-card .empty-state')).to_have_text('还没有新纪录')
        expect(page.locator('.data-growth-card .mascot')).to_have_attribute('style','--mascot-size: 72px;')
        expect(page.locator('.data-growth-hint')).to_have_count(0)
        page.wait_for_timeout(400); page.screenshot(animations="disabled",path=str(evidence/f'{width}-{theme}-pending.png'))
        page.get_by_role('button',name='训练历史',exact=True).click()
        hist=page.get_by_role('dialog',name='训练历史')
        pending=hist.locator('button.record')
        expect(pending).to_have_count(3)
        page.wait_for_timeout(400); page.screenshot(animations="disabled",path=str(evidence/f'{width}-{theme}-pending-list.png'))
        expect(pending.nth(0)).to_have_attribute('aria-label',r'编辑 2026-12-27 第 1 组，平板杠铃卧推，— × 12 次')
        expect(pending.nth(1)).to_have_attribute('aria-label',r'编辑 2026-12-27 第 1 组，杠铃深蹲，— × 12 次')
        expect(pending.nth(2)).to_have_attribute('aria-label',r'编辑 2026-12-27 第 2 组，平板杠铃卧推，— × 12 次')
        pending.nth(2).click()
        expect(page.locator('.set-title-sub')).to_contain_text('第 2 组')
        page.get_by_role('spinbutton',name='重量',exact=True).fill('40')
        page.locator('.set-save').click()
        expect(page.locator('.set-save')).to_have_count(0)
        hist.get_by_role('button',name='关闭',exact=True).click()
        expect(page.locator('.data-summary-card[aria-label="累计训练"] .data-summary-meta')).to_contain_text('1 组')
        expect(page.locator('.data-pending-card')).to_have_count(0)
        changed=rows()
        assert len(changed)==3
        assert [r['id'] for r in changed]==[r['id'] for r in original]
        assert sum(r['weight']==40 for r in changed)==1 and changed[2]['weight']==40
        assert all(r['day']==old['day'] and r['reps']==old['reps'] and r['movementId']==old['movementId'] and r['profileId']==old['profileId'] for r,old in zip(changed,original))
        page.reload()
        page.get_by_role('button',name='数据',exact=True).click()
        expect(page.locator('.data-summary-card[aria-label="累计训练"] .data-summary-meta')).to_contain_text('1 组')
        expect(page.locator('.data-pending-card')).to_have_count(0)
        page.wait_for_timeout(400); page.screenshot(animations="disabled",path=str(evidence/f'{width}-{theme}-after.png'))
        page.get_by_role('button',name='训练历史',exact=True).click()
        expect(page.get_by_role('button',name='上个月')).to_be_disabled()
        expect(page.get_by_role('button',name='下个月')).to_be_disabled()
        history_row=page.get_by_role('button',name='编辑 2026-12-27 第 2 组，平板杠铃卧推，40 kg × 12 次',exact=True)
        expect(history_row).to_be_visible()
        history_row.click()
        expect(page.locator('.set-title-sub')).to_contain_text('第 2 组')
        page.get_by_role('dialog',name='记组').get_by_role('button',name='关闭',exact=True).click()
        page.wait_for_timeout(400); page.screenshot(animations="disabled",path=str(evidence/f'{width}-{theme}-history.png'))
        assert not errors, errors
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        print(f'PASS original 72px mascot and copy, {width}px {theme} real Chromium: three mixed movement pending, edit exact series ordinal, one effective after reload, IDs/owner/date/movement/reps retained, calendar endpoints disabled',flush=True)
        page.close()
    browser.close()
server.shutdown()
