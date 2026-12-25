"""Synthetic UI-only preview in real Chromium; no production calls."""
from pathlib import Path
from os import environ
import subprocess,time,urllib.request
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[1]
out=Path(environ.get('PREVIEW_OUT','/tmp/formal-buddy-previews'));out.mkdir(exist_ok=True)
port=4180
url=f'http://127.0.0.1:{port}/tests/training-buddies-preview.html'
proc=subprocess.Popen([str(root/'node_modules/.bin/vite'),'--host','127.0.0.1','--port',str(port)],cwd=root,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
 for t in range(100):
  try: urllib.request.urlopen(url,timeout=.2);break
  except Exception: time.sleep(.1)
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox']); checks=0
  def page_for(width,theme='light',state=''):
   page=b.new_page(viewport={'width':width,'height':760},color_scheme=theme)
   page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(f'http://127.0.0.1:{port}/') else r.abort())
   page.goto(url+f'?theme={theme}&state={state}')
   return page
  for width in [320,375,430]:
   for theme in ['light','dark']:
    page=page_for(width,theme);expect(page.get_by_role('button',name='帮记')).to_be_visible();assert page.evaluate('document.documentElement.scrollWidth===innerWidth');page.screenshot(path=str(out/f'{width}-{theme}-mutual.png'));page.get_by_role('button',name='添加训练搭子').click();expect(page.get_by_label('对方账号')).to_be_visible();page.get_by_label('对方账号').fill('12345678901');page.screenshot(path=str(out/f'{width}-{theme}-invite.png'));page.get_by_role('button',name='发送邀请').click();expect(page.get_by_text('等待对方确认')).to_be_visible();page.get_by_role('button',name='撤回').click();expect(page.get_by_role('button',name='撤回')).to_have_count(0);page.get_by_role('button',name='帮记').click();expect(page.get_by_text('为乙记组（模拟）')).to_be_visible();page.get_by_role('button',name='关闭搭子').click();expect(page.get_by_role('button',name='帮记')).to_have_count(0);page.close();checks+=1
  page=page_for(375,state='incoming');expect(page.get_by_text('申请互相帮记')).to_be_visible();page.screenshot(path=str(out/'375-incoming.png'));page.get_by_role('button',name='确认互相帮记').click();expect(page.get_by_role('button',name='帮记')).to_have_count(2);page.close();checks+=1
  page=page_for(375,state='login');page.get_by_role('button',name='开启训练搭子').click();expect(page.get_by_label('密码')).to_be_visible();page.screenshot(path=str(out/'375-login.png'));page.get_by_label('已有账号').fill('12345678901');page.get_by_label('密码').fill('fake-password');page.get_by_role('button',name='登录并开启').click();expect(page.get_by_role('button',name='帮记')).to_be_visible();page.close();checks+=1
  page=page_for(375,state='app');expect(page.get_by_role('button',name='切换训练人，当前：我')).to_be_visible();page.get_by_role('button',name='切换训练人，当前：我').click();expect(page.get_by_role('heading',name='选择训练人')).to_be_visible();expect(page.get_by_role('button',name='帮记')).to_be_visible();page.screenshot(path=str(out/'375-app-selector.png'));page.get_by_role('button',name='关闭',exact=True).click();expect(page.get_by_role('heading',name='选择训练人')).to_have_count(0,timeout=3000);page.close();checks+=1
  b.close();print(f'Passed {checks} synthetic browser flows, 15 visual previews')
finally:
 proc.terminate();proc.wait(timeout=5)
