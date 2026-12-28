"""Release account-plan transfer, using synthetic V4 backend only.
No live backend, no owner migration, no credential or full backup in plan file."""
import runpy,os,json
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
base=runpy.run_path(str(Path(__file__).with_name('ux-friend-trial-stage1.py')))
f=base['f'];btn=base['btn'];scope=f['scoped']()
def d(p):return f['doc'](p,scope)
def active(p):return next(x for x in d(p)['plans'] if x.get('active'))
def dlg(p,n):return p.get_by_role('dialog',name=n,exact=True)
def go(p,n):btn(p,'方案管理').click();btn(dlg(p,'方案管理'),n).click()
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--no-sandbox','--disable-dev-shm-usage'])
  c,p=base['ctx_page'](b)
  try:
   c.grant_permissions(['clipboard-read','clipboard-write'])
   p.goto(base['URL']);base['save_first'](p);guest=base['raw'](p)
   base['entry'](p);p.get_by_text('没有账号？注册',exact=True).click()
   f['enter_credentials'](p,f['NAME'],f['PASSWORD'])
   p.locator('.settings-auth-form button[type=submit]').click()
   expect(p.get_by_role('heading',name='带上本机训练记录？',exact=True)).to_be_visible(timeout=45000)
   btn(p,'暂不合并').click()
   expect(p.locator('[data-settings-view=backup]')).to_be_visible(timeout=45000)
   p.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
   p.get_by_role('tab',name='周计划').click();btn(p,'方案管理').click()
   expect(dlg(p,'方案管理').locator('.picker-list button')).to_have_text(['新建计划','导入计划','复制给 AI'])
   btn(dlg(p,'方案管理'),'新建计划').click();dlg(p,'新建计划').get_by_role('button',name='通用四日计划',exact=False).click()
   expect(btn(p,'当前生效方案')).to_contain_text('通用四日计划')
   before=d(p);pid=f['A'];before_id=active(p)['id']
   go(p,'导出计划');btn(dlg(p,'导出计划'),'复制内容').click();expect(dlg(p,'导出计划').get_by_text('已复制',exact=False)).to_be_visible()
   raw=p.evaluate('navigator.clipboard.readText()');plan=json.loads(raw)
   assert plan['format']=='easy-pro-week-v1' and pid not in raw and f['PASSWORD'] not in raw and 'profiles' not in plan and 'sets' not in plan
   btn(dlg(p,'导出计划'),'关闭').click()
   go(p,'导入计划')
   with p.expect_file_chooser() as fc:btn(dlg(p,'导入计划'),'选择文件').click()
   fc.value.set_files({'name':'plan.json','mimeType':'application/json','buffer':raw.encode()})
   preview=dlg(p,'计划预览');expect(preview).to_be_visible()
   assert d(p)==before and base['raw'](p)==guest
   btn(preview,'启用计划').click();expect(preview).not_to_be_visible()
   new_id=active(p)['id'];assert new_id!=before_id and active(p)['name']=='通用四日计划 2'
   assert d(p)['sets']==before['sets'] and base['raw'](p)==guest
   f['wait_until'](p,lambda:('scheme',new_id) in f['row_map'](),'new plan did not sync')
   synced=f['row_map']()[('scheme',new_id)]['value'];assert synced['profileId']==pid and synced['days']==active(p)['days']
   assert f['cloud_sets']()=={} and all(x.get('profileId')==pid for x in d(p)['plans'])
   p.reload();expect(btn(p,'设置')).to_be_visible(timeout=45000)
   assert active(p)['id']==new_id and base['raw'](p)==guest and not f['unknown'] and not f['page_errors']
   print('PASS bound account: plan-only export and confirmed file import, own scoped sync, no guest/record writes',flush=True)
  finally:c.close();b.close()
finally:f['server'].shutdown();f['server'].server_close()
