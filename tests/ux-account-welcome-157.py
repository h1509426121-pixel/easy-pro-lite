"""UI contract only (no real auth, no real network or training data)."""
from pathlib import Path
from os import environ
import subprocess,time,urllib.request
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[1]
port=4187
base=f'http://127.0.0.1:{port}/'
url=base+'tests/account-welcome-157-preview.html'
proc=subprocess.Popen([str(root/'node_modules/.bin/vite'),'--host','127.0.0.1','--port',str(port),'--strictPort'],cwd=root,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
 for t in range(100):
  try: urllib.request.urlopen(url,timeout=.3);break
  except Exception: time.sleep(.1)
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
  for width in (320,375,430):
   for theme in ('light','dark'):
    c=b.new_context(viewport={'width':width,'height':760},color_scheme=theme,is_mobile=True,has_touch=True)
    c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base) else r.abort())
    page=c.new_page();page.goto(url)
    expect(page.get_by_label('账号名',exact=True)).to_be_visible()
    expect(page.get_by_label('密码',exact=True)).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.get_by_label('账号名',exact=True).fill('ＸｉａｏＷａｎｇ')
    page.get_by_label('密码',exact=True).fill('short')
    page.get_by_role('button',name='开始使用',exact=True).click();expect(page.get_by_role('alert')).to_have_text('密码至少 8 位')
    page.get_by_label('密码',exact=True).fill('synthetic-password')
    page.get_by_role('button',name='显示密码').click();expect(page.get_by_label('密码',exact=True)).to_have_attribute('type','text')
    page.get_by_role('button',name='隐藏密码').click();expect(page.get_by_label('密码',exact=True)).to_have_attribute('type','password')
    page.set_viewport_size({'width':width,'height':340})
    page.get_by_role('button',name='开始使用',exact=True).scroll_into_view_if_needed()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.get_by_role('button',name='开始使用',exact=True).click()
    expect(page.get_by_role('heading',name='如何开始训练？')).to_be_visible()
    assert page.evaluate('window.syntheticCallCount===undefined&&localStorage.length===0')
    page.set_viewport_size({'width':width,'height':760})
    page.get_by_role('button',name='自由训练',exact=True).click()
    expect(page.get_by_role('status')).to_have_text('注册：xiaowang：skip')
    expect(page.get_by_role('button',name='我的账号：xiaowang')).to_be_visible()
    assert page.evaluate('window.syntheticCallCount===1&&localStorage.length===0')
    c.close()
  c=b.new_context(viewport={'width':375,'height':760});c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base) else r.abort());page=c.new_page();page.goto(url)
  page.get_by_role('button',name='已有账号？登录').click()
  expect(page.get_by_role('heading',name='登录账号')).to_be_visible()
  page.get_by_label('账号名',exact=True).fill('hanyu')
  page.get_by_label('密码',exact=True).fill('wrong-password')
  page.get_by_role('button',name='登录',exact=True).click();expect(page.get_by_role('alert')).to_have_text('请检查账号和密码')
  page.get_by_label('密码',exact=True).fill('synthetic-password')
  page.get_by_role('button',name='登录',exact=True).click();expect(page.get_by_role('status')).to_have_text('登录：hanyu：')
  assert page.evaluate('window.syntheticCallCount===2&&localStorage.length===0')
  c.close()
  c=b.new_context(viewport={'width':320,'height':760});c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base) else r.abort());page=c.new_page();page.goto(url)
  page.get_by_role('button',name='已有账号？登录').click()
  page.get_by_label('账号名',exact=True).fill('hanyu')
  page.get_by_role('button',name='忘记密码？').click()
  expect(page.get_by_label('账号名',exact=True)).to_have_value('hanyu')
  expect(page.get_by_label('怎样找回密码')).to_contain_text('私下联系')
  expect(page.get_by_label('怎样找回密码')).to_contain_text('15 分钟内有效')
  page.get_by_label('重置码',exact=True).fill('r4.'+'a'*64)
  page.get_by_label('新密码',exact=True).fill('synthetic-password')
  page.get_by_role('button',name='重置密码',exact=True).click()
  expect(page.get_by_role('heading',name='登录账号')).to_be_visible()
  expect(page.get_by_label('账号名',exact=True)).to_have_value('hanyu')
  expect(page.get_by_label('密码',exact=True)).to_have_value('')
  expect(page.get_by_text('密码已重置，请登录。')).to_be_visible()
  assert page.evaluate('window.syntheticResetCount===1&&window.syntheticCallCount===undefined&&localStorage.length===0')
  c.close();b.close()
  print('Passed 8 synthetic account welcome/browser flows')
finally:
 proc.terminate();proc.wait(timeout=5)
