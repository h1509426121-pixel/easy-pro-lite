"""Ten independent synthetic real-Chromium training-sheet interaction tests.
No auth or production calls. Run npm ci, set CHROMIUM_PATH if necessary."""
from pathlib import Path
from os import environ
import subprocess,time,urllib.request,traceback
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[1]
port=4183
origin=f'http://127.0.0.1:{port}/'
url=origin+'tests/partner-record-matrix-harness.html'
out=Path(environ.get('MATRIX_OUT','/tmp/partner-record-matrix'));out.mkdir(parents=True,exist_ok=True)
proc=None
try:
 try: urllib.request.urlopen(url,timeout=.3)
 except: proc=subprocess.Popen([str(root/'node_modules/.bin/vite'),'--host','127.0.0.1','--port',str(port)],cwd=root,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 for t in range(100):
  try: urllib.request.urlopen(url,timeout=.2);break
  except Exception: time.sleep(.1)
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'])
  results=[];errors=[]
  def page(width=375,query=''):
   ctx=b.new_context(viewport={'width':width,'height':720},is_mobile=True,has_touch=True,device_scale_factor=1)
   p=ctx.new_page();p.set_default_timeout(6000);p.on('pageerror',lambda e:errors.append(str(e)));p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin) else r.abort());p.goto(url+query)
   p.get_by_role('button',name='开始代记').click();expect(p.get_by_role('heading',name='帮 甲 记一组')).to_be_visible()
   return ctx,p
  def move(p,name='平板杠铃卧推'):
   p.get_by_role('button',name='选择动作').click();p.get_by_label('搜索动作').fill(name);p.get_by_text(name,exact=True).first.click()
   expect(p.get_by_role('button',name='选择动作')).to_be_visible()
   p.wait_for_timeout(250)
  def records(p):return p.evaluate('window.calls')
  def metrics(p):return p.get_by_role('spinbutton')
  def weight(p):return metrics(p).nth(0)
  def reps(p):return metrics(p).nth(1)
  def fill(p,w='12.5',r='8'):weight(p).fill(w);reps(p).fill(r)
  def fold(p):p.get_by_text('更多选项',exact=True).click()
  def case(tag,title,fn,width=375,query=''):
   ctx=None
   try:
    ctx,p=page(width,query);fn(p);results.append((tag,True,title));print(f'PASS {tag} {title}',flush=True)
   except Exception as e:
    results.append((tag,False,title));print(f'FAIL {tag} {title}: {e}',flush=True)
    if ctx:
     try:p.screenshot(path=str(out/f'{tag}-fail.png'))
     except:pass
   finally:
    if ctx:ctx.close()
  def narrow(p):
   move(p);fill(p)
   assert p.evaluate('document.documentElement.scrollWidth===innerWidth')
   rect=p.get_by_role('button',name='提交一组').bounding_box();assert rect and rect['x']>=0 and rect['x']+rect['width']<=320
   assert rect['y']+rect['height']<=720
   p.screenshot(path=str(out/'MB01.png'))
  case('MB01','320px phone: essential form and submit fit screen',narrow,320)
  def dark(p):
   move(p);fold(p);expect(p.get_by_label('日期')).to_be_visible()
   assert p.evaluate('document.documentElement.dataset.theme')=='dark'
   assert p.evaluate('document.documentElement.scrollWidth===innerWidth')
   p.screenshot(path=str(out/'MB02.png'))
  case('MB02','dark mode at 375px, folded options and no horizontal clipping',dark,375,'?dark=1')
  def keyboard(p):
   move(p);weight(p).fill('7.25');weight(p).press('Enter')
   assert reps(p).evaluate('(el)=>document.activeElement===el')
   reps(p).fill('9');reps(p).press('Enter')
   assert not reps(p).evaluate('(el)=>document.activeElement===el')
   assert not records(p)
  case('MB03','keyboard next/done sequence does not submit a group',keyboard)
  def back(p):
   p.get_by_role('button',name='选择动作').click();expect(p.get_by_label('搜索动作')).to_be_visible();p.go_back();expect(p.get_by_label('搜索动作')).to_have_count(0)
   expect(p.get_by_role('heading',name='帮 甲 记一组')).to_be_visible()
   p.go_back();expect(p.get_by_role('heading',name='帮 甲 记一组')).to_have_count(0)
   expect(p.get_by_role('button',name='开始代记')).to_be_visible()
  case('MB04','Android-style browser history back closes child picker before sheet',back)
  def increment(p):
   move(p);fill(p,'12.5','8')
   p.get_by_role('button',name='增加次数').click();expect(reps(p)).to_have_value('9')
   p.get_by_role('button',name='减少次数').click();expect(reps(p)).to_have_value('8')
   reps(p).fill('0');p.get_by_role('button',name='减少次数').click();expect(reps(p)).to_have_value('0')
  case('MB05','increment/decrement remains exact and clamps at zero',increment)
  def hold(p):
   move(p);fill(p,'8','8');btn=p.get_by_role('button',name='增加次数');r=btn.bounding_box();p.mouse.move(r['x']+r['width']/2,r['y']+r['height']/2);p.mouse.down();p.wait_for_timeout(850);p.mouse.up()
   n=int(reps(p).input_value());assert n>9
   p.wait_for_timeout(400);expect(reps(p)).to_have_value(str(n));assert not records(p)
  case('MB06','long press repeats and stops immediately on release',hold)
  def mode(p):
   move(p);fill(p);fold(p);p.get_by_label('计重方式').click()
   opts=p.get_by_role('dialog',name='计重方式')
   # Choose a genuinely unweighted mode from the displayed options.
   target=opts.get_by_text('自重',exact=False).first;target.click();expect(p.get_by_role('spinbutton')).to_have_count(1)
   p.get_by_role('button',name='提交一组').click();expect(p.get_by_text('本组已提交',exact=False)).to_be_visible();assert records(p)[0][2]['weight'] is None and records(p)[0][2]['reps']==8
  case('MB07','switch from weighted to bodyweight cannot retain hidden weight',mode)
  def custom(p):
   p.get_by_role('button',name='选择动作').click();p.get_by_label('搜索动作').fill('专项验收甲九');p.get_by_role('button',name='新增并选择 “专项验收甲九”').click();fill(p,'7.25','11');p.get_by_role('button',name='提交一组').click()
   expect(p.get_by_text('本组已提交',exact=False)).to_be_visible();r=records(p)[0][2];assert r['movementId'].startswith('custom:') and r['movementName']=='专项验收甲九' and r['weight']==7.25
  case('MB08','custom action preserves exact newly entered name and weight',custom)
  def busy(p):
   move(p);fill(p);p.get_by_role('button',name='提交一组').click();expect(p.get_by_role('button',name='正在提交…')).to_be_disabled()
   p.keyboard.press('Escape');expect(p.get_by_role('heading',name='帮 甲 记一组')).to_be_visible();expect(p.get_by_text('正在提交，请等待确认。')).to_be_visible()
   p.evaluate('window.resolveNext()');expect(p.get_by_text('本组已提交',exact=False)).to_be_visible();assert len(records(p))==1
  case('MB09','pending request blocks Escape/duplicate and resumes after ACK',busy,375,'?busy=1')
  def retry(p):
   move(p);fill(p,'14.5','6');p.get_by_role('button',name='提交一组').click();expect(p.get_by_role('button',name='重试确认本组')).to_be_visible()
   assert all(metrics(p).nth(i).is_disabled() for i in range(metrics(p).count()))
   expect(p.get_by_role('button',name='选择动作')).to_be_disabled();p.get_by_role('button',name='重试确认本组').click();expect(p.get_by_text('本组此前已收到',exact=False)).to_be_visible()
   calls=records(p);assert len(calls)==2 and calls[0]==calls[1]
  case('MB10','uncertain acknowledgement locks old values and retries identical group',retry,375,'?failure=1')
  b.close();print('RESULT',sum(ok for _,ok,_ in results),'/',len(results),'page errors',errors,flush=True)
  assert len(results)==10 and all(ok for _,ok,_ in results) and not errors
finally:
 if proc:proc.terminate();proc.wait(timeout=5)
