"""Longitudinal new-user training through the real release UI, never visiting a map.
Run with a local official-mode `npm run build` then:
  CHROMIUM_PATH=/path/to/chromium python tests/ux-training-longterm-browser.py
Only synthetic loopback data; every non-loopback browser request is aborted.
"""
from record_continue import continue_group
import json, os
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
DIST = Path(os.environ.get('LONGTERM_DIST', ROOT/'dist')).resolve()
OUT = Path(os.environ.get('LONGTERM_OUT', '/tmp/easy-training-longterm-evidence'))
OUT.mkdir(parents=True, exist_ok=True)
KEY = 'easy-pro-store-v1'
DAYS = ['2026-12-01', '2026-12-03', '2026-12-08']

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*_): pass
    def end_headers(self):
        self.send_header('Cache-Control','no-store')
        super().end_headers()

server = ThreadingHTTPServer(('127.0.0.1',0), partial(Quiet, directory=str(DIST)))
Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/'

def btn(page,name): return page.get_by_role('button',name=name,exact=True)
def doc(page): return json.loads(page.evaluate(f"localStorage.getItem('{KEY}')"))
def sheet(page): return page.get_by_role('dialog',name='记组')
def field(page,name): return sheet(page).get_by_role('spinbutton',name=name,exact=True)
def screen(page,label):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'horizontal overflow'
    page.screenshot(path=str(OUT/f'{label}.png'), animations='disabled')

def begin(page,day,reload=False):
    page.clock.set_fixed_time(day+'T12:00:00+08:00')
    if reload: page.reload()
    else: page.goto(url)
    expect(btn(page,'设置')).to_be_visible()
    expect(page.locator('[data-screen=today]')).to_have_attribute('aria-hidden','false')
    assert not page.get_by_role('textbox',name='密码').count()

def pick(page,name):
    entry=btn(page,'添加动作').or_(btn(page,'选择自由加练动作'))
    expect(entry).to_be_visible()
    entry.click()
    picker=page.get_by_role('dialog',name='选择动作').or_(page.get_by_role('dialog',name='选择自由加练动作'))
    expect(picker).to_be_visible()
    picker.get_by_role('searchbox').fill(name)
    picker.get_by_role('button',name=name,exact=False).first.click()
    expect(sheet(page)).to_be_visible()

def check_reference(page, ordinal):
    expect(sheet(page).locator('.ref-bar')).to_contain_text(f'上次第 {ordinal} 组')

def save(page,weight,reps,**fields):
    before=doc(page)
    if weight is not None: field(page,'重量').fill(str(weight))
    field(page,'次数').fill(str(reps))
    sheet(page).locator('.set-save').click()
    expect(sheet(page)).to_have_count(0)
    after=doc(page)
    assert after['sets'][:-1] == before['sets'], 'previous history overwritten'
    assert len(after['sets']) == len(before['sets'])+1
    assert after['plans']==before['plans'], 'free session modified plan'
    row=after['sets'][-1]
    expected={'weight':weight,'reps':reps,'planIntentVersion':1,'planSlotId':None, **fields}
    for k,v in expected.items(): assert row.get(k)==v,(k,row)
    return row

def end(page):
    expect(btn(page,'结束训练')).to_have_count(0)

def longterm(browser, width, theme):
    c=browser.new_context(viewport={'width':width,'height':800},device_scale_factor=1,is_mobile=True,has_touch=True,color_scheme=theme,service_workers='block',timezone_id='Asia/Shanghai')
    p=c.new_page();p.set_default_timeout(6500)
    remote=[];errors=[]
    def route(r):
        if r.request.url.startswith(url): r.continue_()
        else: remote.append(r.request.url);r.abort()
    c.route('**/*',route);p.on('pageerror',lambda e:errors.append(str(e)))
    try:
        begin(p,DAYS[0]);original=doc(p);pid=original['profiles'][0]['id']
        assert len(original['profiles'])==1 and not original['sets'] and not original['profiles'][0].get('gymMap')
        screen(p,f'{width}-{theme}-01-first')
        pick(p,'哑铃弯举')
        expect(sheet(p).locator('.metric-unit').filter(has_text='每只')).to_be_visible()
        first=save(p,10,8,movementId='preset:dumbbell-curl',mode='dumbbell',profileId=pid,day=DAYS[0])
        btn(p,'哑铃弯举，记一组').click()
        expect(field(p,'重量')).to_have_value('10');expect(field(p,'次数')).to_have_value('8')
        second=save(p,12.5,6,movementId='preset:dumbbell-curl',mode='dumbbell',profileId=pid,day=DAYS[0])
        pick(p,'倒蹬')
        if sheet(p).locator('.metric-unit').filter(has_text='总重').count()==0:
            sheet(p).locator('.more-options summary').click();btn(p,'计重方式').click();btn(p,'重量').click()
        machine=save(p,20,10,movementId='preset:leg-press',mode='total',profileId=pid,day=DAYS[0])
        assert not machine.get('equipmentId') and not machine.get('loadContext')
        end(p)
        history=doc(p)['sets'];assert history==[first,second,machine]
        begin(p,DAYS[1],reload=True)
        expect(btn(p,'复用上次训练动作')).to_be_visible();btn(p,'复用上次训练动作').click()
        reuse=p.get_by_role('region',name='上次训练动作')
        expect(reuse).to_be_visible();expect(reuse).to_contain_text('哑铃弯举');expect(reuse).to_contain_text('倒蹬')
        assert doc(p)['sets']==history,'reuse is not a training record'
        screen(p,f'{width}-{theme}-02-reuse')
        reuse.locator('.row').filter(has_text='哑铃弯举').get_by_role('button',name='记一组').click()
        expect(sheet(p)).to_be_visible();check_reference(p,1)
        expect(field(p,'重量')).to_have_value('10');expect(field(p,'次数')).to_have_value('8')
        third=save(p,12.5,8,movementId='preset:dumbbell-curl',mode='dumbbell',profileId=pid,day=DAYS[1])
        btn(p,'哑铃弯举，记一组').click();expect(sheet(p)).to_be_visible();check_reference(p,2)
        # Current-session last actual set wins prefill, but the prior Nth
        # set still appears separately as a historical reference.
        expect(field(p,'重量')).to_have_value('12.5');expect(field(p,'次数')).to_have_value('8')
        expect(sheet(p).locator('.ref-bar')).to_contain_text('12.5');expect(sheet(p).locator('.ref-bar')).to_contain_text('6')
        screen(p,f'{width}-{theme}-03-reference')
        fourth=save(p,12.5,8,movementId='preset:dumbbell-curl',mode='dumbbell',profileId=pid,day=DAYS[1])
        before=doc(p)['sets'];continue_group(p,'哑铃弯举')
        expect(btn(p,'撤销')).to_be_visible();assert len(doc(p)['sets'])==len(before)+1
        btn(p,'撤销').click();assert doc(p)['sets']==before
        pick(p,'倒蹬')
        if sheet(p).locator('.metric-unit').filter(has_text='总重').count()==0:
            sheet(p).locator('.more-options summary').click();btn(p,'计重方式').click();btn(p,'重量').click()
        expect(field(p,'重量')).to_have_value('')
        # An unknown fixed machine on another day must not auto-fill weight,
        # accidentally show it as comparable, or offer a one-tap copy.
        expect(sheet(p).locator('.fill-btn')).to_have_count(0)
        c.set_offline(True)
        fifth=save(p,120,10,movementId='preset:leg-press',mode='total',profileId=pid,day=DAYS[1])
        assert not fifth.get('equipmentId') and not fifth.get('loadContext')
        c.set_offline(False);p.reload();expect(btn(p,'设置')).to_be_visible()
        assert doc(p)['sets']==[first,second,machine,third,fourth,fifth]
        btn(p,'数据').click();total=p.locator('.data-summary-card[aria-label="累计训练"]')
        expect(total.locator('.data-summary-value')).to_have_text('2天')
        expect(total.locator('.data-summary-meta')).to_contain_text('6 组')
        growth=p.locator('.data-growth-list');expect(growth).to_contain_text('哑铃弯举');expect(growth).not_to_contain_text('倒蹬')
        btn(p,'训练历史').click();h=p.get_by_role('dialog',name='训练历史')
        expect(h.locator('button.record')).to_have_count(6)
        screen(p,f'{width}-{theme}-04-history')
        h.get_by_role('button',name='关闭').click();btn(p,'训练').click();end(p)
        begin(p,DAYS[2],reload=True)
        pick(p,'哑铃弯举');check_reference(p,1)
        expect(field(p,'重量')).to_have_value('12.5');expect(field(p,'次数')).to_have_value('8')
        btn(p,'关闭').click();assert doc(p)['sets']==[first,second,machine,third,fourth,fifth],'unsaved form counted'
        assert not doc(p)['profiles'][0].get('gymMap')
        assert doc(p)['plans']==original['plans']
        assert not remote and not errors,(remote,errors)
        print(f'PASS {width} {theme}: new user, 3 dates, no map/no plan, successive groups, repeat+undo, Nth historical reference, unknown machine, offline save/reload, real growth/history, no writes from unsaved form',flush=True)
    finally:c.close()

try:
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
        for width in map(int,os.environ.get('LONGTERM_WIDTHS','320,375,390,430').split(',')):
            for theme in os.environ.get('LONGTERM_THEMES','light,dark').split(','):
                longterm(b,width,theme)
        b.close()
finally:server.shutdown();server.server_close()
