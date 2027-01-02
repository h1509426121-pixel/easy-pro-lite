"""Check residual pressed styles, real file chooser/focus and modal selection.
No production data or network access; use Chromium touch emulation and synthetic profiles.
Forced :active deliberately models a stuck native pseudo-state, not a real phone reproduction.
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

def check(b, w, h, dark, reduced=False):
    c=b.new_context(viewport={'width':w,'height':h}, is_mobile=True, has_touch=True, color_scheme='dark' if dark else 'light',
                    reduced_motion='reduce' if reduced else 'no-preference', service_workers='block', locale='zh-CN')
    c.route('**/*', lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    p=c.new_page(); p.set_default_timeout(7000)
    seed_legacy(p,legacy_document('合成训练人')); p.goto(url)
    if w==375:p.add_style_tag(content='html{font-size:125%!important}')
    errors=[];issues=[];p.on('pageerror',lambda e:errors.append(str(e)))
    cdp=c.new_cdp_session(p);cdp.send('DOM.enable');cdp.send('CSS.enable')
    root=cdp.send('DOM.getDocument')['root']['nodeId']
    def style(el):return el.evaluate("e=>{const s=getComputedStyle(e);return {opacity:s.opacity,scale:s.scale,bg:s.backgroundColor,stroke:s.stroke,strokeWidth:s.strokeWidth,outline:s.outlineStyle,outlineWidth:s.outlineWidth}}")
    def held(el,name):
        el.evaluate("(e,id)=>e.dataset.pressCheck=id",name)
        n=cdp.send('DOM.querySelector',{'nodeId':root,'selector':f'[data-press-check="{name}"]'})['nodeId']
        before=style(el);cdp.send('CSS.forcePseudoState',{'nodeId':n,'forcedPseudoClasses':['active']})
        p.wait_for_timeout(360);after=style(el)
        if before!=after:issues.append(f'held {name}: {before} -> {after}')
        cdp.send('CSS.forcePseudoState',{'nodeId':n,'forcedPseudoClasses':[]})
        el.evaluate("e=>delete e.dataset.pressCheck")
    tab=p.get_by_role('button',name='数据',exact=True)
    held(tab,'real-tab');tab.tap()
    settings=p.get_by_role('button',name='设置',exact=True);held(settings,'real-settings')
    # Each remaining active-style class from the global scan, rendered with official CSS.
    p.evaluate("""()=>{let root=document.createElement('div');root.id='press-fixtures';root.style.cssText='position:fixed;left:-500px;top:0;width:400px';let groups=['btn','icon-btn','chip','step-btn','day-date','text-btn','picker-btn','cal-cell','switch-pill','add-set','move-title','move-detail','welcome-choice','welcome-back','welcome-restore','today-manage-toggle','data-growth-all','cal-title-btn','history-month-option','health-range-pill','nutrition-seg','nutrition-toggle','nutrition-date-button'];for(let [i,cls] of groups.entries()){let el=document.createElement('button');el.className=cls;el.id='press-'+i;el.textContent='fixture';root.append(el)}for(let [i,cls] of ['segmented','text-tabs','move-actions','today-view','today-view','chips--tiles','ref-bar','nutrition-scoops'].entries()){let wrap=document.createElement(cls==='ref-bar'?'details':'div');wrap.className=cls;let el=document.createElement(cls==='ref-bar'?'summary':'button');el.className=cls==='chips--tiles'?'chip':cls==='today-view'?(i===3?'move-main-unified':'') : '';if(i===4){let extra=document.createElement('div');extra.className='today-extra-actions';extra.append(el);wrap.append(extra)}else wrap.append(el);el.id='press-wrap-'+i;el.textContent='fixture';root.append(wrap)}document.body.append(root)}""")
    # Hold independent fixtures together; each computed style is checked after
    # the finite feedback has had time to complete.
    fixtures=[p.locator(f'#press-{i}') for i in range(23)]+[p.locator(f'#press-wrap-{i}') for i in range(8)]
    samples=[]
    for el in fixtures:
        ident=el.get_attribute('id');node=cdp.send('DOM.querySelector',{'nodeId':root,'selector':'#'+ident})['nodeId']
        samples.append((el,ident,node,style(el)))
    for el,ident,node,before in samples:cdp.send('CSS.forcePseudoState',{'nodeId':node,'forcedPseudoClasses':['active']})
    p.wait_for_timeout(360)
    for el,ident,node,before in samples:
        after=style(el)
        if before!=after:issues.append(f'held {ident}: {before} -> {after}')
        cdp.send('CSS.forcePseudoState',{'nodeId':node,'forcedPseudoClasses':[]})
    p.locator('#press-fixtures').evaluate('e=>e.remove()')
    # Touch opens the real recovery sheet. Unselected muscle must not appear selected
    # when the browser holds active; actual selection and its dismissal are separate.
    p.get_by_role('button',name='肌群与恢复',exact=True).tap()
    dialog=p.get_by_role('dialog',name='肌群与恢复')
    area=dialog.locator('.muscle-figure__area[tabindex="0"]').first
    expect(area).to_be_visible();held(area,'real-muscle')
    # Click the list entry to reliably hit the anatomical muscle on all widths.
    row=dialog.locator('.mr-row').first
    if row.count()==0:
        dialog.get_by_text('全部肌群',exact=False).first.tap()
        row=dialog.locator('.mr-row').first
    expect(row).to_be_visible()
    muscle=row.locator('span').first.inner_text()
    selected_area=dialog.locator('.muscle-figure__area[tabindex="0"][data-muscle="'+muscle+'"]').first
    row.tap();expect(dialog.locator('.mr-detail')).to_be_visible()
    expect(row).to_have_attribute('aria-pressed','true')
    expect(selected_area).to_have_attribute('aria-pressed','true')
    dialog.get_by_role('button',name='收起肌群详情').tap()
    expect(dialog.locator('.mr-detail')).to_have_count(0)
    expect(row).to_have_attribute('aria-pressed','false')
    expect(selected_area).to_have_attribute('aria-pressed','false')
    dialog.get_by_role('button',name='关闭',exact=True).tap()
    expect(dialog).to_have_count(0)
    def file_focus(label,name):
        field=label.locator('input[type=file]');label.scroll_into_view_if_needed()
        with p.expect_file_chooser(): field.tap()
        p.wait_for_timeout(150)
        pointer=style(label)
        p.screenshot(path=str(out/f'{w}-{dark}-{name}-pointer.png'))
        if pointer['outline']!='none':issues.append(f'{name} pointer ring {pointer}')
        # Native pickers may blur/refocus their input, with focus-visible still
        # matching; pointer modality must survive this until a keyboard action.
        field.evaluate("e=>{e.blur();e.focus();e.dataset.fileReturn='true'}")
        node=cdp.send('DOM.querySelector',{'nodeId':root,'selector':'[data-file-return="true"]'})['nodeId']
        cdp.send('CSS.forcePseudoState',{'nodeId':node,'forcedPseudoClasses':['focus','focus-visible']})
        if style(label)['outline']!='none':issues.append(f'{name} native return pointer ring {style(label)}')
        cdp.send('CSS.forcePseudoState',{'nodeId':node,'forcedPseudoClasses':[]})
        field.evaluate("e=>{delete e.dataset.fileReturn;e.blur()}")
        p.keyboard.press('Tab');field.focus()
        keyboard=style(label)
        if keyboard['outline']!='solid' or keyboard['outlineWidth']!='2px':issues.append(f'{name} missing keyboard ring {keyboard}')
        p.screenshot(path=str(out/f'{w}-{dark}-{name}-keyboard.png'))
        field.evaluate('e=>e.blur()')
    p.get_by_role('button',name='健康数据与导入',exact=True).tap()
    dialog=p.get_by_role('dialog',name='健康数据与导入')
    file_focus(dialog.locator('.health-file-label').first,'health')
    file_focus(dialog.locator('.health-file-label').last,'health-backup')
    dialog.get_by_role('button',name='关闭',exact=True).tap();expect(dialog).to_have_count(0)
    p.get_by_role('button',name='今日营养',exact=True).tap()
    dialog=p.get_by_role('dialog',name='今日营养')
    dialog.get_by_text('备注与备份',exact=True).tap()
    file_focus(dialog.locator('.nutrition-file'),'nutrition')
    dialog.get_by_role('button',name='关闭',exact=True).tap();expect(dialog).to_have_count(0)
    # A keyboard-operated sheet must restore focus without a phantom focus ring on touch.
    trigger=p.get_by_role('button',name='训练历史',exact=True)
    p.keyboard.press('Tab');trigger.focus();p.keyboard.press('Enter')
    sheet=p.get_by_role('dialog',name='训练历史');expect(sheet).to_be_visible()
    p.keyboard.press('Escape');expect(sheet).to_have_count(0);expect(trigger).to_be_focused()
    assert trigger.evaluate("e=>e.matches(':focus-visible')"),'keyboard focus lost'
    trigger.tap();expect(sheet).to_be_visible();sheet.get_by_role('button',name='关闭',exact=True).tap();expect(sheet).to_have_count(0)
    assert not p.locator('#root').evaluate("e=>e.hasAttribute('inert')"),'app stayed inert'
    if trigger.evaluate("e=>e.matches(':focus-visible')"):issues.append('touch returned with keyboard focus outline')
    assert not errors,errors
    c.close()
    print(f'{w}x{h} dark={dark} reduced={reduced}: {len(issues)} issues',flush=True)
    for issue in issues:print(issue,flush=True)
    return issues
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    cases=[(390,844,False)] if os.getenv('ONE_CASE')=='1' else [(390,844,False),(320,640,True),(360,800,False,True),(375,812,True),(430,932,False)]
    failures=[issue for case in cases for issue in check(b,*case)]
    b.close()
    assert not failures, f'{len(failures)} interaction failures'
