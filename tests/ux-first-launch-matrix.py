"""Real built UI acceptance: nickname-only first launch + old pair compatibility.
Run after feature-enabled npm run build; all non-loopback requests are blocked.
"""
import json
import uuid
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from os import environ
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import DB_KEY, legacy_document, seed_legacy

MARKER = 'easy-pro-lite-v3-guest-origin-v1'
CLOUD = 'easy-pro-cloud-v1'
NICK = '同名朋友'
# Match the native bridge protocol without depending on the Android signing key.
BRIDGE = """window.readyScreens=[];window.EasyProShell={markReady(){
  window.readyScreens.push(document.querySelector('#root h1, #root h2')?.textContent||'')},
  setCanCloseLayer(){},setTheme(){}};"""

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*_): pass

root = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'dist')))
Thread(target=server.serve_forever,daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/'

def new_page(browser,width,theme,legacy=False):
    ctx = browser.new_context(viewport={'width':width,'height':780},color_scheme=theme,
                              is_mobile=True,has_touch=True,device_scale_factor=1, service_workers='block')
    ctx.add_init_script(BRIDGE)
    calls=[]; errors=[]
    def route(r):
        if r.request.url.startswith(url): r.continue_()
        else: calls.append(r.request.url); r.abort()
    ctx.route('**/*',route)
    p=ctx.new_page();p.set_default_timeout(5000)
    p.on('pageerror',lambda e:errors.append(str(e)))
    return ctx,p,calls,errors

def no_remote(calls):
    # Asset requests are loopback; this catches all unwanted external routes,
    # not merely auth or particular sync RPC names.
    assert not calls, f'Unexpected remote requests: {calls}'

def fresh(browser,width,theme):
    ctx,p,calls,errors=new_page(browser,width,theme)
    try:
        p.goto(url)
        heading=p.get_by_role('heading',name='怎么称呼你？')
        expect(heading).to_be_visible()
        p.wait_for_function("window.readyScreens.includes('怎么称呼你？')")
        assert p.evaluate("localStorage.getItem('easy-pro-store-v1')===null")
        assert p.evaluate("localStorage.getItem('easy-pro-lite-v3-guest-origin-v1')===null")
        nick=p.get_by_label('昵称',exact=True)
        start=p.get_by_role('button',name='开始使用',exact=True)
        start.click();expect(p.get_by_role('alert')).to_contain_text('请输入昵称')
        assert p.evaluate("localStorage.getItem('easy-pro-store-v1')===null")
        nick.fill('  ');start.click();expect(p.get_by_role('alert')).to_contain_text('请输入昵称')
        assert p.evaluate("localStorage.getItem('easy-pro-store-v1')===null")
        nick.fill(NICK);expect(start).to_be_enabled()
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        no_remote(calls)
        expect(p.get_by_role('button',name='恢复已有记录')).to_be_visible()
        first_style=p.locator('.welcome-brand').evaluate("(e)=>[getComputedStyle(e).fontFamily,getComputedStyle(e).fontSize,e.getBoundingClientRect().x,e.getBoundingClientRect().y]")
        start.click()
        expect(p.get_by_role('heading',name='如何开始训练？')).to_be_visible()
        second_style=p.locator('.welcome-brand').evaluate("(e)=>[getComputedStyle(e).fontFamily,getComputedStyle(e).fontSize,e.getBoundingClientRect().x,e.getBoundingClientRect().y]")
        assert first_style == second_style,(first_style,second_style)
        expect(p.get_by_text('默认每周向维护者发送本设备',exact=False)).to_have_count(0)
        expect(p.get_by_role('button',name='恢复已有记录')).to_have_count(0)
        expect(p.get_by_role('button',name='返回修改昵称')).to_be_visible()
        expect(p.get_by_role('button',name='建立训练计划',exact=True)).to_be_visible()
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        p.set_viewport_size({'width':width,'height':340})
        p.get_by_role('button',name='自由训练',exact=True).scroll_into_view_if_needed()
        expect(p.get_by_role('button',name='自由训练',exact=True)).to_be_in_viewport()
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        p.set_viewport_size({'width':width,'height':780})
        assert p.evaluate("localStorage.getItem('easy-pro-store-v1')===null")
        p.get_by_role('button',name='自由训练',exact=True).click()
        expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
        p.wait_for_function("Boolean(localStorage.getItem('easy-pro-store-v1'))")
        doc=p.evaluate('k=>JSON.parse(localStorage.getItem(k))',DB_KEY)
        assert len(doc['profiles'])==1 and doc['profiles'][0]['name']==NICK
        pid=doc['profiles'][0]['id'];uuid.UUID(pid)
        assert doc['profiles'][0]['gymMode']=='generic'
        marker=p.evaluate('k=>JSON.parse(localStorage.getItem(k))',MARKER)
        assert marker=={'format':'easy-pro-lite-v3-never-shared','profileId':pid}
        assert doc['sets']==[]
        assert p.evaluate("!JSON.parse(localStorage.getItem('easy-pro-cloud-v1')||'{}').roomKey")
        expect(p.locator('.switch-pill')).to_have_count(0)
        # The map must not be assumed or required for recording. Click it only
        # for this test to verify the neutral screen; do not opt into mapped gym.
        p.get_by_role('button',name='地图',exact=True).click()
        expect(p.get_by_role('heading',name='健身房地图')).to_be_visible()
        expect(p.get_by_role('button',name='启用这份地图')).to_be_visible()
        expect(p.get_by_role('searchbox',name='搜索器械')).to_have_count(0)
        p.get_by_role('button',name='训练',exact=True).click()
        # Entire fresh user path: free exercise without station, save, restart.
        p.get_by_role('button',name='开始训练',exact=True).click()
        p.get_by_role('searchbox',name='搜索动作，或输入新动作名称',exact=True).fill('哑铃弯举')
        p.get_by_role('button',name='哑铃弯举',exact=False).first.click()
        p.get_by_role('spinbutton',name='次数').fill('9')
        p.locator('.set-save').click()
        p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===1")
        saved=p.evaluate('k=>JSON.parse(localStorage.getItem(k)).sets[0]',DB_KEY)
        assert saved['profileId']==pid and saved['reps']==9 and saved.get('equipmentId','')==''
        p.reload();expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
        expect(heading).to_have_count(0)
        restored=p.evaluate('k=>JSON.parse(localStorage.getItem(k))',DB_KEY)
        assert restored['profiles'][0]['id']==pid and restored['sets']==[saved]
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        no_remote(calls);assert not errors,errors
        return pid
    finally: ctx.close()

def legacy(browser,width,theme):
    ctx,p,calls,errors=new_page(browser,width,theme)
    try:
        doc=legacy_document('甲');doc['profiles'].append({'id':'synthetic-legacy-b','name':'乙'})
        doc['plans'].append({**doc['plans'][0], 'id':'scheme:default:synthetic-legacy-b','profileId':'synthetic-legacy-b'})
        doc['sets']=[{'id':'legacy-record-a','createdAt':'2026-12-23T08:00:00.000Z','updatedAt':'2026-12-23T08:00:00.000Z','profileId':doc['profiles'][0]['id'],'day':'2026-12-23','movementId':'preset:machine-curl','movementName':'器械弯举','equipmentId':'eq-07','mode':'total','weight':17,'reps':8,'perSide':False,'note':'早期合成记录'}]
        seed_legacy(p,doc)
        p.goto(url)
        a=p.get_by_role('button',name='切换训练人，当前：甲',exact=True)
        expect(a).to_be_visible()
        p.wait_for_function('window.readyScreens.length>0')
        expect(p.get_by_role('heading',name='怎么称呼你？')).to_have_count(0)
        before=p.evaluate('k=>localStorage.getItem(k)',DB_KEY)
        assert json.loads(before)==doc
        a.click();expect(p.get_by_role('button',name='切换训练人，当前：乙',exact=True)).to_be_visible()
        expect(p.get_by_role('dialog')).to_have_count(0)
        p.get_by_role('button',name='切换训练人，当前：乙',exact=True).click();expect(a).to_be_visible()
        expect(p.get_by_role('dialog')).to_have_count(0)
        assert p.evaluate('k=>localStorage.getItem(k)',DB_KEY)==before
        assert p.evaluate('k=>localStorage.getItem(k)',MARKER) is None
        p.reload();expect(a).to_be_visible()
        assert p.evaluate('k=>localStorage.getItem(k)',DB_KEY)==before
        no_remote(calls);assert not errors,errors
    finally: ctx.close()

try:
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
        ids=[]
        for width in [320,375,430]:
            for theme in ['light','dark']:
                ids.append(fresh(browser,width,theme))
                legacy(browser,width,theme)
                print(f'PASS first-time {width} {theme}; genuine 1.0.49 synthetic pair unchanged',flush=True)
        assert len(ids)==len(set(ids)), 'identical nicknames must never share an ID'
        browser.close()
    print('PASS six fresh contexts and six legacy contexts; same-name isolation, no external requests, bridge-ready, mobile layout, own training persisted',flush=True)
finally: server.shutdown();server.server_close()
