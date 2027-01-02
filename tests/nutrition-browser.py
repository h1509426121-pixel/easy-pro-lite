"""Real isolated browser, synthetic profiles only; never sends online requests."""
from datetime import datetime,timezone,timedelta
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from pathlib import Path
import os,sys,json
from playwright.sync_api import sync_playwright,expect
from ux_first_launch import legacy_document,seed_legacy
dist,out=map(lambda x:Path(x).resolve(),sys.argv[1:3]);out.mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(dist)));Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
tz=timezone(timedelta(hours=8))
def open_nutrition(p):
 p.get_by_role('button',name='数据',exact=True).click()
 p.get_by_role('button',name='今日营养',exact=True).click()
 s=p.get_by_role('dialog',name='今日营养')

 try: expect(s.get_by_role('combobox',name='早餐')).to_be_visible()
 except: print('PAGE',p.locator('body').inner_text()[:1000]);p.screenshot(path=str(out/'failure.png'));raise
 return s
def check(w,h,dark,large,browser):
 doc=legacy_document('合成何');doc['profiles'].append({'id':'synthetic-yu','name':'合成玉','gymMode':'generic'})
 c=browser.new_context(viewport={'width':w,'height':h},is_mobile=True,has_touch=True,locale='zh-CN',timezone_id='Asia/Shanghai',color_scheme='dark' if dark else 'light',service_workers='block',accept_downloads=True)
 c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
 p=c.new_page();p.set_default_timeout(7000);errors=[];p.on('pageerror',lambda e:(errors.append(str(e)),print('PAGE_ERROR',e)))
 p.clock.set_fixed_time(datetime(2027,1,3,3,59,tzinfo=tz));seed_legacy(p,doc);p.goto(url)
 # Existing health DB must remain unchanged.
 p.evaluate("""async()=>{await new Promise((ok,fail)=>{const q=indexedDB.open('easy-pro-health-v1',2);q.onupgradeneeded=()=>q.result.createObjectStore('records',{keyPath:'id'});q.onsuccess=()=>{const db=q.result,t=db.transaction('records','readwrite');t.objectStore('records').put({id:'old',value:75});t.oncomplete=()=>{db.close();ok()};t.onerror=fail};q.onerror=fail})}""")
 if large:p.add_style_tag(content='html{font-size:125%!important}')
 before=p.evaluate("localStorage.getItem('easy-pro-store-v1')")
 s=open_nutrition(p)
 expect(s.get_by_label('营养日期')).to_have_attribute('data-date','2027-01-02')
 expect(s.get_by_role('button',name='休息日',exact=True)).to_have_attribute('aria-pressed','true')
 s.get_by_role('button',name='训练日',exact=True).click()
 expect(s.get_by_role('button',name='练前香蕉',exact=True)).to_be_visible()
 s.get_by_role('combobox',name='早餐').select_option('standard')
 expect(s.get_by_role('combobox',name='早餐')).to_have_value('standard')
 s.get_by_role('button',name='加餐',exact=True).click()
 expect(s.get_by_role('button',name='加餐',exact=True)).to_have_attribute('aria-pressed','true')
 s.get_by_role('combobox',name='午餐').select_option('heavy_oil_sodium')
 expect(s.locator('.nutrition-status [data-status=idle]')).to_have_count(3)
 expect(s.get_by_text('蛋白量待估')).to_be_visible()
 s.get_by_role('combobox',name='晚餐').select_option('chicken')
 expect(s.get_by_text('晚餐少油少酱，鸡肉或虾仁可清淡做。')).to_be_visible()
 s.get_by_text('营养估算（选填）',exact=True).click()
 for label,val in [('食物蛋白（不含乳清，g）','100'),('每勺乳清蛋白（g）','24'),('已摄入钙（mg）','800'),('已摄入钠（mg）','2100')]:s.get_by_label(label,exact=True).fill(val)
 s.get_by_role('button',name='保存估算').click()
 expect(s.get_by_text('估计可补1勺',exact=True)).to_be_visible()
 expect(s.locator('.nutrition-status [data-status=red]')).to_have_count(1)
 expect(s.locator('.nutrition-status [data-status=green]')).to_have_count(1)
 s.get_by_text('营养估算（选填）',exact=True).click()
 if w==390:
  # Capture the actual full scrolled drawer as a long screenshot by resizing only
  # the browser viewport, then restore 390x844 for normal interactions.
  s.locator('.nutrition-body').evaluate('e=>e.scrollTop=0')
  p.screenshot(path=str(out/'01-heavy-lunch-screen.png'),animations='disabled')
  p.set_viewport_size({'width':w,'height':1800})
  s.locator('.nutrition-body').evaluate('e=>e.scrollTop=0')
  p.screenshot(path=str(out/'01-heavy-lunch-full.png'),animations='disabled')
  p.set_viewport_size({'width':w,'height':h})
  s.get_by_text('食品安全',exact=True).click()
  s.locator('.nutrition-body details').filter(has_text='提前冷藏解冻').scroll_into_view_if_needed()
  p.screenshot(path=str(out/'02-food-safety.png'),animations='disabled')
  s.get_by_text('食品安全',exact=True).click()
 s.get_by_role('button',name='甘氨酸镁',exact=True).click()
 expect(s.get_by_role('button',name='甘氨酸镁',exact=True)).to_have_attribute('aria-pressed','true')
 expect(s.get_by_role('button',name='冻肉已移至冷藏',exact=True)).to_have_attribute('aria-pressed','false')
 s.get_by_role('button',name='冻肉已移至冷藏',exact=True).click()
 expect(s.get_by_role('button',name='冻肉已移至冷藏',exact=True)).to_have_attribute('aria-pressed','true')
 s.get_by_role('button',name='+500',exact=True).click();s.get_by_role('button',name='+500',exact=True).click()
 expect(s.locator('.nutrition-water strong')).to_have_text('1000')
 s.get_by_role('button',name='减500毫升').click();expect(s.locator('.nutrition-water strong')).to_have_text('500')
 p.screenshot(path=str(out/f'{w}-water.png'),animations='disabled')
 assert not s.evaluate("e=>e.scrollWidth>e.clientWidth+1")
 assert not s.locator('.nutrition-status').evaluate("e=>e.scrollWidth>e.clientWidth+1 || [...e.children].some(x=>x.scrollWidth>x.clientWidth+1)")
 s.locator('.nutrition-body').evaluate('e=>e.scrollTop=0');p.wait_for_timeout(200)
 p.screenshot(path=str(out/f'{w}-overview.png'),animations='disabled')
 # Native IDB persists and does not change training or existing health store.
 assert p.evaluate("localStorage.getItem('easy-pro-store-v1')")==before
 assert p.evaluate("""async()=>await new Promise((ok,fail)=>{const q=indexedDB.open('easy-pro-health-v1',2);q.onsuccess=()=>{const db=q.result,r=db.transaction('records').objectStore('records').get('old');r.onsuccess=()=>{ok(r.result.value);db.close()};r.onerror=fail};q.onerror=fail})""")==75
 if w==390:
  # Live offline writes, storage denial and retry. No fake success.
  c.set_offline(True);s.get_by_role('button',name='肌酸',exact=True).click();expect(s.get_by_role('button',name='肌酸',exact=True)).to_have_attribute('aria-pressed','true');c.set_offline(False)
  p.evaluate("()=>{window.realTx=IDBDatabase.prototype.transaction;IDBDatabase.prototype.transaction=function(names,mode,...args){if(this.name==='easy-pro-nutrition-v1'&&mode==='readwrite')throw Error('fixture storage denied');return window.realTx.call(this,names,mode,...args)}}")
  s.get_by_role('button',name='鱼油 + D3',exact=True).click();expect(s.get_by_role('alert')).to_contain_text('未保存');expect(s.get_by_role('button',name='鱼油 + D3',exact=True)).to_have_attribute('aria-pressed','false')
  p.evaluate('()=>{IDBDatabase.prototype.transaction=window.realTx}')
  s.get_by_role('button',name='鱼油 + D3',exact=True).click();expect(s.get_by_role('button',name='鱼油 + D3',exact=True)).to_have_attribute('aria-pressed','true')
  s.get_by_text('备注与备份',exact=True).click()
  # Headless browser cannot display a native save dialog; exercise standard browser download fallback.
  p.evaluate('()=>{window.showSaveFilePicker=undefined}')
  with p.expect_download() as download: s.get_by_role('button',name='导出备份').click()
  artifact=out/'synthetic-nutrition-backup.json';download.value.save_as(str(artifact));obj=json.loads(artifact.read_text());assert obj['format']=='easy-pro-nutrition-backup-v1' and obj['rows'][0]['fields']['waterMl']==500
  assert obj['rows'][0]['fields']['estimate']['foodProteinG']==100 and obj['rows'][0]['fields']['meals.lunch']=='heavy_oil_sodium'
  assert obj['rows'][0]['fields']['meals.dinner']=='chicken'
  s.get_by_label('恢复营养备份').set_input_files(str(artifact));expect(s.get_by_text('1 天营养记录，仅补充缺失日期。')).to_be_visible()
  s.get_by_role('button',name='确认补充').click();expect(s.get_by_text('已补充 0 天，已有记录不变。')).to_be_visible()
  expect(s.get_by_role('button',name='鱼油 + D3',exact=True)).to_have_attribute('aria-pressed','true')
  assert p.evaluate("localStorage.getItem('easy-pro-store-v1')")==before
  print('PASS offline write + storage denial + retry + real download and restore existing day')
 s.get_by_role('button',name='关闭',exact=True).click();p.wait_for_timeout(280);p.reload()
 s=open_nutrition(p);expect(s.get_by_role('combobox',name='早餐')).to_have_value('standard');expect(s.locator('.nutrition-water strong')).to_have_text('500')
 # Date shift while sheet open. History date stays pinned; current logical day follows rollover.
 p.clock.set_fixed_time(datetime(2027,1,3,4,0,tzinfo=tz));p.evaluate("document.dispatchEvent(new Event('resume'))")
 expect(s.get_by_label('营养日期')).to_have_attribute('data-date','2027-01-03')
 expect(s.get_by_role('combobox',name='早餐')).to_have_value('')
 s.get_by_role('button',name='前一天',exact=True).click();expect(s.get_by_role('combobox',name='早餐')).to_have_value('standard')
 p.clock.set_fixed_time(datetime(2027,1,4,4,0,tzinfo=tz));p.evaluate("document.dispatchEvent(new Event('resume'))")
 expect(s.get_by_label('营养日期')).to_have_attribute('data-date','2027-01-02')
 s.get_by_role('button',name='关闭',exact=True).click();p.wait_for_timeout(280)
 p.get_by_role('button',name='切换训练人，当前：合成何').click();expect(p.get_by_role('button',name='切换训练人，当前：合成玉')).to_be_visible()
 s=open_nutrition(p);s.get_by_label('营养日期').click();p.get_by_role('dialog',name='选择营养日期').get_by_role('button',name='1月2日',exact=False).click();expect(s.get_by_role('combobox',name='早餐')).to_have_value('')
 if w==390:
  s.get_by_text('备注与备份',exact=True).click();s.get_by_label('恢复营养备份').set_input_files(str(out/'synthetic-nutrition-backup.json'));expect(s.get_by_text('不是当前档案的营养备份',exact=True)).to_be_visible()
 assert not errors,errors
 c.close();print(f'PASS {w}x{h} dark={dark} large={large}: real IDB, legacy data, check-ins, date rollover, profile isolation')
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox'])
 for args in [(320,640,True,True),(360,800,False,False),(375,812,False,True),(375,812,True,True),(390,844,False,False),(414,896,True,False),(430,932,False,True)]: check(*args,b)
 b.close()
