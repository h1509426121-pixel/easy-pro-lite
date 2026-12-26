"""Real Chromium localStorage capacity through the first-launch restore UI.
No storage monkeypatches, no remote requests, no production records.
Run after npm run build; use CHROMIUM_PATH for a real Chromium executable.
A safely refused restore/next write is still a RELEASE BLOCKER (exit 2).
"""
from datetime import date, timedelta
from functools import partial
from hashlib import sha256
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from os import environ
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from uuid import NAMESPACE_URL, uuid5
import json
import re
import sys
from playwright.sync_api import sync_playwright, expect

STORE = 'easy-pro-store-v1'
BACKUP = STORE + '.bak'
PID = str(uuid5(NAMESPACE_URL, 'easy-pro-synthetic-capacity-owner'))
BRIDGE = "window.EasyProShell={markReady(){},setTheme(){},setCanCloseLayer(){}}"
MOVES = [
    ('preset:bench-press','平板杠铃卧推','total',60,'standard-free-weight'),
    ('preset:dumbbell-curl','哑铃弯举','dumbbell',10,'standard-free-weight'),
    ('preset:dumbbell-lateral-raise','哑铃侧平举','dumbbell',8,'standard-free-weight'),
    ('preset:lat-pulldown','高位下拉','total',45,'machine:常去健身房一号'),
    ('preset:machine-curl','器械弯举','total',20,'machine:常去健身房二号'),
]
CASES = [300,1500,5000,10000]

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*_): pass

def fixture(count):
    # Same schema fields as makeSet; UUIDs, two timestamps, genuine per-set
    # names/modes, optional notes, and comparable-load markers are realistic.
    # A local-only friend also accumulates _syncPending for each saved set.
    first_day = date.today() - timedelta(days=3 + count // 15)
    rows = []
    for i in range(count):
        day = (first_day + timedelta(days=i//15)).isoformat()
        stamp = day + f'T19:{(i%15)*3:02d}:00.000Z'
        move,name,mode,weight,context = MOVES[(i//3)%len(MOVES)]
        rows.append(dict(id=str(uuid5(NAMESPACE_URL, f'easy-pro-synthetic-capacity-set-{i}')),
                         createdAt=stamp, profileId=PID, day=day,
                         movementId=move, movementName=name, equipmentId='',mode=mode,
                         weight=weight+(i%3)*2.5,reps=8+i%5,perSide=False,
                         note='动作控制良好' if i%20==0 else '',updatedAt=stamp,
                         loadContext=context))
    first_stamp=rows[0]['updatedAt']
    plan=dict(id=f'scheme:default:{PID}',entryType='planScheme',profileId=PID,
              name='自由安排',source='blank',active=True,updatedAt=first_stamp,
              days={str(i):dict(title='自由安排',category='休息',note='',moves=[],isFreeDay=True)
                    for i in range(1,8)})
    return dict(_schemaVersion=1,
                profiles=[dict(id=PID,name='合成容量测试',gymMode='generic',planSetupEligible=False)],
                movements=[],sets=rows,activities=[],sports=[],bodyStats=[],plans=[plan],
                correctionBackups=[],_tombstones={},
                _syncPending={f"set:{row['id']}":True for row in rows})

def json_file(path,value):
    # Match user-facing exportBackup: two-space indentation, literal Chinese.
    path.write_text(json.dumps(value,ensure_ascii=False,indent=2),encoding='utf-8')
    return sha256(path.read_bytes()).hexdigest()

def document(page,key=STORE):
    return page.evaluate('k=>JSON.parse(localStorage.getItem(k))',key)

def snapshot_probe(browser,base,doc):
    ctx=browser.new_context(service_workers='block')
    try:
        ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base) else r.abort())
        p=ctx.new_page()
        p.goto(base+'manifest-ota.json')
        # A disposable context for an *actual* origin quota probe. Do not
        # prewrite any bytes or intercept Storage methods in the UI context.
        compact=json.dumps(doc,ensure_ascii=False,separators=(',',':'))
        return p.evaluate("""raw=>{
          raw=JSON.stringify(JSON.parse(raw));
          const result={chars:raw.length, utf8:new TextEncoder().encode(raw).length, utf16:raw.length*2, primary:false, snapshot:false};
          for(const [field,key] of [['primary','easy-pro-store-v1'],['snapshot','easy-pro-store-v1.bak']]){
            try{localStorage.setItem(key,raw);result[field]=localStorage.getItem(key)===raw}
            catch(err){result[field+'Error']=err.name;break}
          }
          localStorage.removeItem('easy-pro-store-v1');localStorage.removeItem('easy-pro-store-v1.bak');
          return result
        }""",compact)
    finally: ctx.close()

def choose_import(page,path,count):
    page.get_by_label('训练备份文件（JSON）').set_input_files(str(path))
    expect(page.get_by_text(f'共 1 位训练人、{count} 组记录、0 个自定义动作。')).to_be_visible(timeout=20000)
    page.get_by_role('button',name='确认恢复备份').click()
    # Independent UI completion states; no arbitrary sleep or infinite wait.
    page.wait_for_function("""([count])=> {
      if(document.querySelector('[role=alert]'))return true;
      try{return JSON.parse(localStorage.getItem('easy-pro-store-v1'))?.sets?.length===count &&
        !!document.querySelector('button[aria-label="设置"]')}catch{return false}
    }""",arg=[count],timeout=30000)
    return document(page)

def append_one(page,doc,count):
    page.get_by_role('button',name='选择自由加练动作',exact=True).click()
    page.get_by_placeholder('搜索动作，或输入新动作名称').fill('哑铃弯举')
    page.locator('.movement-picker-body').get_by_role('button',name='哑铃弯举',exact=False).first.click()
    page.get_by_role('spinbutton',name='每只',exact=True).fill('12')
    page.get_by_role('spinbutton',name='次数',exact=True).fill('9')
    before_raw=page.evaluate('k=>localStorage.getItem(k)',STORE)
    page.locator('.set-save').click()
    page.wait_for_function("""([key,count])=>{
      if(document.querySelector('.sheet-inline-error'))return true;
      try{return JSON.parse(localStorage.getItem(key))?.sets?.length===count+1}
      catch{return false}
    }""",arg=[STORE,count],timeout=20000)
    current=document(page)
    if len(current['sets'])==count:
        expect(page.locator('.sheet-inline-error')).to_contain_text(re.compile(r'quota|存储空间不足',re.I))
        assert page.evaluate('k=>localStorage.getItem(k)',STORE)==before_raw
        assert current['sets']==doc['sets']
        return False
    assert len(current['sets'])==count+1 and current['sets'][:-1]==doc['sets']
    new=current['sets'][-1]
    assert new['profileId']==PID and new['weight']==12 and new['reps']==9
    page.reload()
    expect(page.get_by_role('button',name='设置',exact=True)).to_be_visible(timeout=20000)
    assert document(page)['sets']==current['sets']
    return True

def run_case(browser,base,folder,count):
    doc=fixture(count)
    path=folder/f'synthetic-{count}.json'
    sha=json_file(path,doc)
    probe=snapshot_probe(browser,base,doc)
    print(f'CAPACITY {count}: {probe}; exported_file_bytes={path.stat().st_size}',flush=True)
    ctx=browser.new_context(viewport={'width':375,'height':780},is_mobile=True,
                            has_touch=True,service_workers='block')
    remote=[]; errors=[]
    def intercept(r):
        if r.request.url.startswith(base): r.continue_()
        else: remote.append(r.request.url);r.abort()
    ctx.route('**/*',intercept)
    ctx.add_init_script(BRIDGE)
    p=ctx.new_page()
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.set_default_timeout(20000)
    try:
        p.goto(base)
        expect(p.get_by_role('heading',name='怎么称呼你？')).to_be_visible()
        assert document(p) is None and document(p,BACKUP) is None
        p.get_by_role('textbox',name='昵称').fill('临时恢复草稿')
        p.get_by_role('button',name='开始使用',exact=True).click()
        p.get_by_role('button',name='恢复已有记录').click()
        expect(p.get_by_role('heading',name='恢复本机备份')).to_be_visible()
        restored=choose_import(p,path,count)
        if not probe['primary']:
            assert probe.get('primaryError')=='QuotaExceededError',probe
            assert restored is None and document(p,BACKUP) is None
            expect(p.get_by_role('heading',name='恢复本机备份')).to_be_visible()
            expect(p.get_by_role('alert')).to_contain_text(re.compile(r'quota|存储空间',re.I))
            expect(p.get_by_role('button',name='确认恢复备份')).to_be_enabled()
            assert sha256(path.read_bytes()).hexdigest()==sha
            # Failed restore must remain recoverable: explicitly pick a
            # known small file and succeed on the same fresh-device UI.
            small=folder/'retry-small.json'
            json_file(small,fixture(300))
            retry=choose_import(p,small,300)
            assert retry is not None and len(retry['sets'])==300
            print(f'RELEASE BLOCKER: {count} primary cannot fit real localStorage; failed without writing either key; original file intact, 300-group retry works.',flush=True)
            return False
        assert restored is not None, 'primary fits actual quota but UI failed to restore'
        assert restored['sets']==doc['sets'] and restored['_syncPending']==doc['_syncPending']
        assert restored['profiles']==doc['profiles']
        if probe['snapshot']:
            assert document(p,BACKUP)==restored
        else:
            assert probe.get('snapshotError')=='QuotaExceededError',probe
            assert document(p,BACKUP) is None
            expect(p.get_by_role('status').filter(has_text='快照').first).to_be_visible()
        p.reload()
        expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible(timeout=20000)
        reloaded=document(p)
        assert reloaded['sets']==doc['sets']
        if not append_one(p,reloaded,count):
            print(f'RELEASE BLOCKER: {count} restores but next set exceeds available quota; original restored ledger intact.',flush=True)
            return False
        print(f'PASS: {count} restored, original groups/IDs/pending preserved, reload, real UI save another group, second reload.',flush=True)
        return True
    finally:
        assert sha256(path.read_bytes()).hexdigest()==sha,'External backup file changed'
        assert not remote,remote
        assert not errors,errors
        ctx.close()

def main():
    root=Path(__file__).resolve().parents[1]
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'dist')))
    Thread(target=server.serve_forever,daemon=True).start()
    base=f'http://127.0.0.1:{server.server_port}/'
    blocked=[]
    try:
        with TemporaryDirectory(prefix='easypro-capacity-') as tmp, sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
            try:
                for count in CASES:
                    if not run_case(browser,base,Path(tmp),count): blocked.append(count)
            finally: browser.close()
    finally: server.shutdown(); server.server_close()
    if blocked:
        print(f'FAILED RELEASE CAPACITY GATE: {blocked}',flush=True)
        return 2
    print('PASS release capacity gate: all four real-browser restores plus next-group saves.',flush=True)
    return 0

if __name__=='__main__': sys.exit(main())
