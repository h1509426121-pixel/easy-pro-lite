"""Release smoke: actual mapped UI, two independently persisted rope forms, old row unchanged.
Synthetic inputs; all external network blocked. Optional evidence outside worktree."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import legacy_document, seed_legacy
import os

ROOT=Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT/'dist')))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
out=os.getenv('EQ_RELEASE_EVIDENCE')
if out:
    out=Path(out).resolve()
    assert ROOT not in out.parents and out!=ROOT
    out.mkdir(parents=True,exist_ok=True)
def snap(p,name):
    if out: p.screenshot(path=str(out/name),animations='disabled')
def btn(p,name): return p.get_by_role('button',name=name,exact=True)
def station(p,query):
    btn(p,'地图').click()
    p.get_by_role('searchbox',name='搜索器械').fill(query)
    p.locator('.map-results .record').first.click()
    card=p.locator('.eq-card')
    expect(card).to_be_visible()
    return card
def record(p,card,weight,reps):
    btn(card,'开始记组').click()
    form=p.locator('.record-set-sheet')
    expect(form).to_be_visible()
    form.get_by_role('spinbutton',name='重量',exact=False).fill(str(weight))
    form.get_by_role('spinbutton',name='次数').fill(str(reps))
    form.locator('.set-save').click()
    expect(form).not_to_be_visible()
def old_row(pid):
    return dict(id='fixture-old-eq35',profileId=pid,day='2026-12-29',createdAt='2026-12-29T09:00:00Z',updatedAt='2026-12-29T09:00:00Z',movementId='equipment:eq-35',movementName='挂片夹胸机',equipmentId='eq-35',mode='plates',weight=11,reps=9,perSide=False,note='')
try:
    d=legacy_document('合成用户')
    d['profiles'][0]['gymMode']='mapped'
    prior=old_row(d['profiles'][0]['id'])
    d['sets']=[prior]
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or '/usr/bin/chromium',args=['--no-sandbox','--disable-dev-shm-usage'])
        c=b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai',locale='zh-CN',service_workers='block')
        c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
        p=c.new_page()
        p.set_default_timeout(6000)
        seed_legacy(p,d)
        p.clock.set_fixed_time('2026-12-31T19:00:00+08:00')
        p.goto(url)
        card=station(p,'挂片上斜推胸机')
        expect(card.get_by_role('heading',name='挂片上斜推胸机')).to_be_visible()
        expect(card.get_by_text('胸大肌上束',exact=False)).to_be_visible()
        card.get_by_text('动作指导',exact=True).click()
        expect(card.get_by_text('把手对齐胸口中部略偏上。',exact=True)).to_be_visible()
        expect(card.get_by_text('双脚踩稳，沉肩贴背，挺胸但不起大桥。',exact=True)).to_be_visible()
        expect(card.get_by_text('避免借力、砸限位',exact=False)).to_be_visible()
        expect(card.get_by_text('45°–60°',exact=False)).not_to_be_visible()
        card.get_by_text('姿势细节',exact=True).click()
        expect(card.get_by_text('座椅过低会增加肩前侧代偿',exact=False)).to_be_visible()
        expect(card.get_by_text('45°–60°',exact=False)).to_be_visible()
        snap(p,'eq35_corrected.png')
        btn(card,'关闭').click()
        for q in ['上斜','推胸','挂片','Newtech','Plate Loaded Incline']:
            p.get_by_role('searchbox',name='搜索器械').fill(q)
            expect(p.locator('.map-results .record').filter(has_text='挂片上斜推胸机').first).to_be_visible()
        cell=p.locator('[data-eq="eq-35"]').text_content()
        assert '上斜' in cell and '推胸' in cell and '挂片夹胸' not in cell and '挂片上斜推胸' not in cell.replace('挂片上斜推胸机',''),cell
        card=station(p,'挂片上斜推胸机')
        record(p,card,25,10)
        card=station(p,'龙门架')
        if card.get_by_role('heading',name='龙门架',exact=True).count()==0: raise AssertionError(card.inner_text())
        btn(card,'全部动作').click()
        expect(btn(card,'跪姿绳索卷腹')).to_be_visible()
        expect(btn(card,'绳索卷腹')).to_be_visible()
        btn(card,'跪姿绳索卷腹').scroll_into_view_if_needed()
        a=btn(card,'跪姿绳索卷腹').bounding_box()
        z=btn(card,'绳索卷腹').bounding_box()
        assert a and z and abs(a['y']-z['y'])<2,(a,z)
        assert a['x']<z['x'],(a,z)
        snap(p,'eq03d_rope_crunch_list.png')
        btn(card,'绳索卷腹').click()
        expect(card.locator('.eq-selected-line strong')).to_have_text('绳索卷腹')
        btn(card,'返回详情').click()
        expect(card.get_by_text('腹直肌',exact=True)).to_be_visible()
        expect(card.get_by_text('腹部 · 腹直肌 · 地图上方中间，带引体杆',exact=True)).to_have_count(0)
        card.get_by_text('动作指导',exact=True).click()
        expect(card.get_by_text('固定髋部，用腹部收缩卷曲躯干',exact=False)).to_be_visible()
        snap(p,'eq03d_rope_crunch_detail.png')
        record(p,card,15,12)
        card=station(p,'跪姿绳索卷腹')
        if btn(card,'全部动作').count():
            btn(card,'全部动作').click()
            btn(card,'跪姿绳索卷腹').click()
            btn(card,'返回详情').click()
        record(p,card,20,10)
        sets=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
        matched=[(s['movementId'],s['equipmentId'],s['mode'],s['weight'],s['reps']) for s in sets]
        assert ('preset:machine-chest-press','eq-35','plates',25,10) in matched,matched
        assert ('preset:rope-crunch','eq-03d','total',15,12) in matched,matched
        assert ('preset:cable-crunch','eq-03d','total',20,10) in matched,matched
        history=next(s for s in sets if s['id']==prior['id'])
        for prop in ['movementId','movementName','equipmentId','mode','weight','reps','profileId','day']:
            assert history[prop]==prior[prop],(prop,history[prop])
        p.reload()
        post=p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
        assert len(post)==len(sets)
        print('PASS actual 390x844 browser: corrected station, two distinct exercises, persisted records, historical row preserved',flush=True)
        c.close()
        b.close()
finally:
    server.shutdown()
    server.server_close()
