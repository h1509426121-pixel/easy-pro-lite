"""Actual released-mode training workflow, with all external traffic denied.

CHROMIUM_PATH=/path/to/chromium python tests/ux-no-map-training-flow.py
SCREENSHOT_DIR optionally saves screenshots from the actual isolated run.
"""
import json, os
from functools import partial
import re
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[1]
KEY='easy-pro-store-v1'
DAY='2026-12-14'
PAST='2026-12-13'
BENCH='平板杠铃卧推'
BENCH_ID='preset:bench-press'
CURL='哑铃弯举'
CURL_ID='preset:dumbbell-curl'
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(Path(os.environ.get('QA_DIST',ROOT/'dist')).resolve())))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'

def btn(p,label): return p.get_by_role('button',name=label,exact=True)
def sheet(p): return p.locator('.record-set-sheet')
def doc(p): return p.evaluate("(key)=>JSON.parse(localStorage.getItem(key))",KEY)
def count(p): return len(doc(p)['sets'])
def action_picker(p,name):
    p.get_by_role('searchbox',name=re.compile('^搜索动作|^搜索替代动作')).fill(name)
    p.locator('.movement-picker-body').get_by_role('button',name=name,exact=False).first.click()
def save(p,weight,reps,move):
    before=doc(p)
    expect(sheet(p)).to_be_visible()
    sheet(p).get_by_role('spinbutton',name='重量',exact=True).fill(str(weight))
    sheet(p).get_by_role('spinbutton',name='次数',exact=True).fill(str(reps))
    sheet(p).locator('.set-save').click()
    expect(sheet(p)).to_have_count(0)
    after=doc(p)
    assert len(after['sets'])==len(before['sets'])+1
    assert after['sets'][:-1]==before['sets'] and after['plans']==before['plans']
    row=after['sets'][-1]
    assert row['movementId']==move and row['weight']==weight and row['reps']==reps,row
    return row
def plan_row(p): return p.locator('.today-view section.moves article.move').first
def progress(p): return int(plan_row(p).locator('.set-progress-text').inner_text().split('/')[0].strip())
def screenshot(p,name):
    if os.environ.get('SCREENSHOT_DIR'):
        out=Path(os.environ['SCREENSHOT_DIR']);out.mkdir(parents=True,exist_ok=True)
        p.screenshot(path=str(out/name),animations='disabled')

def context(browser,width,theme,day=DAY):
    ctx=browser.new_context(viewport={'width':width,'height':844},color_scheme=theme,is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',service_workers='block')
    external=[];errors=[]
    def route(r):
        if r.request.url.startswith(url):r.continue_()
        else:external.append(r.request.url);r.abort()
    ctx.route('**/*',route)
    p=ctx.new_page();p.on('pageerror',lambda e:errors.append(str(e)));p.set_default_timeout(7500)
    p.clock.install(time=day+'T12:00:00+08:00');p.goto(url)
    expect(btn(p,'添加动作')).to_be_visible()
    expect(p.locator('.today-view h2')).to_have_text('自由训练')
    expect(p.locator('.rest-card')).to_have_count(0)
    return ctx,p,external,errors

def training(browser,width,theme):
    c,p,calls,err=context(browser,width,theme)
    try:
        screenshot(p,f'{width}-{theme}-first.png')
        # First unplanned record does not need login, a plan or location.
        btn(p,'添加动作').click();action_picker(p,BENCH)
        original=save(p,35,8,BENCH_ID)
        assert original['planSlotId'] is None and not original.get('equipmentId') and not str(original.get('loadContext','')).startswith('machine:'),original
        btn(p,BENCH+'，记一组').click()
        expect(sheet(p).get_by_role('spinbutton',name='重量',exact=True)).to_have_value('35')
        expect(sheet(p).get_by_role('spinbutton',name='次数',exact=True)).to_have_value('8')
        save(p,35,7,BENCH_ID)
        p.reload()
        assert count(p)==2
        # Create the actual today plan. The previous same-movement free
        # groups cannot retroactively become plan completion.
        p.get_by_role('tab',name='周计划').click()
        p.locator('.week-day-content').get_by_role('button',name='添加动作',exact=True).click();p.get_by_role('dialog',name='编辑计划').get_by_role('button',name='添加动作',exact=True).click()
        dlg=p.get_by_role('dialog',name='添加动作')
        expect(dlg.get_by_role('button',name=re.compile(BENCH)).first).to_be_visible()
        action_picker(p,BENCH);btn(p,'保存计划').click()
        plan=doc(p)['plans']
        p.get_by_role('tab',name='今日训练').click()
        assert progress(p)==0
        screenshot(p,f'{width}-{theme}-empty-plan-row.png')
        # The name (not +) is now an actionable one-tap recording shortcut.
        plan_row(p).locator('.move-main-unified .move-name').click()
        planned=save(p,40,9,BENCH_ID)
        assert planned['planSlotId'] is not None and progress(p)==1
        # After a real record, the title remains the details toggle.
        plan_row(p).locator('.move-main-unified .move-name').click()
        expect(plan_row(p).locator('.record-list .record').first).to_be_visible()
        plan_row(p).locator('.move-main-unified .move-name').click()
        # A deliberate same-movement free addition remains outside plan.
        btn(p,'选择自由加练动作').click();action_picker(p,BENCH)
        free=save(p,42,6,BENCH_ID)
        assert free['planSlotId'] is None and progress(p)==1
        # A temporary replacement is explicitly assigned to the original
        # slot, never a modification of the source week plan.
        btn(p,'管理').click()
        plan_row(p).get_by_role('button',name=BENCH+'，换动作').click()
        action_picker(p,CURL)
        alternate=save(p,10,12,CURL_ID)
        assert alternate['planSlotId']==planned['planSlotId']
        assert progress(p)==2 and doc(p)['plans']==plan
        p.reload();assert progress(p)==2
        screenshot(p,f'{width}-{theme}-temporary-alternative.png')
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        assert not calls and not err,(calls,err)
        print(f'PASS {width} {theme}: new profile, 2 free sets persisted, plan creation, direct title entry, planned-only progress, temporary substitution with original plan intact',flush=True)
    finally:c.close()

def reuse(browser):
    c,p,calls,errors=context(browser,390,'light',PAST)
    try:
        btn(p,'添加动作').click();action_picker(p,BENCH);prior=save(p,30,10,BENCH_ID)
        btn(p,'添加动作').click();action_picker(p,CURL);save(p,12,8,CURL_ID)
        expect(btn(p,'结束训练')).to_have_count(0)
        p.clock.set_fixed_time(DAY+'T12:00:00+08:00');p.reload()
        expect(btn(p,'复用上次训练动作')).to_be_visible();assert count(p)==2
        btn(p,'复用上次训练动作').click()
        region=p.get_by_role('region',name='上次训练动作')
        expect(region).to_be_visible();expect(region.get_by_role('button',name='记一组')).to_have_count(2)
        screenshot(p,'390-light-prior-reuse-open.png')
        btn(p,'收起上次训练动作').click();expect(region).to_have_count(0);assert count(p)==2
        btn(p,'复用上次训练动作').click()
        region.locator('.row').filter(has_text=BENCH).get_by_role('button',name='记一组').click()
        current=save(p,32,9,BENCH_ID);assert current['day']==DAY and current['planSlotId'] is None
        # Begin historical repair through the existing date sheet. Read the
        # prior actual row, edit same record, then remove through confirmation.
        p.locator('.today-view .day-date').click()
        p.locator('.cal').get_by_role('button',name=re.compile(r'^12月13日')).click()
        prior_row=p.locator('.free-moves article.move').filter(has_text=BENCH)
        prior_row.locator('.move-main-unified .move-name').click()
        prior_row.locator('.record-list .record').first.click()
        sheet(p).get_by_role('spinbutton',name='重量',exact=True).fill('31')
        sheet(p).locator('.set-save').click();expect(sheet(p)).to_have_count(0)
        edited=next(r for r in doc(p)['sets'] if r['id']==prior['id'])
        assert edited['day']==PAST and edited['weight']==31 and count(p)==3
        if not prior_row.locator('.record-list .record').first.is_visible():prior_row.locator('.move-main-unified .move-name').click()
        remove=prior_row.get_by_role('button',name='删除第 1 组')
        remove.click();assert count(p)==3
        remove.click();assert count(p)==2 and not any(r['id']==prior['id'] for r in doc(p)['sets'])
        assert any(r==current for r in doc(p)['sets'])
        p.reload()
        assert count(p)==2
        btn(p,'数据').click();expect(p.locator('.data-summary-card[aria-label="累计训练"]')).to_be_visible()
        assert not calls and not errors,(calls,errors)
        print('PASS multi-day prior reuse opens/closes without writes, historical same-ID edit, confirmation delete, reload and statistics without map',flush=True)
    finally:c.close()
try:
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
        for width,theme in [(320,'dark'),(375,'light'),(390,'dark'),(430,'light')]:training(browser,width,theme)
        reuse(browser)
        browser.close()
finally:server.shutdown();server.server_close()
