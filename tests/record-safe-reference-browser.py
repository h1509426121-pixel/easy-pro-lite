"""Formal-config, real local browser recording. Never touches network or actual user data."""
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
DIST = Path(os.environ.get('RECORD_DIST',ROOT/'dist'))
OUT = Path(os.environ.get('RECORD_SCREENSHOTS','/tmp/easy-training-record-screens'))
OUT.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(DIST)))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
start=datetime(2026,12,27,9,0,tzinfo=timezone(timedelta(hours=8)))
def btn(p,name): return p.get_by_role('button',name=name,exact=True)
def records(p): return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
def sheet(p):return p.locator('.record-set-sheet')
def number(p,label):return sheet(p).get_by_role('spinbutton',name=label,exact=True)
def add(p,name):
    btn(p,'添加动作').click()
    p.get_by_role('searchbox',name='搜索动作，或输入新动作名称').fill(name)
    p.locator('.movement-picker-body').get_by_role('button',name=name,exact=False).first.click()
    expect(sheet(p)).to_be_visible()
def save(p):
    before=len(records(p))
    sheet(p).locator('.set-save').click()
    p.wait_for_function("n=>JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===n",arg=before+1)
    expect(sheet(p)).to_have_count(0)
    return records(p)[-1]
def move_sheet(p,name):
    btn(p,name+'，记一组').click()
    expect(sheet(p)).to_be_visible()
def clean(p,name):
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    assert sheet(p).evaluate('(s)=>s.scrollWidth<=s.clientWidth+1')
    p.screenshot(path=str(OUT/(name+'.png')),animations='disabled')
def begin(b,w,theme):
    c=b.new_context(viewport={'width':w,'height':812},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',color_scheme=theme,service_workers='block')
    calls=[];errors=[]
    def intercept(route):
        if route.request.url.startswith(url):route.continue_()
        else:calls.append(route.request.url);route.abort()
    c.route('**/*',intercept);p=c.new_page()
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.clock.set_fixed_time(start)
    p.set_default_timeout(10000);p.goto(url)
    return c,p,calls,errors
def stale(b,w,theme):
    c,p,calls,errors=begin(b,w,theme)
    try:
        name='坐姿器械推胸'
        add(p,name);number(p,'重量').fill('60');number(p,'次数').fill('10');one=save(p)
        move_sheet(p,name)
        expect(number(p,'重量')).to_have_value('60')
        expect(number(p,'次数')).to_have_value('10')
        number(p,'次数').fill('8');two=save(p)
        assert (two['weight'],two['reps'])==(60,8)
        repeat=btn(p,name+'，再记一组与刚才相同')
        repeat.click();p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===3")
        # Browser double-tap guard: a second click at identical clock time
        # cannot append another set even if its button is still reachable.
        repeat.click()
        assert len(records(p))==3
        three=records(p)[-1]
        assert (three['weight'],three['reps'])==(60,8)
        # Advance time with the previously rendered button still on screen.
        p.clock.set_fixed_time(start+timedelta(hours=4,milliseconds=1))
        repeat.click()
        assert len(records(p))==3, 'stale button saved a wrong new set'
        move_sheet(p,name)
        expect(number(p,'重量')).to_have_value('')
        expect(sheet(p).locator('.ref-readonly')).to_contain_text('器械未确认 · 仅供参考')
        expect(sheet(p).locator('.ref-readonly')).to_contain_text('60 kg 总重 × 8 次')
        expect(sheet(p).locator('.fill-btn')).to_have_count(0)
        clean(p,f'unknown-history-{w}-{theme}')
        number(p,'重量').fill('43');number(p,'次数').fill('9');four=save(p)
        assert (four['weight'],four['reps'])==(43,9)
        assert records(p)[:3]==[one,two,three]
        ids=p.evaluate("Object.values(JSON.parse(localStorage.getItem('easy-pro-device-v1')).friendTrialSessions)[0].active.ids")
        assert ids==[four['id']],ids
        move_sheet(p,name);expect(number(p,'重量')).to_have_value('43')
        expect(number(p,'次数')).to_have_value('9')
        btn(p,'关闭').click();expect(sheet(p)).to_have_count(0)
        assert not calls and not errors,(calls,errors)
        print(f'PASS {w} {theme}: first save, continuing +, rapid double repeat, stale-click guard, readonly unknown machine, separate fresh session',flush=True)
    finally:c.close()
def alignment(b,w,theme):
    c,p,calls,errors=begin(b,w,theme)
    try:
        name='平板杠铃卧推'
        add(p,name);number(p,'重量').fill('40');number(p,'次数').fill('8');one=save(p)
        move_sheet(p,name);number(p,'重量').fill('50');number(p,'次数').fill('6');two=save(p)
        expect(btn(p,'结束训练')).to_have_count(0)
        p.clock.set_fixed_time(start+timedelta(days=1));p.reload()
        # Reopen from ordinary action picker, no machine/map configuration.
        add(p,name)
        expect(number(p,'重量')).to_have_value('40');expect(number(p,'次数')).to_have_value('8')
        expect(sheet(p).locator('.ref-bar')).to_contain_text('上次第 1 组')
        number(p,'重量').fill('42.5');number(p,'次数').fill('9');three=save(p)
        move_sheet(p,name);expect(number(p,'重量')).to_have_value('42.5');expect(number(p,'次数')).to_have_value('9')
        expect(sheet(p).locator('.ref-bar')).to_contain_text('上次第 2 组')
        expect(sheet(p).locator('.ref-bar')).to_contain_text('50 kg × 6 次')
        clean(p,f'previous-n-{w}-{theme}')
        assert records(p)[:2]==[one,two] and three['loadContext']=='standard-free-weight'
        assert not calls and not errors,(calls,errors)
        print(f'PASS {w} {theme}: confirmed free weights, prior N=1/2, continued values use latest active group without erasing prior-N reference',flush=True)
    finally:c.close()
def clock_rollback(b):
    c,p,calls,errors=begin(b,390,'dark')
    try:
        name='坐姿器械推胸'
        add(p,name);number(p,'重量').fill('60');number(p,'次数').fill('10');one=save(p)
        repeat=btn(p,name+'，再记一组与刚才相同')
        expect(repeat).to_be_visible()
        # User/device clock moves backwards by an hour in the same calendar day.
        p.clock.set_fixed_time(start-timedelta(hours=1))
        repeat.click()
        assert records(p)==[one], 'future timestamp must not auto-record a set'
        move_sheet(p,name);expect(number(p,'重量')).to_have_value('')
        number(p,'重量').fill('47');number(p,'次数').fill('9');two=save(p)
        assert records(p)==[one,two]
        ids=p.evaluate("Object.values(JSON.parse(localStorage.getItem('easy-pro-device-v1')).friendTrialSessions)[0].active.ids")
        assert ids==[two['id']],ids
        assert not calls and not errors,(calls,errors)
        print('PASS same-day clock rollback: no phantom repeat, fresh manual record, original bytes intact',flush=True)
    finally:c.close()
try:
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--no-sandbox','--disable-dev-shm-usage'])
        if os.environ.get('CLOCK_ROLLBACK_ONLY')!='1':
            for w,theme in [(320,'light'),(375,'dark'),(390,'light'),(430,'dark')]:
                stale(b,w,theme)
                alignment(b,w,theme)
        clock_rollback(b)
        b.close()
finally:
    server.shutdown();server.server_close()
