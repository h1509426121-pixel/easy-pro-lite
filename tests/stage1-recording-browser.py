"""Friend trial recording controls: isolated Chromium with synthetic records and blocked non-loopback requests."""
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from os import environ
from playwright.sync_api import sync_playwright, expect
import json

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass

root = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=str(root/'dist')))
Thread(target=server.serve_forever, daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
dbkey='easy-pro-store-v1'
devicekey='easy-pro-device-v1'
day='2026-12-14'
stamp=day+'T09:00:00.000Z'

def fixture(generic):
    p={'id':'synthetic-profile-a','name':'甲'}
    if generic: p['gymMode']='generic'
    profile=[p] if generic else [p,{'id':'synthetic-profile-b','name':'乙'}]
    legacy={'id':'historic-mapped','profileId':p['id'],'day':day,
            'movementId':'preset:leg-press','movementName':'倒蹬','equipmentId':'eq-26',
            'mode':'total','weight':30,'reps':12,'perSide':False,'note':'','createdAt':stamp,'updatedAt':stamp}
    plan={'id':'scheme:synthetic','entryType':'planScheme','profileId':p['id'],'name':'测试计划','source':'custom','active':True,
          'updatedAt':stamp,'days':{1:{'title':'下肢','isFreeDay':False,'note':'',
          'moves':[{'id':'preset:leg-press','name':'倒蹬','target':'3 组 × 12 次','pointId':'eq-26'}]}}}
    return {'_schemaVersion':1,'profiles':profile,'movements':[],'sets':[legacy],
            'activities':[],'sports':[],'bodyStats':[],'plans':[plan],
            'correctionBackups':[],'_tombstones':{}}

try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or '/usr/bin/chromium',args=['--no-sandbox'])
  def page(generic, width, theme):
   c=browser.new_context(viewport={'width':width,'height':780},color_scheme=theme)
   routes=[]
   def intercept(r):
    if r.request.url.startswith(url): r.continue_()
    else: routes.append(r.request.url); r.abort()
   c.route('**/*',intercept)
   seed=json.dumps(fixture(generic),ensure_ascii=False)
   c.add_init_script(f"if(!localStorage.getItem({json.dumps(dbkey)}))localStorage.setItem({json.dumps(dbkey)}, {json.dumps(seed)});")
   p=c.new_page()
   p.clock.install(time=day+'T12:00:00')
   p.set_default_timeout(7000)
   p.goto(url)
   expect(p.get_by_role('button',name='倒蹬，记一组')).to_be_visible()
   return c,p,routes
  def rows(p): return p.evaluate("(key)=>JSON.parse(localStorage.getItem(key)).sets",dbkey)
  def save(p, weight='25', reps='8'):
   p.get_by_role('spinbutton',name='重量',exact=True).fill(weight)
   p.get_by_role('spinbutton',name='次数',exact=True).fill(reps)
   expect(p.locator('.set-save')).to_contain_text('保存第')
   p.locator('.set-save').click()
   expect(p.locator('.set-save')).to_have_count(0)
  for width in (320,375,430):
   for theme in ('light','dark'):
    c,p,calls=page(True,width,theme)
    p.get_by_role('button',name='倒蹬，记一组').click()
    expect(p.locator('.record-set-sheet')).to_be_visible()
    expect(p.locator('.metric-unit').first).to_have_text('kg 总重')
    # A blank entry may remain pending until filled.
    summary=p.locator('.record-set-sheet .more-options summary')
    if not summary.evaluate('e=>e.parentElement.open'): summary.click()
    p.get_by_role('button',name='器械标记（选填）').click()
    p.get_by_placeholder('搜索或输入本台器械的简称').fill('常用腿举机')
    p.get_by_role('button',name='新增并选择 “常用腿举机”').click()
    p.locator('.more-options summary').click()
    p.get_by_role('button',name='计重方式',exact=True).click()
    p.get_by_role('button',name='单侧挂片').click()
    expect(p.locator('.metric-unit').first).to_have_text('kg 每侧')
    save(p,'25','8')
    assert rows(p)[-1]['mode']=='plates'
    p.get_by_role('button',name='倒蹬，记一组').click()
    expect(p.locator('.metric-unit').first).to_have_text('kg 每侧')
    expect(p.get_by_role('spinbutton',name='重量',exact=True)).to_have_value('25')
    expect(p.get_by_role('spinbutton',name='次数',exact=True)).to_have_value('8')
    expect(p.locator('.set-title-sub')).to_contain_text('第 2 组')
    # Existing mapped fixture uses a separate load series but remains same movement.
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    assert p.locator('.metric-stepper').first.evaluate("(el)=>el.scrollWidth <= el.clientWidth+1")
    p.get_by_role('button',name='关闭',exact=True).click()
    assert not calls,calls
    c.close()
    print(f'PASS trial weight mode, remembered same station, movement ordinal: {width}px {theme}',flush=True)
  c,p,calls=page(False,375,'light')
  p.get_by_role('button',name='倒蹬，记一组').click()
  expect(p.locator('.record-set-sheet')).to_be_visible()
  expect(p.locator('.set-save')).to_be_visible()
  expect(p.locator('.set-equipment-name')).to_be_visible()
  assert not calls,calls
  c.close();browser.close()
  print('PASS legacy unaffected with trial flag',flush=True)
finally:
 server.shutdown()
