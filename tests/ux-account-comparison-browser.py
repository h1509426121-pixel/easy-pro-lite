"""Actual Chromium screenshots and reflow checks of synthetic account UI.
NOT a network/hosted-auth or production DB test. All non-loopback HTTP blocked.
Usage: CHROMIUM_PATH=... python3 tests/ux-account-comparison-browser.py BASELINE UPDATED OUTPUT
"""
from pathlib import Path
from os import environ
import sys, subprocess, time, urllib.request, json
from playwright.sync_api import sync_playwright, expect
BASE, UPDATED, OUTPUT = map(Path, sys.argv[1:])
OUTPUT.mkdir(parents=True, exist_ok=True)
summary=[]; failures=[]
def geometry(page, label, font):
    # Desktop-like default font size is applied to the root, not a screenshot zoom.
    # At increased text sizes vertical scrolling is permitted; no clipping of labels
    # and no horizontal overflow. Inputs can scroll editable content by design.
    info=page.evaluate("""() => {
      let root=document.documentElement, heading=document.querySelector('h1');
      let bad=[...document.querySelectorAll('button, .welcome-choice-copy, h1, p, [role="alert"]')].filter(el=>{
        let r=el.getBoundingClientRect(), s=getComputedStyle(el);
        return r.width>0 && r.height>0 && (r.left < -1 || r.right > innerWidth+1 || (el.clientWidth>0 && el.scrollWidth>el.clientWidth+2 && s.overflowX!=='visible') || (el.clientHeight>0 && el.scrollHeight>el.clientHeight+2 && ['hidden','clip'].includes(s.overflowY)));
      }).map(el=>({text:el.textContent.trim(), width:el.clientWidth,scroll:el.scrollWidth}));
      return {width:innerWidth,rootWidth:root.scrollWidth,screenWidth:screen.width,rootFont:getComputedStyle(root).fontSize,headingFont:getComputedStyle(heading).fontSize,bad,background:getComputedStyle(document.body).backgroundColor};
    }""")
    summary.append(dict(label=label,font=font,**info))
    if info['rootWidth']>info['width']+1 or info['bad'] or info['rootFont']!=str(font)+'px':
        failures.append(summary[-1])
        page.screenshot(path=OUTPUT/f'ISSUE-{label}-{font}.png',full_page=True)
def run(root, name, port, b):
    origin=f'http://127.0.0.1:{port}/'
    url=origin+'tests/account-welcome-157-preview.html'
    proc=subprocess.Popen([str(root/'node_modules/.bin/vite'),'--host','127.0.0.1','--port',str(port),'--strictPort'],cwd=root,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
    try:
      for _ in range(100):
        try: urllib.request.urlopen(url,timeout=.3);break
        except Exception: time.sleep(.1)
      for width in (320,375,430):
        for theme in ('light','dark'):
          for font in (16,24,32):
            ctx=b.new_context(viewport={'width':width,'height':812},color_scheme=theme,is_mobile=True,has_touch=True)
            external=[]
            def route_handler(r):
                if r.request.url.startswith(origin):r.continue_()
                else:external.append(r.request.url);r.abort()
            ctx.route('**/*',route_handler)
            page=ctx.new_page();page.goto(url)
            expect(page.get_by_role('heading',name='创建你的账号')).to_be_visible()
            if name=='after':
                for css in ('ux-onboarding.css','ux-settings.css','ux-today.css','ux-data.css'):
                    if (root/'src'/css).exists():page.add_style_tag(content=(root/'src'/css).read_text())
            page.evaluate('(args)=>{document.documentElement.dataset.theme=args[0];document.documentElement.style.fontSize=args[1]+"px"}',[theme,font])
            def take(state):
                label=f'{name}-{width}-{theme}-{state}'
                geometry(page,label,font)
                if font==16:page.screenshot(path=OUTPUT/f'{label}.png',full_page=True)
            take('register')
            page.get_by_role('button',name='已有账号？登录').click()
            expect(page.get_by_role('heading',name='登录账号')).to_be_visible()
            take('login')
            page.get_by_role('button',name='忘记密码？').click()
            expect(page.get_by_role('heading',name='重置密码')).to_be_visible()
            take('reset')
            page.get_by_role('button',name='返回登录').click()
            page.get_by_role('button',name='没有账号？开始使用').click()
            page.get_by_label('账号名',exact=True).fill('syntheticuser')
            page.get_by_label('密码',exact=True).fill('synthetic-password')
            page.get_by_role('button',name='开始使用',exact=True).click()
            expect(page.get_by_role('heading',name='如何开始训练？')).to_be_visible()
            assert page.evaluate('window.syntheticCallCount===undefined&&localStorage.length===0')
            take('plan')
            page.get_by_role('button',name='建立训练计划',exact=True).click()
            expect(page.get_by_role('status')).to_have_text('注册：syntheticuser：choose')
            assert page.evaluate('window.syntheticCallCount===1&&window.syntheticResetCount===undefined&&localStorage.length===0')
            assert not external,external
            ctx.close()
            print(f'{name} {width} {theme} {font}px 4 pages, synthetic callbacks pass',flush=True)
    finally:
       proc.terminate();proc.wait(timeout=5)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
    run(BASE,'before',4191,b)
    run(UPDATED,'after',4192,b)
    b.close()
(OUTPUT/'geometry.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2))
(OUTPUT/'issues.json').write_text(json.dumps(failures,ensure_ascii=False,indent=2))
print(f'{len(summary)} page/layout observations; {len(failures)} overflow/font issues')
if failures:sys.exit(1)
