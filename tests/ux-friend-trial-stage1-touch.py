"""Mobile size/theme Stage 1 touch matrix; uses only synthetic fixture requests."""
import sys,importlib.util
from pathlib import Path
from os import environ
from playwright.sync_api import sync_playwright,expect
sys.path.insert(0,str(Path(__file__).resolve().parent))
spec=importlib.util.spec_from_file_location("qa",str(Path(__file__).with_name("ux-friend-trial-stage1.py")))
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
folder=qa.screens/'matrix';folder.mkdir(exist_ok=True)
def align(p,screen):
    p.wait_for_function('screen=>{const a=document.querySelector(".page"),b=document.querySelector("[data-screen="+screen+"]");return a.scrollLeft===0&&Math.abs(a.getBoundingClientRect().x-b.getBoundingClientRect().x)<1}',arg=screen,timeout=3000)
def swipe(ctx,p,start,end):
    s=ctx.new_cdp_session(p);x,y=start
    s.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
    for i in range(1,9):
        q=i/8
        s.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':round(x+(end[0]-x)*q),'y':round(y+(end[1]-y)*q)}]})
        p.wait_for_timeout(20)
    s.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
    s.detach()
try:
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
        for width in [320,375,430]:
            for theme in ['light','dark']:
                c,p=qa.ctx_page(b,width,theme)
                try:
                    p.goto(qa.URL);expect(qa.btn(p,'添加动作')).to_be_visible();align(p,'today')
                    p.screenshot(path=str(folder/f'{width}-{theme}-first.png'),animations='disabled')
                    swipe(c,p,(width-50,650),(50,650))
                    expect(p.get_by_role('tab',name='周计划',exact=True)).to_have_attribute('aria-selected','true');align(p,'week')
                    swipe(c,p,(50,650),(width-50,650))
                    expect(p.get_by_role('tab',name='今日训练',exact=True)).to_have_attribute('aria-selected','true');align(p,'today')
                    qa.btn(p,'添加动作').tap()
                    p.get_by_role('searchbox',name='搜索动作，或输入新动作名称').fill('平板杠铃卧推')
                    p.locator('.movement-picker-body').get_by_role('button',name='平板杠铃卧推',exact=False).first.tap()
                    p.get_by_role('spinbutton',name='重量',exact=True).fill('20')
                    p.get_by_role('spinbutton',name='次数',exact=True).fill('10')
                    p.set_viewport_size({'width':width,'height':480})
                    p.wait_for_function('()=>{const r=document.querySelector(".set-save").getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.height>=44}',timeout=3000)
                    p.screenshot(path=str(folder/f'{width}-{theme}-short.png'),animations='disabled')
                    p.locator('.set-save').tap();qa.wait_count(p,1)
                    p.set_viewport_size({'width':width,'height':780});align(p,'today')
                    qa.continue_group(p,'平板杠铃卧推',tap=True)
                    qa.wait_count(p,2);align(p,'today')
                    qa.btn(p,'撤销').tap();qa.wait_count(p,1);align(p,'today')
                    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
                    assert not qa.f['calls'] and not qa.f['page_errors'] and not qa.f['unknown']
                    p.screenshot(path=str(folder/f'{width}-{theme}-recorded.png'),animations='disabled')
                    print(f'PASS {width} {theme}: shared action picker, CDP touch swipes, short viewport save, touch repeat/undo',flush=True)
                finally:c.close()
        b.close()
finally:qa.f['server'].shutdown();qa.f['server'].server_close()
