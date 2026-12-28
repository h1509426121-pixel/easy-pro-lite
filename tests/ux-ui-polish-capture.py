"""Capture the built application, using isolated synthetic data and no remote requests.

Run the same file against both artifacts. This suite intentionally does not create
a live user. A fresh local profile covers the common record UI; the separate
ux-account-sync-v4-browser.py suite covers signed-in V4 with the local mock.
"""
import argparse, hashlib, json, os, re, sys
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import DB_KEY, legacy_document, seed_legacy

ROOT=Path(__file__).resolve().parents[1]
MATRIX=[(320,640),(360,800),(375,812),(430,880)]
DAY='2026-12-14' # Monday
args=argparse.ArgumentParser()
args.add_argument('--dist',type=Path,default=ROOT/'dist');args.add_argument('--out',type=Path,required=True)
args.add_argument('--stage',choices=['before','after'],required=True);args.add_argument('--width',type=int,action='append')
args.add_argument('--theme',choices=['light','dark'],action='append');args.add_argument('--flows',default='free,plan,pair,large')
a=args.parse_args(); dist=a.dist.resolve(); out=a.out.resolve();out.mkdir(parents=True,exist_ok=True)
assert (dist/'manifest-ota.json').is_file(), 'build first'
meta={'stage':a.stage,'build':json.loads((dist/'manifest-ota.json').read_text()).get('version'),
      'timezone':'Asia/Shanghai','physical_android':False,'manifestSha256':hashlib.sha256((dist/'manifest-ota.json').read_bytes()).hexdigest(),'results':[],'failures':[]}
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)));Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}/'
def write_manifest(): (out/'measurements.json').write_text(json.dumps(meta,ensure_ascii=False,indent=2))
def read(p): return p.evaluate('k=>JSON.parse(localStorage.getItem(k))',DB_KEY)
def b(p,s):return p.get_by_role('button',name=s,exact=True)
def root_page(p): return p.locator('[data-screen]:not([aria-hidden=true])')
def wait(p):
    p.evaluate('document.fonts.ready');p.wait_for_timeout(270)
def click(p,s): b(p,s).click()
def back(p):
    # The DOM history event is exercised by Chromium, not a native OS callback.
    p.evaluate('history.back()'); wait(p)
def form(p):
    weight=p.get_by_role('spinbutton',name='重量',exact=True)
    expect(weight).to_be_visible();return weight
def seed_large(p):
    d=legacy_document('何');d['profiles'].append({'id':'synthetic-other','name':'玉'})
    d['plans'].append({**d['plans'][0],'profileId':'synthetic-other','id':'scheme:default:synthetic-other'})
    d['sets']=[{'id':f'qa-synthetic-{i}','profileId':d['profiles'][0]['id'],'day':f'2026-12-{i%14+1:02d}',
        'createdAt':'2026-12-14T08:00:00.000Z','updatedAt':'2026-12-14T08:00:00.000Z','movementId':'preset:leg-press',
        'movementName':'倒蹬','equipmentId':'eq-07','mode':'total','weight':40+i%8,'reps':12,'perSide':False,'note':''} for i in range(1000)]
    seed_legacy(p,d);return d
@contextmanager
def context(browser,w,h,theme,name):
    ctx=browser.new_context(viewport={'width':w,'height':h},is_mobile=True,has_touch=True,device_scale_factor=1,
        color_scheme=theme,timezone_id='Asia/Shanghai',locale='zh-CN',service_workers='block',reduced_motion='reduce')
    remote=[];errors=[]
    def route(r):
        if r.request.url.startswith(base):r.continue_()
        else:
            remote.append(r.request.url.split('?')[0]);r.abort()
    ctx.route('**/*',route);p=ctx.new_page();p.set_default_timeout(5500)
    p.on('pageerror',lambda e: errors.append(str(e)));p.clock.set_fixed_time(DAY+'T12:00:00+08:00')
    try:
        yield p
        assert not remote, 'unexpected remote request (blocked): '+str(remote)
        assert not errors, str(errors)
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'), 'document overflow'
    except Exception:
        p.screenshot(path=str(out/f'FAIL-{name}-{w}-{theme}.png'),timeout=3000)
        raise
    finally:ctx.close()
def capture(p,name,w,theme):
    wait(p);metrics=p.evaluate("""() => {
      const seen=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&r.left>=-1&&r.right<=innerWidth+1&&!e.closest('[aria-hidden=true],[inert]')};
      const nodes=[...document.querySelectorAll('button,input,.move-name,.move-last,.set-progress,.t-title,.list-title,.entry-row,.chip')].filter(seen);
      return {viewport:[innerWidth,innerHeight],scrollWidth:document.documentElement.scrollWidth,
        theme:document.documentElement.dataset.theme,controls:nodes.slice(0,65).map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {
        label:(e.getAttribute('aria-label')||e.innerText||e.getAttribute('placeholder')||'').trim().slice(0,40),cls:e.className,
        width:+r.width.toFixed(1),height:+r.height.toFixed(1),x:+r.x.toFixed(1),y:+r.y.toFixed(1),font:s.fontSize,line:s.lineHeight,
        textOverflow:e.clientWidth>0&&e.scrollWidth>e.clientWidth+1}})}
    }""")
    assert metrics['scrollWidth']<=metrics['viewport'][0]+1,(name,metrics['scrollWidth'])
    filename=f'{name}-{w}-{theme}.png'
    p.screenshot(path=str(out/filename),animations='disabled',timeout=8000)
    meta['results'].append({'file':filename,**metrics});write_manifest()
def growth_empty(p):
    # User override: preserve the existing 72px mascot and exactly the original
    # empty-state sentence; no extra guidance or variant for saved/pending rows.
    area=p.locator('.data-growth-card');expect(area).to_be_visible()
    mascot=area.locator('.mascot-empty');expect(mascot.locator('img')).to_have_attribute('src','./icons/mascot-empty.png')
    expect(area.locator('.empty-state')).to_have_text('还没有新纪录')
    bounds=mascot.bounding_box()
    assert bounds and abs(bounds['width']-72)<0.1 and abs(bounds['height']-72)<0.1,bounds

def begin(p,plan):
    p.goto(base);expect(p.get_by_label('昵称',exact=True)).to_be_visible();p.get_by_label('昵称',exact=True).fill('小林')
    click(p,'开始使用');click(p,'建立训练计划' if plan else '自由训练')
def free(browser,w,h,th):
    with context(browser,w,h,th,'free') as p:
        p.goto(base);expect(p.get_by_label('昵称',exact=True)).to_be_visible()
        capture(p,'01-welcome',w,th);p.get_by_label('昵称',exact=True).fill('小林');click(p,'开始使用')
        capture(p,'02-choice',w,th);click(p,'自由训练');expect(b(p,'开始训练')).to_be_visible()
        capture(p,'03-free-home',w,th);click(p,'开始训练')
        search=p.get_by_role('dialog').last.locator('input').first;expect(search).to_be_visible()
        if a.stage=='after':
            picker=p.get_by_role('dialog',name='选择动作')
            expect(picker.get_by_role('heading',name='选择动作')).to_have_count(0)
            expect(picker.get_by_role('button',name='关闭')).to_be_visible()
            parts=picker.locator('.picker-parts-rail')
            sizes=parts.locator('button').evaluate_all('''els=>els.map(e=>{const r=e.getBoundingClientRect(),p=e.parentElement.getBoundingClientRect();return {label:e.innerText,w:r.width,h:r.height,left:r.left,right:r.right,min:p.left,max:p.right,textFits:e.scrollWidth<=e.clientWidth+1}})''')
            assert len(sizes)==8 and all(x['w']>=43.9 and x['h']>=43.9 and x['left']>=x['min']-1 and x['right']<=x['max']+1 and x['textFits'] for x in sizes),sizes
            assert parts.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            parts.get_by_role('button',name='腿部').click()
            expect(parts.get_by_role('button',name='腿部')).to_have_attribute('aria-pressed','true')
            parts.get_by_role('button',name='全部').click()
            expect(parts.get_by_role('button',name='全部')).to_have_attribute('aria-pressed','true')
        capture(p,'04-movement-picker',w,th)
        rail=p.locator('.chips--parts').last
        if rail.count() and rail.is_visible():
            rail.evaluate('e=>{e.scrollLeft=e.scrollWidth}');wait(p); assert p.get_by_role('dialog').last.is_visible()
            rail.evaluate('e=>{e.scrollLeft=0}')
        search.fill('平板杠铃卧推');p.get_by_role('button',name=re.compile('平板杠铃卧推')).first.click()
        inp=form(p);assert inp.input_value()==''
        capture(p,'05-set-empty-weight',w,th)
        if w==320:
            inp.focus();p.set_viewport_size({'width':w,'height':340})
            bsave=p.locator('.set-save');bsave.scroll_into_view_if_needed();expect(bsave).to_be_in_viewport()
            capture(p,'06-short-viewport',w,th)
            p.set_viewport_size({'width':w,'height':h});inp.press('Enter');expect(p.get_by_role('spinbutton',name='次数',exact=True)).to_be_focused()
            p.get_by_role('spinbutton',name='次数',exact=True).press('Enter')
        if not p.locator('.set-save').is_enabled(): inp.fill('0')
        p.locator('.set-save').click();p.wait_for_function("JSON.parse(localStorage['easy-pro-store-v1']).sets.length===1")
        # Simulate an archived partial row without allowing new incomplete saves.
        if read(p)['sets'][0]['weight'] is not None:
            p.evaluate("()=>{const k='easy-pro-store-v1',d=JSON.parse(localStorage.getItem(k));d.sets[0].weight=null;localStorage.setItem(k,JSON.stringify(d));}")
        original=read(p)['sets'][0]; assert original['reps']==12,original
        p.reload();expect(b(p,'设置')).to_be_visible();capture(p,'07-free-saved',w,th)
        click(p,'数据');capture(p,'08-data-pending',w,th)
        if a.stage=='after':
            growth_empty(p)
            zone=p.locator('.data-page');expect(zone.locator('.data-pending-card summary')).to_have_count(0)
            expect(zone.locator('.data-summary-card').first).to_contain_text('0 组')
        click(p,'训练历史');dlg=p.get_by_role('dialog',name='训练历史')
        expect(dlg).to_be_visible();capture(p,'09-history',w,th)
        dlg.locator('button.record').first.click();form(p).fill('40');p.locator('.set-save').click()
        p.wait_for_function("JSON.parse(localStorage['easy-pro-store-v1']).sets[0].weight===40")
        after=read(p)['sets'];assert len(after)==1 and {k:after[0][k] for k in ['id','day','profileId','movementId','reps']}=={k:original[k] for k in ['id','day','profileId','movementId','reps']}
        p.reload();expect(b(p,'设置')).to_be_visible();click(p,'数据');capture(p,'10-data-complete',w,th)
        if a.stage=='after':
            growth_empty(p)
            zone=p.locator('.data-page');expect(zone).to_be_visible()
            expect(zone.locator('.data-summary-card .data-summary-meta').first).to_have_text('1 组')
            expect(zone.locator('.data-summary-completed')).to_have_count(0)
            expect(zone.locator('.data-pending-card summary')).to_have_count(0)
        click(p,'地图');expect(b(p,'启用这份地图')).to_be_visible();capture(p,'11-map-generic',w,th);click(p,'训练')
        b(p,'设置').click();capture(p,'12-settings',w,th)
        p.get_by_role('button',name=re.compile('备份与恢复')).first.click();capture(p,'13-backup',w,th)
        click(p,'返回');p.get_by_role('button',name=re.compile('反馈建议')).first.click();capture(p,'14-feedback',w,th)
        click(p,'返回');p.get_by_role('button',name=re.compile('关于 Easy Pro')).first.click();capture(p,'15-about',w,th)
def map_only(browser,w,h,th):
    with context(browser,w,h,th,'map') as p:
        begin(p,False);click(p,'地图');expect(b(p,'启用这份地图')).to_be_visible();capture(p,'11-map-generic',w,th)

def plan(browser,w,h,th):
    with context(browser,w,h,th,'plan') as p:
        begin(p,True);card=p.get_by_role('button',name=re.compile('通用四日计划'));expect(card).to_be_visible()
        capture(p,'16-plan-choice',w,th);card.click();p.wait_for_function("JSON.parse(localStorage['easy-pro-store-v1']).plans.some(x=>x.active&&x.source==='generic-balanced')")
        capture(p,'17-plan-applied',w,th);p.get_by_role('tab',name='今日训练').click()
        row=p.get_by_role('button',name='倒蹬，记一组');expect(row).to_be_visible();row.click();form(p).fill('40')
        p.locator('.set-save').click();p.wait_for_function("JSON.parse(localStorage['easy-pro-store-v1']).sets.length===1")
        capture(p,'18-plan-one-set',w,th)
        p.clock.set_fixed_time('2026-12-16T12:00:00+08:00');p.reload();expect(p.locator('[data-screen=today][aria-hidden=false] img[src*=mascot-rest]')).to_be_visible()
        capture(p,'19-plan-rest',w,th)
def pair(browser,w,h,th):
    with context(browser,w,h,th,'pair') as p:
        d=legacy_document('何');d['profiles'].append({'id':'synthetic-other','name':'玉'});d['plans'].append({**d['plans'][0],'id':'scheme:default:synthetic-other','profileId':'synthetic-other'})
        seed_legacy(p,d);p.goto(base);switch=b(p,'切换训练人，当前：何');expect(switch).to_be_visible()
        original=p.evaluate('k=>localStorage[k]',DB_KEY);assert json.loads(original)==d
        capture(p,'20-legacy-train',w,th);switch.click();expect(b(p,'切换训练人，当前：玉')).to_be_visible()
        click(p,'切换训练人，当前：玉');expect(switch).to_be_visible();click(p,'管理')
        capture(p,'21-legacy-manage',w,th);click(p,'地图');expect(p.get_by_role('searchbox',name='搜索器械')).to_be_visible()
        capture(p,'22-map-mapped',w,th);assert p.evaluate('k=>localStorage[k]',DB_KEY)==original
        if w in (320,360):
            p.evaluate("document.documentElement.style.fontSize='150%'");capture(p,'23-font-150-map',w,th)
            click(p,'数据');capture(p,'24-font-150-data',w,th)
def large(browser,w,h,th):
    with context(browser,w,h,th,'large') as p:
        d=seed_large(p);p.goto(base);expect(b(p,'设置')).to_be_visible();click(p,'数据');capture(p,'25-many-rows',w,th)
        click(p,'训练历史');expect(p.get_by_role('dialog',name='训练历史')).to_be_visible()
        capture(p,'26-many-history',w,th);back(p)
        expect(p.get_by_role('dialog',name='训练历史')).to_have_count(0);assert read(p)==d
try:
 with sync_playwright() as pw:
    chrome=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
    meta['browser']=chrome.version
    for w,h in MATRIX:
        if a.width and w not in a.width:continue
        for th in a.theme or ('light','dark'):
            for name in a.flows.split(','):
                try:
                    {'free':free,'plan':plan,'pair':pair,'large':large,'map':map_only}[name](chrome,w,h,th)
                    print('PASS',name,w,th,flush=True)
                except Exception as e:
                    meta['failures'].append({'flow':name,'width':w,'theme':th,'error':str(e)[:650]});write_manifest()
                    print('FAIL',name,w,th,str(e)[:320],flush=True)
    chrome.close()
finally:
 server.shutdown();server.server_close();write_manifest()
if meta['failures']:sys.exit(1)
