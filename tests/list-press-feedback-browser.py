"""Regression for the Android-style sticky :active list background.
Real isolated Chromium touch navigation; CDP forcePseudoState deliberately holds
:active to exercise the worst case without claiming native WebView reproduction.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import os, sys
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import legacy_document, seed_legacy

dist, out = map(lambda x: Path(x).resolve(), sys.argv[1:3])
out.mkdir(exist_ok=True, parents=True)
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=str(dist)))
Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/'

def check(browser, w, h, dark, reduced=False):
    context = browser.new_context(viewport={'width':w,'height':h}, is_mobile=True, has_touch=True,
        color_scheme='dark' if dark else 'light', reduced_motion='reduce' if reduced else 'no-preference',
        locale='zh-CN', timezone_id='Asia/Shanghai', service_workers='block')
    context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(url) else r.abort())
    page = context.new_page()
    page.set_default_timeout(7000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    seed_legacy(page, legacy_document('合成训练人'))
    page.goto(url)
    page.get_by_role('button', name='数据', exact=True).tap()
    row = page.get_by_role('button', name='肌群与恢复', exact=True)
    row.scroll_into_view_if_needed()
    cdp = context.new_cdp_session(page)
    cdp.send('DOM.enable'); cdp.send('CSS.enable')
    root = cdp.send('DOM.getDocument')['root']['nodeId']
    read_style = lambda el: el.evaluate("e=>({bg:getComputedStyle(e).backgroundColor,opacity:getComputedStyle(e).opacity,animation:getComputedStyle(e).animationName})")
    def press(el, name, check_capture=False, passive=False):
        el.evaluate("(e,id)=>e.setAttribute('data-press-fixture',id)", name)
        node_id = cdp.send('DOM.querySelector', {'nodeId':root,'selector':f'[data-press-fixture="{name}"]'})['nodeId']
        base = read_style(el)
        cdp.send('CSS.forcePseudoState', {'nodeId':node_id,'forcedPseudoClasses':['active']})
        page.wait_for_timeout(110)
        active = read_style(el)
        if check_capture: page.screenshot(path=str(out/f'{w}-{dark}-forced-active.png'))
        assert active['bg'] == base['bg'], (name,'press changed background',base,active)
        if not passive and not reduced: assert active['animation'] == 'list-press-feedback', (name,active)
        if passive or reduced: assert active['animation'] != 'list-press-feedback', (name,active)
        page.wait_for_timeout(260)
        assert read_style(el)['opacity'] == base['opacity'], (name,'sticky active dimmed row',read_style(el),base)
        cdp.send('CSS.forcePseudoState', {'nodeId':node_id,'forcedPseudoClasses':[]})
        el.evaluate("e=>e.removeAttribute('data-press-fixture')")
    press(row,'recovery',True)
    for name in ['肌群与恢复','今日营养','健康数据与导入','AI 分析导出','训练历史','全部身体数据']:
        entry = page.get_by_role('button', name=name, exact=True)
        expect(entry).to_be_visible()
        before = read_style(entry)
        entry.tap()
        dialog = page.get_by_role('dialog')
        expect(dialog).to_be_visible()
        dialog.get_by_role('button',name='关闭',exact=True).tap()
        expect(dialog).to_have_count(0)
        assert read_style(entry)['bg'] == before['bg'], (name,'background after return')
        assert read_style(entry)['opacity'] == before['opacity'], (name,'opacity after return')
    row.scroll_into_view_if_needed()
    page.keyboard.press('Tab')
    row.focus()
    style = row.evaluate("e=>({visible:e.matches(':focus-visible'),outline:getComputedStyle(e).outlineStyle,width:getComputedStyle(e).outlineWidth})")
    assert style['visible'] and style['outline']=='solid' and style['width']=='2px', style
    row.evaluate('e=>e.blur()')
    page.screenshot(path=str(out/f'{w}-{dark}-returned.png'))
    page.get_by_role('button',name='设置',exact=True).tap()
    settings=page.get_by_role('dialog',name='设置')
    expect(settings).to_be_visible()
    press(settings.locator('.profile-card'),'profile')
    press(settings.locator('.list-row:not(.list-row--passive):not(:disabled)').first,'settings')
    press(settings.locator('.list-row--passive').first,'passive',passive=True)
    settings.get_by_role('button',name='关闭',exact=True).tap()
    expect(settings).to_have_count(0)
    # Remaining shared class selectors use the actual production stylesheet. These
    # isolated elements are only for style coverage, not claims of route coverage.
    page.evaluate("""()=>{for(const [i,cls] of ['record','option','week-day','personal-gym-cell','personal-gym-cell is-selected','record'].entries()){let el=document.createElement('button');el.className=cls;el.id='fixture-'+i;el.textContent='Style fixture';if(i===5)el.disabled=true;document.body.append(el)}for(const cls of ['more','day']){let d=document.createElement('details');d.className=cls;let s=document.createElement('summary');s.textContent='Style fixture';s.id='fixture-'+cls;d.append(s);document.body.append(d)}}""")
    for i in [0,1,2,3,4,5,'more','day']: press(page.locator(f'#fixture-{i}'),f'fixture-{i}',passive=i==5)
    assert not errors, errors
    print(f'PASS {w}x{h} dark={dark} reduced={reduced}: real touch return and held-active CSS; keyboard focus preserved',flush=True)
    context.close()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    for case in [(390,844,False),(320,640,True),(375,812,False),(430,932,True),(360,800,False,True)]: check(b,*case)
    b.close()
