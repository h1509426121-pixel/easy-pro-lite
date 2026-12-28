"""Real Stage2 mobile map flow with synthetic data, local HTTP only."""
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from threading import Thread
from os import environ
from playwright.sync_api import sync_playwright,expect
import json
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*_): pass
root=Path(__file__).resolve().parents[1]
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'dist')))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
key='easy-pro-store-v1'
day='2026-12-14'
def row(id,move,name,ctx='',mode='total',weight=20):
 return dict(id=id,profileId='p',day=day,movementId=move,movementName=name,equipmentId='',mode=mode,weight=weight,reps=10,perSide=False,note='',loadContext=ctx,createdAt=day+'T09:00:00.000Z',updatedAt=day+'T09:00:00.000Z')
def fixture(generic=True,empty=False):
 p=dict(id='p',name='朋友')
 if generic:p['gymMode']='generic'
 rows=[] if empty else [row('a','preset:machine-shoulder-press','器械推肩','machine:黄机','plates',25),row('b','preset:leg-press','倒蹬','', 'total',31)]
 return {'_schemaVersion':1,'profiles':[p],'movements':[],'sets':rows,'activities':[],'sports':[],'bodyStats':[],'plans':[{'id':'scheme:default:p','profileId':'p','entryType':'planScheme','source':'blank','active':True,'name':'自由训练','days':{}}],'correctionBackups':[],'_tombstones':{}}
def read(page):
 return page.evaluate("(key)=>JSON.parse(localStorage.getItem(key))",key)
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or '/usr/bin/chromium',args=['--no-sandbox'])
  def start(f,width,theme):
   c=browser.new_context(viewport={'width':width,'height':780},color_scheme=theme,is_mobile=True,has_touch=True)
   outside=[]
   def intercept(r):
    if r.request.url.startswith(url):r.continue_()
    else:outside.append(r.request.url);r.abort()
   c.route('**/*',intercept)
   c.add_init_script(f"if(!localStorage.getItem({json.dumps(key)}))localStorage.setItem({json.dumps(key)},{json.dumps(json.dumps(f,ensure_ascii=False))});")
   p=c.new_page();p.clock.install(time=day+'T12:00:00');p.set_default_timeout(7000);p.goto(url)
   p.get_by_role('button',name='地图',exact=True).click()
   return c,p,outside
  for width in (320,375,390,430):
   for theme in ('light','dark'):
    c,p,calls=start(fixture(),width,theme)
    expect(p.locator('[data-personal-gym]')).to_be_visible()
    expect(p.get_by_role('button',name='启用这份地图')).to_have_count(0)
    before=read(p)
    p.get_by_role('button',name='添加器械',exact=True).click()
    p.get_by_role('button',name='添加 黄机 器械推肩').click()
    p.get_by_role('button',name='添加',exact=True).click()
    expect(p.get_by_role('button',name='黄机',exact=True)).to_be_visible()
    p.get_by_role('button',name='＋ 添加器械').click()
    p.get_by_role('button',name='添加 倒蹬 倒蹬').click()
    expect(p.get_by_text('未标器械的记录：2026-12-14 · 31 kg 总重 × 10 次')).to_be_visible()
    p.get_by_role('textbox',name='器械名称').fill('新腿举器械')
    p.get_by_role('button',name='添加',exact=True).click()
    expect(p.get_by_role('button',name='新腿举器械',exact=True)).to_be_visible()
    map=read(p)['profiles'][0]['gymMap']
    assert [s['loadContext'] for s in map['stations']]==['machine:黄机','machine:新腿举器械'],map
    assert read(p)['sets']==before['sets']
    p.get_by_role('button',name='调整位置').click()
    p.get_by_role('button',name='黄机',exact=True).click()
    p.get_by_role('button',name='位置 9').click()
    p.get_by_role('button',name='完成',exact=True).click()
    map=read(p)['profiles'][0]['gymMap']
    assert [(s['x'],s['y']) for s in map['stations']]==[(2,2),(1,0)],map
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
    assert p.locator('.personal-gym-grid').evaluate('(el)=>el.scrollWidth<=el.clientWidth+1')
    expect(p.locator('.personal-gym-cell.is-empty')).to_have_count(0)
    assert p.locator('.personal-gym-cell.is-placeholder').evaluate_all('(cells)=>cells.every(c=>getComputedStyle(c).visibility==="hidden")')
    p.reload();p.get_by_role('button',name='地图',exact=True).click()
    expect(p.get_by_role('button',name='黄机',exact=True)).to_be_visible()
    assert read(p)['profiles'][0]['gymMap']==map
    if width==375 and theme=='light':
     snapshot=read(p)
     p.get_by_role('button',name='调整位置').click()
     expect(p.get_by_role('button',name='收起地图')).to_have_count(0)
     p.get_by_role('button',name='完成').click()
     p.evaluate("""() => {const k='easy-pro-device-v1',d=JSON.parse(localStorage.getItem(k))||{};d.personalMapHiddenByProfile={...d.personalMapHiddenByProfile,p:true};localStorage.setItem(k,JSON.stringify(d))}""")
     p.reload();p.get_by_role('button',name='地图',exact=True).click()
     p.get_by_role('button',name='显示我的地图').click()
     expect(p.get_by_role('button',name='新腿举器械',exact=True)).to_be_visible()
     assert read(p)==snapshot
     print('PASS personal map hide/reload/reopen without document writes',flush=True)
    if environ.get('SCREENSHOT_DIR'):
     out=Path(environ['SCREENSHOT_DIR']);out.mkdir(parents=True,exist_ok=True)
     p.screenshot(path=str(out/f'gym-{width}-{theme}.png'))
    # The integrated App bridge is opt-in for this standalone branch run,
    # mandatory once the caller passes STAGE2_GYM_RECORD=1 in integration.
    if environ.get('STAGE2_GYM_RECORD')=='1':
     p.get_by_role('button',name='黄机',exact=True).click()
     expect(p.locator('.record-set-sheet')).to_be_visible()
     expect(p.locator('.metric-unit').first).to_have_text('kg 每侧')
     p.get_by_role('spinbutton',name='重量',exact=True).fill('27')
     p.get_by_role('spinbutton',name='次数',exact=True).fill('10')
     p.locator('.set-save').click()
     expect(p.locator('.set-save')).to_have_count(0)
     saved=read(p)['sets'][-1]
     assert saved['loadContext']=='machine:黄机' and saved['mode']=='plates' and saved['equipmentId']==''
     assert read(p)['sets'][:-1]==before['sets']
    else: assert read(p)['sets']==before['sets']
    original_sets=read(p)['sets']
    p.get_by_role('button',name='调整位置').click()
    p.get_by_role('button',name='新腿举器械',exact=True).click()
    p.get_by_role('button',name='移除',exact=True).click()
    p.get_by_role('button',name='完成',exact=True).click()
    expect(p.get_by_role('button',name='新腿举器械',exact=True)).to_have_count(0)
    assert read(p)['sets']==original_sets
    assert not calls,calls
    c.close();print(f'PASS personal gym build/reposition/reload: {width}px {theme}',flush=True)
  c,p,calls=start(fixture(empty=True),375,'light')
  expect(p.get_by_text('这里还没有器械')).to_be_visible()
  p.get_by_role('button',name='训练',exact=True).click()
  expect(p.locator('[data-screen=today]')).to_have_attribute('aria-hidden','false')
  assert 'gymMap' not in read(p)['profiles'][0]
  p.get_by_role('button',name='地图',exact=True).click()
  p.get_by_role('button',name='添加器械',exact=True).click()
  picker=p.get_by_role('dialog',name='添加器械',exact=True)
  expect(picker).to_be_visible()
  # Native/browser back closes the sheet without writing anything.
  p.evaluate('history.back()');expect(picker).to_have_count(0)
  assert 'gymMap' not in read(p)['profiles'][0]
  p.get_by_role('button',name='添加器械',exact=True).click()
  picker.get_by_role('searchbox',name='搜索器械或动作').fill('杠铃卧推')
  picker.get_by_role('button',name='添加 卧推架 平板杠铃卧推',exact=True).click()
  picker.get_by_role('textbox',name='器械名称').fill('卧推架A')
  picker.get_by_role('searchbox',name='搜索器械或动作').fill('腿举')
  picker.get_by_role('button',name='添加 腿举机 倒蹬',exact=True).click()
  picker.get_by_role('textbox',name='器械名称').fill('新腿举')
  picker.get_by_role('button',name='添加 2 台器械',exact=True).click()
  expect(picker).to_have_count(0)
  expect(p.get_by_role('button',name='卧推架A',exact=True)).to_be_visible()
  expect(p.get_by_role('button',name='新腿举',exact=True)).to_be_visible()
  old=read(p)
  assert [(s['label'],s['x'],s['y'],s['loadContext']) for s in old['profiles'][0]['gymMap']['stations']]==[('卧推架A',0,0,'standard-free-weight'),('新腿举',1,0,'machine:新腿举')]
  assert not old['sets']
  p.get_by_role('button',name='调整位置',exact=True).click()
  a=p.get_by_role('button',name='卧推架A',exact=True).bounding_box()
  b=p.get_by_role('button',name='新腿举',exact=True).bounding_box()
  p.mouse.move(a['x']+a['width']/2,a['y']+a['height']/2);p.mouse.down()
  p.mouse.move(b['x']+b['width']/2,b['y']+b['height']/2,steps=8);p.mouse.up()
  stations=read(p)['profiles'][0]['gymMap']['stations']
  assert [(s['x'],s['y']) for s in stations]==[(1,0),(0,0)],stations
  p.get_by_role('button',name='卧推架A',exact=True).click()
  p.get_by_role('button',name='改名',exact=True).click()
  p.get_by_role('dialog',name='器械改名').get_by_role('textbox',name='器械名称').fill('1号卧推架')
  p.get_by_role('dialog',name='器械改名').get_by_role('button',name='保存',exact=True).click()
  expect(p.get_by_role('button',name='1号卧推架',exact=True)).to_be_visible()
  actual=read(p)['profiles'][0]['gymMap']['stations'][0]
  assert actual['id']==stations[0]['id'] and actual['loadContext']==stations[0]['loadContext'] and (actual['x'],actual['y'])==(1,0)
  p.get_by_role('button',name='完成',exact=True).click()
  assert read(p)['sets']==old['sets'] and read(p)['plans']==old['plans']
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
  assert not calls,calls
  c.close();print('PASS blank map optional; common station search, multi-select and naming; drag swap and rename keep identity and history',flush=True)
  c,p,calls=start(fixture(generic=False),375,'light')
  expect(p.locator('.map-viewport')).to_be_visible()
  expect(p.locator('[data-personal-gym]')).to_have_count(0)
  before=read(p)
  stations=p.locator('.map-viewport [data-eq]').evaluate_all('(rows)=>rows.map(r=>r.outerHTML)')
  assert len(stations)==45
  p.get_by_role('button',name='关闭这份地图').click()
  expect(p.locator('.map-viewport')).to_have_count(0)
  p.get_by_role('button',name='返回训练').click()
  expect(p.locator('[data-screen=today]')).to_have_attribute('aria-hidden','false')
  p.reload();p.get_by_role('button',name='地图',exact=True).click()
  p.get_by_role('button',name='启用这份地图').click()
  expect(p.locator('.map-viewport')).to_be_visible()
  assert p.locator('.map-viewport [data-eq]').evaluate_all('(rows)=>rows.map(r=>r.outerHTML)')==stations
  assert read(p)==before and not calls
  c.close();print('PASS original 45 stations, storage and training preserved after hide/reload/reopen',flush=True)
  f=fixture()
  f['sets'][1]['note']='回忆'
  c,p,calls=start(f,375,'light')
  before=read(p)['sets']
  p.get_by_role('button',name='添加器械',exact=True).click()
  p.get_by_role('button',name='添加 倒蹬 倒蹬').click()
  expect(p.get_by_text('未标器械的记录：2026-12-14 · 31 kg 总重 × 10 次 · 待确认')).to_be_visible()
  expect(p.get_by_text('旧记录保留原样，下一组起使用此名称。')).to_be_visible()
  p.get_by_role('textbox',name='器械名称').fill('新腿举器械')
  p.get_by_role('button',name='添加',exact=True).click()
  expect(p.get_by_role('button',name='新腿举器械',exact=True)).to_be_visible()
  assert read(p)['sets']==before
  p.get_by_role('button',name='训练',exact=True).click()
  p.get_by_role('button',name='倒蹬，记一组',exact=True).click()
  form=p.locator('.record-set-sheet')
  expect(form.get_by_role('spinbutton',name='重量',exact=True)).to_have_value('')
  summary=p.locator('.record-set-sheet .more-options summary')
  if not summary.evaluate('e=>e.parentElement.open'): summary.click()
  form.get_by_role('button',name='器械标记（选填）').click()
  p.get_by_role('button',name='新腿举器械',exact=True).click()
  expect(form.get_by_role('button',name='器械标记（选填）')).to_contain_text('新腿举器械')
  expect(form.get_by_role('spinbutton',name='重量',exact=True)).to_have_value('')
  expect(form.locator('.metric-unit').first).to_have_text('kg 总重')
  form.get_by_role('spinbutton',name='重量',exact=True).fill('32')
  expect(form.locator('.set-save')).to_be_disabled()
  form.get_by_role('spinbutton',name='次数',exact=True).fill('10')
  form.locator('.set-save').click()
  expect(form).to_have_count(0)
  saved=read(p)['sets']
  assert saved[:-1]==before and saved[-1]['loadContext']=='machine:新腿举器械' and saved[-1]['weight']==32 and saved[-1]['reps']==10
  assert not calls,calls
  c.close();print('PASS named but unrecorded own map station appears in ordinary record chooser, uncertain old loads remain untouched',flush=True)
  # A friend with history from a different gym must be able to map a new
  # physical station directly, without first adding the previous location.
  prior=fixture()
  prior['sets']=[row('oldgym','preset:machine-shoulder-press','器械推肩','machine:老健身房推肩机','total',25)]
  c,p,calls=start(prior,390,'dark')
  before=read(p)['sets']
  p.get_by_role('button',name='添加器械',exact=True).click()
  dlg=p.get_by_role('dialog',name='添加器械')
  dlg.get_by_role('searchbox').fill('推肩机')
  expect(dlg.get_by_role('button',name='添加 老健身房推肩机 器械推肩')).to_be_visible()
  dlg.get_by_role('button',name='添加 推肩机 器械推肩',exact=True).click()
  dlg.get_by_role('textbox',name='器械名称').fill('新健身房推肩机')
  dlg.get_by_role('button',name='添加',exact=True).click()
  expect(p.get_by_role('button',name='新健身房推肩机',exact=True)).to_be_visible()
  assert len(read(p)['profiles'][0]['gymMap']['stations'])==1
  assert read(p)['sets']==before and not calls
  c.close();browser.close();print('PASS new gym machine can be added directly even with same-action history at old gym',flush=True)
finally:server.shutdown()
