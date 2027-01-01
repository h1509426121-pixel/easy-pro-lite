"""Verify the simplified day header in the actual official build, isolated synthetic records only."""
import json, os, threading
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright, expect
from ux_first_launch import legacy_document, seed_legacy

DIST = Path(os.environ.get('QA_DIST', Path(__file__).resolve().parents[1] / 'dist'))
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=str(DIST)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/'
day = '2026-12-28'
moves = [
    ('preset:bench-press', '平板杠铃卧推', 4, 20, 6, 'plates'),
    ('preset:lat-pulldown', '高位下拉', 3, 20, 12, 'total'),
    ('preset:seated-cable-row', '坐姿绳索划船', 3, 16.5, 12, 'total'),
    ('preset:pec-deck-fly', '器械夹胸', 3, 40, 12, 'total'),
    ('preset:cable-lateral-raise', '绳索侧平举', 3, 1.25, 12, 'total'),
    ('preset:hammer-curl', '哑铃锤式弯举', 3, 10, 12, 'dumbbell'),
]
def fixture(counts, generic):
    d = legacy_document('何')
    owner = d['profiles'][0]['id']
    if generic: d['profiles'][0]['gymMode'] = 'generic'
    d['profiles'].append({'id':'synthetic-other','name':'玉'})
    d['plans'][0]['days']['1'].update(title='胸背训练', category='胸', moves=[
        {'id':id,'name':name,'target':f'{target} 组 × 8–12 次','group':'shared'}
        for id,name,target,*_ in moves])
    sets = []
    for (id,name,target,weight,reps,mode), count in zip(moves,counts):
        for i in range(count):
            sets.append(dict(id=f'{id}-{i}', profileId=owner, day=day, movementId=id,
                movementName=name, equipmentId='', mode=mode, weight=weight, reps=reps, perSide=False,
                note='', setType='work', createdAt=f'{day}T01:00:{i:02d}Z', updatedAt=f'{day}T01:00:{i:02d}Z'))
    if sets:
        sets += [dict(sets[0],id='warmup',setType='warmup'),
                 dict(sets[0],id='pending',weight=None),
                 dict(sets[0],id='other',profileId='synthetic-other')]
    d['sets'] = sets
    return d

def check(browser,width,theme,state,counts,done,actual,generic):
    context=browser.new_context(viewport={'width':width,'height':844},device_scale_factor=2,
      is_mobile=True,has_touch=True,color_scheme=theme,timezone_id='Asia/Shanghai',service_workers='block')
    context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    p=context.new_page(); p.set_default_timeout(6500); p.clock.install(time='2026-12-28T12:00:00+08:00')
    d=fixture(counts,generic); seed_legacy(p,d); p.goto(url)
    header=p.locator('.today-view .day-head')
    expect(header.locator('.day-count strong')).to_have_text(str(actual if done==19 else done))
    expect(header.locator('.day-count-unit')).to_have_text('组' if done==19 else '/ 19 组')
    expect(header.get_by_role('progressbar')).to_have_attribute('aria-valuenow',str(done))
    expect(header.get_by_role('progressbar')).to_have_attribute('aria-valuemax','19')
    expect(header.locator('.day-complete-check')).to_have_count(1 if done==19 else 0)
    expect(header.locator('.mascot-completed')).to_have_count(0)
    assert '多练' not in header.inner_text() and '计划已完成' not in header.inner_text()
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    assert p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")==d['sets']
    if width == 390 and theme == 'light' and state in ('in-progress','complete') and os.getenv('SCREENSHOT_DIR'):
        p.wait_for_timeout(300)
        p.screenshot(path=str(Path(os.environ['SCREENSHOT_DIR'])/f'{state}.png'),animations='disabled')
    context.close()
    print('PASS',width,theme,state,'generic' if generic else 'mapped',flush=True)

try:
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox','--disable-dev-shm-usage'])
        for width,theme,generic in [(320,'dark',True),(375,'light',False),(390,'light',False),(430,'dark',True)]:
            check(b,width,theme,'in-progress',[5,3,3,2,0,0],12,14,generic)
            check(b,width,theme,'extra-not-complete',[12,3,3,2,0,0],12,21,generic)
            check(b,width,theme,'complete',[5,3,3,3,3,3],19,21,generic)
        b.close()
finally: server.shutdown()
