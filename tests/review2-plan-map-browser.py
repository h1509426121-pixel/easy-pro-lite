"""Second review. Only localhost, isolated synthetic data. Build with release UI flags and no service credentials.
CHROMIUM_PATH=/tmp/chromium REVIEW_SHOTS=/tmp/r2 python tests/review2-plan-map-browser.py
Optional REVIEW_WIDTHS=320,390 or REVIEW_THEMES=light,dark. Every assertion is made against the running app.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
import json, os
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import legacy_document, seed_legacy

root=Path(__file__).resolve().parents[1]
out=Path(os.environ.get('REVIEW_SHOTS','/tmp/review2-plan-map'));out.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=os.getenv('REVIEW_DIST',str(root/'dist'))))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
long_title='TrainingPlan' * 6  # continuous identifier within the real 100-character limit
old_alt='高位下拉'
new_alt='合成备选动作'
custom='已建的长名称自选动作'
new='合成新增动作'
seed=legacy_document('训练者')
pid=seed['profiles'][0]['id']
seed['plans'][0]['name']=long_title
seed['movements']=[{'id':'custom:old-fixture','name':custom,'createdAt':'2026-12-29T12:00:00Z'}]
seed['sets']=[dict(id='synthetic-old-set',profileId=pid,day='2026-12-30',movementId='preset:leg-press',movementName='倒蹬',equipmentId='',mode='total',loadContext='',weight=39,reps=8,perSide=False,note='合成记录',createdAt='2026-12-30T12:00:00Z',updatedAt='2026-12-30T12:00:00Z')]
long_target='3 组 × 8–12 次，最后一组做 6 次后休息 15 秒，再做 3 次（留 1 次余力）'
seed['plans'][0]['days']['5']['moves'][0]['target']=long_target
plan={'name':long_title,'days':{'1':{'moves':[{'id':'custom:old-fixture','name':custom,'target':'3 组 × 8 次','altId':'preset:lat-pulldown','altName':old_alt},{'name':new,'target':'4 组 × 8 次','altName':new_alt}] + [{'name':f'合成{i}长名称动作','target':'3 组 × 10 次'} for i in range(2,11)]}}}
def b(s,n):return s.get_by_role('button',name=n,exact=True)
def dialog(p,n):return p.get_by_role('dialog',name=n,exact=True)
def current(p):return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
def menu(p,n):
    b(p,'方案管理').click();b(dialog(p,'方案管理'),n).click()
def upload(s,raw):
    s.locator('input[type=file]').set_input_files(dict(name='fixture.json',mimeType='application/json',buffer=raw.encode()))
def fixture(browser,w,h,t,generic):
    c=browser.new_context(viewport={'width':w,'height':h},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',color_scheme=t,reduced_motion='reduce',permissions=['clipboard-read','clipboard-write'],service_workers='block')
    c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    p=c.new_page();p.set_default_timeout(20000)
    p.clock.set_fixed_time('2027-01-01T18:00:00+08:00')
    fixture=json.loads(json.dumps(seed));fixture['profiles'][0]['gymMode']='generic' if generic else 'mapped'
    seed_legacy(p,fixture)
    errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
    p.goto(url)
    try:p.get_by_role('button',name='设置',exact=True).wait_for()
    except Exception:
        print('Bootstrap failed:', errors, p.locator('body').inner_text()[:400], flush=True)
        raise
    if w in [320,414]:p.add_style_tag(content='html {font-size:125% !important}')
    return c,p,errors
def fit(loc):
    return loc.evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
failures=[];scene_count=0
def check(key,ok,detail=''):
    if not ok:failures.append((key,detail))
def snap(p,tag,scene):
    global scene_count
    if os.getenv('REVIEW_RESPONSIVE')=='1':
        # Check one live user journey at multiple viewport, contrast and type sizes;
        # restore the same position before continuing so checks do not replace any taps.
        old_size=p.viewport_size;old_theme=tag.split('-')[1]
        for w,h in [(320,640),(360,800),(375,812),(390,844),(414,896),(430,932)]:
            for t in ('light','dark'):
                p.set_viewport_size({'width':w,'height':h});p.emulate_media(color_scheme=t)
                p.evaluate("large=>document.documentElement.style.setProperty('font-size',large?'125%':'100%','important')",w in [320,414])
                p.screenshot(path=out/(f'{w}-{t}-'+scene+'.png'),animations='disabled')
                assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
                if scene=='week-preview':
                    scope=p.locator('.unified-plan-preview')
                    assert fit(scope.locator('h3'))
                    assert scope.locator('.plan-preview-week .list-main').first.evaluate('e=>e.clientHeight<=parseFloat(getComputedStyle(e).lineHeight)+1')
                if scene=='week':
                    assert fit(p.locator('.plan-line').first)
                scene_count+=1
        p.set_viewport_size(old_size);p.emulate_media(color_scheme=old_theme)
        p.evaluate("document.documentElement.style.removeProperty('font-size')")
        return
    p.wait_for_timeout(80);p.screenshot(path=out/(tag+'-'+scene+'.png'),animations='disabled');scene_count+=1
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
def runplan(br,w,h,t):
    c,p,errors=fixture(br,w,h,t,False)
    tag=f'{w}-{t}'
    try:
        p.get_by_role('tab',name='周计划',exact=True).click()
        before=current(p)
        expect(p.locator('.week-boundary')).to_have_text('2026年12月 / 2027年1月')
        expect(p.get_by_role('tab',name='2026年12月28日 周一',exact=False)).to_be_visible()
        expect(p.get_by_role('tab',name='2027年1月3日 周日',exact=False)).to_be_visible()
        snap(p,tag,'week');line=p.locator('.plan-line').first
        check('long-target',fit(line) and line.locator('.plan-name').evaluate('e=>e.clientWidth>=Math.min(4*parseFloat(getComputedStyle(e).fontSize),e.parentElement.clientWidth*0.4)'),line.evaluate('e=>[e.clientWidth,e.scrollWidth,e.firstChild.clientWidth]'))
        # Export data is the current schedule only; paste is not an external send.
        menu(p,'导出计划');ex=dialog(p,'导出计划');b(ex,'复制内容').click()
        expect(ex.get_by_role('status')).to_contain_text('已复制')
        portable=json.loads(p.evaluate('navigator.clipboard.readText()'))
        assert portable['format']=='easy-pro-week-v1' and portable['name']==long_title and 'sets' not in portable and 'profiles' not in portable
        snap(p,tag,'export');b(ex,'关闭').click()
        menu(p,'导入计划');imp=dialog(p,'导入计划')
        p.evaluate("Object.defineProperty(navigator.clipboard,'readText',{configurable:true,value:()=>Promise.reject(Error('denied'))})")
        b(imp,'粘贴计划').click()
        draft=imp.get_by_role('textbox',name='计划内容');draft.fill(json.dumps(plan,ensure_ascii=False))
        upload(imp,'{"profiles":[],"sets":[]}')
        expect(imp.get_by_role('alert')).to_contain_text('完整备份')
        expect(draft).to_have_value(json.dumps(plan,ensure_ascii=False));assert current(p)==before
        snap(p,tag,'import-retry');b(imp,'预览').click()
        view=dialog(p,'计划预览');expect(view).to_be_visible()
        title=view.get_by_role('heading',level=3)
        check('exact-name',title.inner_text()==long_title+' 2',title.inner_text())
        check('title-width',fit(title),title.evaluate('e=>[e.clientWidth,e.scrollWidth]'))
        day_title=view.locator('.plan-preview-week .list-main').first
        check('short-day-title',day_title.evaluate('e=>e.clientHeight<=parseFloat(getComputedStyle(e).lineHeight)+1'),day_title.inner_text())
        expect(view.get_by_text('原有计划将保留',exact=True)).to_be_visible()
        snap(p,tag,'week-preview')
        view.locator('.plan-preview-detail summary').click()
        row=view.locator('.plan-preview-days li').first
        check('known-alternate',row.get_by_text('备选：'+old_alt,exact=True).count()==1,row.inner_text())
        assert row.locator('.plan-preview-new').count()==0
        expect(view.locator('.plan-preview-days li').nth(1)).to_contain_text(new_alt)
        assert view.locator('.plan-preview-days li').nth(1).locator('.plan-preview-new').count()==2
        row.scroll_into_view_if_needed();snap(p,tag,'preview-detail')
        b(view,'关闭').click();assert current(p)==before
        # Same plan reselected by file. Preview and cancellation did not change anything.
        menu(p,'导入计划');upload(dialog(p,'导入计划'),json.dumps(plan,ensure_ascii=False))
        view=dialog(p,'计划预览');b(view,'启用计划').click();expect(view).not_to_be_visible()
        after=current(p);active=next(x for x in after['plans'] if x['active'])
        assert active['name']==long_title+' 2' and active['days']['1']['moves'][0]['id']=='custom:old-fixture'
        assert active['days']['1']['moves'][0]['altId']=='preset:lat-pulldown'
        assert active['days']['1']['moves'][1]['altId'].startswith('custom:')
        assert after['sets']==before['sets']
        old=next(x for x in after['plans'] if x['id']==before['plans'][0]['id'])
        assert old['days']==before['plans'][0]['days']
        assert not errors,errors
    finally:c.close()
def runmap(br,w,h,t):
    c,p,errors=fixture(br,w,h,t,False);tag=f'{w}-{t}'
    try:
        b(p,'地图').click();search=p.get_by_role('searchbox',name='搜索器械')
        before=current(p)
        search.fill('分动下拉机')
        results=p.locator('.map-results .record')
        assert results.count()==2
        labels=results.all_text_contents();assert len(set(labels))==2
        snap(p,tag,'same-name-results')
        for i,label in enumerate(labels):
            results.nth(i).click()
            card=p.locator('.eq-card');expect(card).to_be_visible()
            check('selected-location',label.split(' · ')[1] in card.inner_text(),(label,card.inner_text()))
            snap(p,tag,'station-'+str(i))
            b(card,'关闭').click();search.fill('分动下拉机')
        search.fill('挂片上斜推胸机');results.first.click()
        card=p.locator('.eq-card')
        card.get_by_text('动作指导',exact=True).click();expect(card.get_by_text('避免借力、砸限位',exact=False)).to_be_visible()
        card.get_by_text('姿势细节',exact=True).click();expect(card.get_by_text('45°–60°',exact=False)).to_be_visible()
        snap(p,tag,'guide');assert current(p)==before and not errors
    finally:c.close()
def rungym(br,w,h,t):
    c,p,errors=fixture(br,w,h,t,True);tag=f'{w}-{t}'
    try:
        b(p,'地图').click();expect(p.locator('[data-personal-gym]')).to_be_visible();before=current(p)
        b(p,'添加器械').click();add=dialog(p,'添加器械');b(add,'添加 倒蹬 倒蹬').click()
        expect(add.get_by_text('新名称从下一组生效，旧记录不变。',exact=True)).to_be_visible()
        name='一楼靠窗带配重片的腿举机'+('A' * 20);add.get_by_role('textbox',name='器械名称').fill(name);b(add,'添加').click()
        tile=b(p,name);expect(tile).to_be_visible();assert fit(tile)
        snap(p,tag,'personal-gym');after=current(p);assert after['sets']==before['sets'] and after['plans']==before['plans']
        assert not errors
    finally:c.close()
try:
    with sync_playwright() as pw:
        br=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
        for w,h in [(320,640),(360,800),(375,812),(390,844),(414,896),(430,932)]:
            if str(w) not in os.getenv('REVIEW_WIDTHS','320,360,375,390,414,430').split(','):continue
            for t in os.getenv('REVIEW_THEMES','light,dark').split(','):
                runplan(br,w,h,t);runmap(br,w,h,t);rungym(br,w,h,t);print('CHECKED',w,h,t,flush=True)
        br.close()
finally:server.shutdown()
print('scenes',scene_count,'issues',json.dumps(failures,ensure_ascii=False),flush=True)
assert not failures,failures
