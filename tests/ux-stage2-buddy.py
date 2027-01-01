"""Actual Chromium app UI with synthetic injected collaborator; all external requests blocked."""
from playwright.sync_api import sync_playwright,expect
import os,json
url=os.getenv('STAGE2_BUDDY_HARNESS','http://127.0.0.1:4177/tests/stage2-buddy-harness.html')
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 def open_page(suffix=''):
  c=b.new_context(viewport={'width':375,'height':812})
  c.route('**/*',lambda route:route.continue_() if route.request.url.startswith('http://127.0.0.1:4177') else route.abort())
  q=c.new_page();q.goto(url+suffix);return c,q
 c,q=open_page()
 q.get_by_role('button',name='给谁记，当前：自己').click()
 d=q.get_by_role('dialog',name='给谁记');expect(d).to_be_visible()
 expect(d.get_by_text('未授权人')).to_have_count(0)
 expect(d.get_by_text('本人',exact=True)).to_have_count(0)
 expect(d.get_by_text('已授权代记',exact=True)).to_be_visible()
 d.get_by_role('button',name='搭子乙',exact=False).click()
 expect(q.get_by_role('heading',name='正在给 搭子乙 记训练')).to_be_visible()
 expect(q.get_by_text('上次确认 · 40 kg 总重 × 8 次',exact=False)).to_be_visible()
 expect(q.get_by_role('navigation',name='主导航')).to_have_count(0)
 q.get_by_role('button',name='记组',exact=True).click()
 dlg=q.get_by_role('dialog',name='训练搭子代记')
 expect(dlg.get_by_role('heading',name='帮 搭子乙 记一组')).to_be_visible()
 expect(dlg.get_by_role('spinbutton').nth(0)).to_have_value('') # remote reference is not a prefill
 q.set_viewport_size({'width':320,'height':640})
 weight_input=dlg.get_by_role('spinbutton').nth(0)
 weight_input.fill('112.75')
 dlg.get_by_role('spinbutton').nth(1).fill('8')
 assert weight_input.evaluate('e=>e.scrollWidth<=e.clientWidth+1'), 'full decimal must fit the visible input'
 dlg.get_by_role('button',name='提交一组').click()
 expect(dlg.get_by_text('本组已提交。',exact=False)).to_be_visible()
 dlg.get_by_role('button',name='关闭').click()
 expect(q.get_by_role('heading',name='我代记的组')).to_be_visible()
 q.get_by_role('button',name='修改',exact=True).click()
 edit=q.get_by_label('修改我代记的训练组')
 edit.get_by_role('spinbutton').nth(0).fill('22')
 q.set_viewport_size({'width':320,'height':480}) # shortened viewport, OS keyboard not emulated
 save=edit.get_by_role('button',name='确认修改')
 save.scroll_into_view_if_needed()
 box=save.bounding_box();assert box and box['x']>=0 and box['x']+box['width']<=320 and box['y']>=0 and box['y']+box['height']<=480
 assert q.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
 save.click()
 expect(q.get_by_text('22 kg 总重 × 8 次',exact=True)).to_be_visible()
 assert q.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length")==0
 assert q.evaluate("window.events.filter(x=>x.type==='submit').length")==1
 submitted=q.evaluate("window.events.find(x=>x.type==='submit')")
 assert submitted['owner']=='00000000-0000-4000-8000-000000000002' and submitted['data']['planIntentVersion']==1 and json.loads(submitted['data']['planSlotId'])[0]=='scheme:default:'+submitted['owner']
 assert submitted['data']['loadContext']=='standard-free-weight' and submitted['data']['weight']==112.75
 q.set_viewport_size({'width':375,'height':812})
 assert q.evaluate("window.events.filter(x=>x.type==='edit').length")==1
 q.get_by_role('button',name='切回给自己记').click()
 expect(q.get_by_role('button',name='给谁记，当前：自己')).to_be_visible()
 q.get_by_role('button',name='设置',exact=True).click()
 q.get_by_role('button',name='训练搭子',exact=False).click()
 q.get_by_role('button',name='添加训练搭子').click()
 q.get_by_role('button',name='生成我的邀请码').click()
 expect(q.get_by_label('我的邀请码')).to_have_value('ABCDEF0123456789ABCDEF0123456789')
 q.get_by_label('对方的邀请码').fill('ABCDEF0123456789ABCDEF0123456789')
 q.get_by_role('button',name='同意并成为搭子').click()
 expect(q.get_by_text('已成为训练搭子')).to_be_visible()
 expect(q.get_by_label('对方账号')).to_have_count(0)
 c.close()
 c,q=open_page('?disabled=1');q.get_by_role('button',name='给谁记，当前：自己').click()
 expect(q.get_by_role('dialog',name='给谁记').get_by_text('搭子乙')).to_have_count(0)
 c.close()
 c,q=open_page('?v1=1');q.get_by_role('button',name='给谁记，当前：自己').click()
 q.get_by_role('dialog',name='给谁记').get_by_role('button',name='搭子乙',exact=False).click()
 expect(q.get_by_role('heading',name='今日已同步计划')).to_be_visible();expect(q.get_by_text('99 kg',exact=False)).to_have_count(0)
 c.close()
 c,q=open_page('?units=1')
 q.get_by_role('button',name='给谁记，当前：自己').click()
 q.get_by_role('dialog',name='给谁记').get_by_role('button',name='搭子乙',exact=False).click()
 # Actual displayed values and metadata from the seeded buddy records, not mock assertions.
 for phrase in ['上次确认 · 20 kg/侧 × 10 次（原器械）','上次确认 · 12 kg/只 × 30 米（自由重量）','上次确认 · 助力 25 kg × 6 次（助力器械）',
                '20 kg/侧 × 10 次','自重 × 40 秒','12 kg/只 × 30 米','10 kg/只 × 每侧 8 次',
                '助力 25 kg × 6 次','空杆 × 10 次','自重 × 时长未填']:
  expect(q.get_by_text(phrase,exact=True)).to_be_visible()
 for name,weight_label,reps_label in [
     ('哈克深蹲','重量（kg 每侧）','次数（次）'),
     ('平板支撑',None,'时长（秒）'),
     ('农夫行走','重量（kg 每只）','距离（米）'),
     ('哑铃划船','重量（kg 每只）','每侧次数（次）'),
     ('助力引体向上','助力（kg）','次数（次）'),
     ('平板杠铃卧推',None,'次数（次）')]:
  row=q.locator('.list-row').filter(has=q.get_by_text(name,exact=True)).filter(has=q.get_by_role('button',name='修改',exact=True))
  row.get_by_role('button',name='修改',exact=True).click()
  edit=q.get_by_label('修改我代记的训练组')
  if weight_label:expect(edit.get_by_label(weight_label,exact=True)).to_be_visible()
  else:expect(edit.get_by_role('spinbutton')).to_have_count(1)
  expect(edit.get_by_label(reps_label,exact=True)).to_be_visible()
  if name=='平板支撑':
   edit.get_by_label(reps_label,exact=True).fill('45')
   edit.get_by_role('button',name='确认修改').click()
   expect(q.get_by_text('自重 × 45 秒',exact=True)).to_be_visible()
   assert q.evaluate("window.events.filter(x=>x.type==='edit').at(-1).w===null && window.events.filter(x=>x.type==='edit').at(-1).r===45")
   continue
  edit.get_by_role('button',name='返回',exact=True).click()
 assert q.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length")==0
 c.close();b.close()
 print('PASS actual Stage2 target switch, synched plan, owner isolation, author edit, copy/manual code, capability fail-closed, precise buddy weight/reps/time/distance labels and edit payload')
