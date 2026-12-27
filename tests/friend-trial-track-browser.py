"""Isolated mobile browser regression for focus-restoration horizontal scroll."""
from pathlib import Path
from os import environ
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
css=(root/'src/styles.css').read_text()+'\n'+(root/'src/ux-friend-trial.css').read_text()
html='''<meta name="viewport" content="width=device-width, initial-scale=1">
<div class="app"><main class="page" data-friend-trial="true">
<div class="track" style="--screen:1;transition:none">
<section class="panel" data-screen="map"></section>
<section class="panel" data-screen="today"><div style="height:900px">
<button id="repeat">再记一组</button><button id="undo" style="margin-top:700px">撤销</button></div></section>
<section class="panel" data-screen="week"><input id="offscreen" /></section>
<section class="panel" data-screen="data"></section></div></main></div>'''
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or '/usr/bin/chromium',args=['--no-sandbox'])
    for width in (320,375,430):
        page=browser.new_page(viewport={'width':width,'height':812},is_mobile=True,has_touch=True)
        page.set_content(html);page.add_style_tag(content=css)
        check='''()=>({left:document.querySelector('.page').scrollLeft,today:document.querySelector('[data-screen=today]').getBoundingClientRect().x,
          page:document.querySelector('.page').getBoundingClientRect().x,overflow:getComputedStyle(document.querySelector('.page')).overflow})'''
        initial=page.evaluate(check)
        assert initial['overflow']=='clip' and abs(initial['today']-initial['page'])<1,initial
        page.evaluate("""()=>{
          document.querySelector('.page').scrollLeft=258;
          document.querySelector('#offscreen').focus();
          document.querySelector('#repeat').focus();
          document.querySelector('#undo').focus();
        }""")
        after=page.evaluate(check)
        assert after['left']==0 and abs(after['today']-after['page'])<1,after
        assert page.locator('#undo').evaluate("(node)=>node===document.activeElement")
        assert page.locator('[data-screen=today]').evaluate('(node)=>node.scrollTop')>0
        page.evaluate("document.querySelector('.page').removeAttribute('data-friend-trial')")
        assert page.evaluate(check)['overflow']=='hidden'
        print(f'PASS clipped trial viewport, focus, vertical scroll {width}px')
        page.close()
    browser.close()
