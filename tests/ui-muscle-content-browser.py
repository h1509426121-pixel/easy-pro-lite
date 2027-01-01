"""Synthetic before/after recovery audit; no external network or production data.
Usage: python tests/ui-muscle-content-browser.py DIST OUT baseline|after
"""
from datetime import datetime, timedelta, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from pathlib import Path
from threading import Thread
import json, os, sys
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import seed_legacy
fixture=SourceFileLoader('mrfixture',str(Path(__file__).with_name('ux-muscle-readiness.py'))).load_module()
dist,out=Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve()
baseline=sys.argv[3]=='baseline'
out.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
doc=fixture.training_document()
pid=doc['profiles'][0]['id']
doc['bodyStats']=[dict(id='body-fixture',profileId=pid,day='2026-12-29',weight=72.5,bodyFat=18.7,height=180,skeletalMuscle=33)]
for i,(slug,name) in enumerate([
    ('dumbbell-curl','哑铃弯举'),('cable-crunch','跪姿绳索卷腹'),
    ('machine-chest-press','坐姿器械推胸'),('barbell-row','杠铃划船'),
    ('leg-press','倒蹬'),('smith-squat','史密斯深蹲'),
    ('triceps-pushdown','绳索下压'),('machine-reverse-fly','反向飞鸟'),
]):
    for j in range(6):
        when=fixture.NOW-timedelta(hours=27+i*28,minutes=j*3)
        instant=when.astimezone(timezone.utc).isoformat().replace('+00:00','Z')
        doc['sets'].append(dict(id=f'extra-{i}-{j}',profileId=pid,day=when.date().isoformat(),
            createdAt=instant,updatedAt=instant,performedAt=instant,recordedAt=instant,timezone='Asia/Shanghai',timeAccuracy='exact',
            recordSource='live',schemaVersion=2,movementId='preset:'+slug,movementName=name,equipmentId='',
            loadContext='machine:'+name,setType='work',setIndex=j+1,mode='total',perSide=False,weight=30+i,reps=10,rir=2,note=''))
assert len(doc['sets'])==95
if not baseline:
    # Give the recent progress entry a genuine comparable improvement.
    next(row for row in doc['sets'] if row['id']=='fixture-bench-press-2-1')['reps']=11
# Deliberately exclude five known records without changing the raw set count.
for row in doc['sets'][-5:]: row['note']='待确认'
results=[]

def shot(page,where):
    page.wait_for_timeout(150)
    page.screenshot(path=str(out/f'{where}.png'), animations='disabled')

def geometry(el):
    return el.evaluate("e=>({height:e.clientHeight,scroll:e.scrollHeight,width:e.clientWidth,scrollWidth:e.scrollWidth,text:e.innerText.replace(/\\s/g,'').length})")

with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h,theme,large in [(390,844,'light',False),(320,640,'dark',True)]:
        tag=f'{w}-{theme}'+('-large' if large else '')
        c=b.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,device_scale_factor=1,
          color_scheme=theme,timezone_id='Asia/Shanghai',locale='zh-CN',service_workers='block',reduced_motion='reduce')
        c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
        p=c.new_page(); p.set_default_timeout(20000); errors=[]
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.clock.set_fixed_time(fixture.NOW)
        seed_legacy(p,doc);p.goto(url)
        if large:p.add_style_tag(content='html{font-size:125% !important}')
        p.get_by_role('button',name='数据',exact=True).click()
        p.get_by_role('button',name='肌群与恢复',exact=True).click()
        sheet=p.get_by_role('dialog',name='肌群与恢复')
        expect(sheet).to_be_visible();panel=sheet.locator('.mr-panel')
        initial=geometry(sheet.locator('.sheet-body'))
        shot(p,tag+'-overview')
        chest=panel.locator('[data-muscle="胸大肌"]').first
        fixture.tap_muscle(p,panel.locator('.mr-figures'),'胸大肌')
        detail=panel.locator('.mr-detail');expect(detail).to_be_visible()
        shot(p,tag+'-detail')
        if not baseline:
            expect(detail.locator('.mr-state')).to_have_text('建议减量')
            assert detail.locator('.mr-advice').count()==1
            expect(detail.locator('.mr-detail-advanced>summary')).to_have_text('判断依据')
        detail.locator('.mr-detail-advanced>summary').click()
        shot(p,tag+'-detail-basis')
        if not baseline:
            assert detail.locator('.mr-detail-advanced .mr-advice').count()==0
            expect(detail.locator('.mr-performance-advanced>summary')).to_have_text('训练表现')
        detail.get_by_role('button',name='收起肌群详情').click()
        method=panel.locator('.mr-method')
        method.locator(':scope > summary').click()
        method.scroll_into_view_if_needed()
        meta=geometry(method)
        direct_text=method.evaluate("""el=>[...el.children].filter(e=>e.tagName==='P').map(e=>e.innerText).join('').replace(/\\s/g,'').length""")
        shot(p,tag+'-method')
        print('METHOD',tag,meta,'direct text',direct_text,flush=True)
        if baseline:
            professional=sheet.locator('.mr-extra')
            professional.locator(':scope > summary').click();professional.scroll_into_view_if_needed()
            pro=geometry(professional)
            shot(p,tag+'-professional')
        else:
            assert sheet.locator('.mr-extra').count()==0
            assert '近28天5组缺项或待确认' in panel.inner_text()
            assert direct_text<95
            pro={'height':0,'scroll':0,'text':0}
            expect(method.locator('details')).not_to_have_attribute('open','')
            method.locator('details > summary').click()
            expect(method.get_by_text('估算方法',exact=True)).to_be_visible()
        # Check that the destination panels are actually available.
        p.get_by_role('dialog',name='肌群与恢复').get_by_role('button',name='关闭',exact=True).click()
        if not baseline:
            p.get_by_role('button',name='全部身体数据',exact=True).click()
            body=p.get_by_role('dialog',name='全部身体数据')
            expect(body.locator('[aria-label="综合身体指标"]')).to_contain_text('BMI')
            shot(p,tag+'-body')
            body.get_by_role('button',name='关闭',exact=True).click()
            expect(p.get_by_text('动作趋势',exact=True)).to_have_count(0)
            p.locator('.data-growth-list button').filter(has_text='平板杠铃卧推').first.click()
            trend=p.get_by_role('dialog',name='平板杠铃卧推 趋势')
            expect(trend.locator('[aria-label="训练表现"]')).to_be_visible()
            expect(trend.locator('[aria-label="训练表现"]')).to_contain_text('最佳表现')
            assert '卧推目标 100' not in trend.inner_text()
            shot(p,tag+'-strength')
            trend.get_by_role('button',name='关闭',exact=True).click()
            # Import synthetic historical heart-rate data via the normal input.
            p.get_by_role('button',name='健康数据与导入',exact=True).click()
            health=p.get_by_role('dialog',name='健康数据与导入')
            day='2026-11-27'
            history=[dict(kind='resting_heart_rate',day=day,normalizedValue=60,normalizedUnit='bpm',sourceRecordId='rhr')]
            for i in range(7):
                t=f'{day}T10:{i*5:02d}:00Z'
                history.append(dict(kind='heart_rate',day=day,startTime=t,normalizedValue=120,normalizedUnit='bpm',sourceRecordId=f'hr{i}'))
            health.locator('input[type=file]').first.set_input_files({'name':'history.json','mimeType':'application/json','buffer':json.dumps(history).encode()})
            expect(health.get_by_text('健康参考值',exact=True)).to_be_visible()
            health.get_by_role('button',name='关闭',exact=True).click()
            p.get_by_role('button',name='训练历史',exact=True).click()
            hs=p.get_by_role('dialog',name='训练历史')
            hp=hs.locator('[aria-label="历史分析"]')
            expect(hp.locator('summary').filter(has_text='历史训练日')).to_be_visible()
            hp.locator('summary').filter(has_text='历史训练日').click()
            expect(hp.get_by_text(day,exact=True)).to_be_visible()
            hp.get_by_role('button',name='确认为训练',exact=True).click()
            expect(hp.get_by_role('button',name='撤销',exact=True)).to_be_visible()
            shot(p,tag+'-history-confirm')
            hp.get_by_role('button',name='撤销',exact=True).click()
            expect(hp.get_by_role('button',name='确认为训练',exact=True)).to_be_visible()
            hs.get_by_role('button',name='关闭',exact=True).click()
        assert not errors,errors
        # Original user-visible test fixture data not modified by analysis.
        rows=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
        assert len(rows)==len(doc['sets'])
        for old in doc['sets']:
            row=next(x for x in rows if x['id']==old['id'])
            assert (row['weight'],row['reps'],row.get('note',''))==(old['weight'],old['reps'],old['note'])
        results.append(dict(size=tag,overview=initial,method=meta,methodDirectText=direct_text,professional=pro,pageErrors=errors))
        print('PASS',tag,results[-1],flush=True)
        c.close()
    b.close()
server.shutdown()
(out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
