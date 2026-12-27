"""First-use search and record path on disposable static build; no production traffic."""
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from os import environ
from playwright.sync_api import sync_playwright,expect
from datetime import datetime,timezone
ROOT=Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT/'dist')))
Thread(target=server.serve_forever,daemon=True).start()
URL=f'http://127.0.0.1:{server.server_port}/'
OUT=Path(environ.get('FIRST_USE_SCREENSHOTS','/tmp/first-evidence'));OUT.mkdir(exist_ok=True)
def btn(p,name):return p.get_by_role('button',name=name,exact=True)
def records(p):return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
def snap(p,name):
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    p.screenshot(path=str(OUT/(name+'.png')),animations='disabled')
def wait_count(p,count):p.wait_for_function("n=>JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===n",arg=count)
try:
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=environ['CHROMIUM_PATH'],args=['--no-sandbox','--disable-dev-shm-usage'])
        for width,theme in [(320,'light'),(375,'light'),(390,'dark'),(430,'dark')]:
            c=b.new_context(viewport={'width':width,'height':812},has_touch=True,is_mobile=True,color_scheme=theme,timezone_id='Asia/Shanghai',service_workers='block')
            p=c.new_page();calls=[];errors=[]
            c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(URL) else (calls.append(r.request.url),r.abort()))
            p.on('pageerror',lambda e:errors.append(str(e)))
            p.clock.set_fixed_time(datetime(2026,12,27,8,0,tzinfo=timezone.utc))
            p.goto(URL);expect(btn(p,'查找动作')).to_be_visible();assert not records(p)
            suffix=f'{width}-{theme}'
            snap(p,suffix+'-01-first')
            btn(p,'查找动作').tap()
            search=p.get_by_role('searchbox')
            search.fill('哑铃卧推')
            expect(p.locator('.movement-picker-body').get_by_role('button',name='平板哑铃卧推',exact=True)).to_be_visible()
            expect(p.locator('.sheet-foot .btn-primary')).to_have_count(0)
            expect(p.locator('.sheet-foot .text-btn')).to_contain_text('没有合适的动作')
            snap(p,suffix+'-02-search')
            btn(p,'腿部').tap()
            expect(btn(p,'查看全部匹配动作')).to_be_visible()
            btn(p,'查看全部匹配动作').tap()
            expect(p.locator('.movement-picker-body').get_by_role('button',name='平板哑铃卧推',exact=True)).to_be_visible()
            search.fill('夹胸机');expect(p.locator('.movement-picker-body').get_by_role('button',name='器械夹胸',exact=True)).to_be_visible()
            search.fill('专属弹力带坐姿练法')
            expect(p.locator('.sheet-foot .btn-primary')).to_contain_text('新增并选择')
            expect(p.get_by_text('没有找到匹配动作',exact=True)).to_be_visible()
            snap(p,suffix+'-03-no-result')
            p.locator('.sheet-foot .btn-primary').tap()
            expect(p.locator('.stage1-set-sheet')).to_be_visible()
            expect(p.locator('.stage1-set-sheet').get_by_text('专属弹力带坐姿练法',exact=True)).to_be_visible()
            assert not records(p)
            assert p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).movements.some(m=>m.name==='专属弹力带坐姿练法')")
            p.locator('.stage1-set-sheet').get_by_role('button',name='关闭',exact=True).tap()
            btn(p,'查找动作').tap()
            search=p.get_by_role('searchbox')
            search.fill('杠铃卧推');expect(p.locator('.sheet-foot .picker-create')).to_have_count(0)
            search.fill('哑铃卧推')
            p.locator('.movement-picker-body').get_by_role('button',name='平板哑铃卧推',exact=True).tap()
            sheet=p.locator('.stage1-set-sheet');weight=sheet.get_by_role('spinbutton',name='重量');reps=sheet.get_by_role('spinbutton',name='次数')
            expect(weight).to_have_value('');expect(reps).to_have_value('12');expect(weight).to_have_attribute('inputmode','decimal');expect(reps).to_have_attribute('inputmode','numeric')
            snap(p,suffix+'-04-first-set')
            weight.fill('10');reps.fill('8')
            p.set_viewport_size({'width':width,'height':480})
            expect(sheet.locator('.set-save')).to_be_visible()
            assert p.evaluate("()=>{const r=document.querySelector('.set-save').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1}")
            sheet.locator('.set-save').tap();wait_count(p,1)
            p.set_viewport_size({'width':width,'height':812})
            snap(p,suffix+'-05-recorded')
            assert [(r['weight'],r['reps']) for r in records(p)]==[(10,8)]
            btn(p,'平板哑铃卧推，再记一组与刚才相同').tap();wait_count(p,2)
            snap(p,suffix+'-06-repeat')
            saved=records(p)
            p.close();p=c.new_page();p.goto(URL);wait_count(p,2);assert records(p)==saved
            expect(p.get_by_text('上次训练还没结束',exact=True)).to_have_count(0)
            # Ending doesn't interrupt a new friend with an account prompt.
            btn(p,'结束训练').tap();expect(p.get_by_text('注册后换手机也不丢',exact=True)).to_have_count(0)
            assert records(p)==saved and not calls and not errors,(calls,errors)
            snap(p,suffix+'-07-finished')
            print(f'PASS {suffix}: fresh home, fuzzy and slang search, filter recovery, custom action path, blank first weight, numeric keyboard hints, reduced viewport save, repeat, close and reopen, no signup interruption',flush=True)
            c.close()
        b.close()
finally:server.shutdown();server.server_close()
