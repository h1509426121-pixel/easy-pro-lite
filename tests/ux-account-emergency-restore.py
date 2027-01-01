"""Actual production-mode browser; synthetic V4 account server only."""
import json,os,runpy
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
base=runpy.run_path(str(Path(__file__).with_name('ux-friend-trial-stage1.py')))
f=base['f'];btn=base['btn'];raw=base['raw'];scope=f['scoped']()
ART=Path(os.environ.get('EMERGENCY_SCREENSHOTS','/tmp/backup65-evidence'));ART.mkdir(parents=True,exist_ok=True)
def download(p):
 with p.expect_download() as result:btn(p,'导出备份文件').click()
 return json.loads(Path(result.value.path()).read_text())
def choose(p,value,name='synthetic-backup.json'):
 p.get_by_label('从文件恢复',exact=True).set_input_files({'name':name,'mimeType':'application/json','buffer':json.dumps(value,ensure_ascii=False).encode()})
def close(p):
 p.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
def open_backup(p):
 btn(p,'设置').click();p.get_by_text('账号与备份',exact=True).click()
 expect(p.locator('[data-settings-view=backup]')).to_be_visible()
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--no-sandbox','--disable-dev-shm-usage'])
  c,p=base['ctx_page'](b)
  try:
   p.goto(base['URL']);first=base['save_first'](p);source=raw(p)
   base['entry'](p);p.get_by_text('没有账号？注册',exact=True).click()
   f['enter_credentials'](p,f['NAME'],f['PASSWORD']);p.locator('.settings-auth-form button[type=submit]').click()
   expect(p.get_by_role('heading',name='带上本机训练记录？',exact=True)).to_be_visible(timeout=45000)
   btn(p,'带过去').click();expect(p.locator('[data-settings-view=backup]')).to_be_visible(timeout=45000)
   expected={first['id']:{**first,'profileId':f['A']}}
   f['wait_until'](p,lambda:f['cloud_sets']()==expected,'initial account records')
   exported=download(p);assert exported['ownerId']==f['A'] and exported['document']['sets']==list(expected.values())
   p.screenshot(path=str(ART/'01-backup-online.png'),animations='disabled')
   before=raw(p,scope);push_before=f['count_rpc']('easy_v4_lite_sync_push')
   wrong={**exported,'ownerId':'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'}
   choose(p,wrong);expect(p.get_by_role('alert').filter(has_text='不是当前账号')).to_be_visible()
   assert raw(p,scope)==before
   regular={**expected[first['id']],'id':'synthetic-emergency-restored','weight':31}
   conflict={**expected[first['id']],'weight':999}
   recover={**exported,'document':{**exported['document'],'sets':[conflict,regular]}}
   choose(p,recover)
   expect(p.get_by_role('group',name='恢复前请确认')).to_be_visible()
   expect(p.get_by_text('可补入：1 组训练',exact=True)).to_be_visible()
   expect(p.get_by_text('1 项内容不同，保留当前记录。',exact=True)).to_be_visible()
   p.screenshot(path=str(ART/'02-backup-review.png'),animations='disabled')
   btn(p,'取消').click();assert raw(p,scope)==before and f['cloud_sets']()==expected
   choose(p,recover);btn(p,'确认补入').click()
   expect(p.get_by_text('已补入 1 项。核对后可恢复账号同步。',exact=True)).to_be_visible()
   want={**expected,regular['id']:regular}
   assert f['local_sets'](p)==want and raw(p)==source
   device_key=f'easy-pro-lite-account-v2:{f["A"]}:easy-pro-device-v1'
   assert json.loads(raw(p,device_key))['accountSyncPaused'] is True
   assert f['count_rpc']('easy_v4_lite_sync_push')==push_before and f['cloud_sets']()==expected
   p.screenshot(path=str(ART/'03-restored-paused.png'),animations='disabled')
   btn(p,'自动同步').click();btn(p,'恢复账号同步').click()
   f['wait_until'](p,lambda:f['cloud_sets']()==want,'explicit resumption uploaded only restored row')
   choose(p,recover);expect(p.get_by_text('没有需要补入的新记录。',exact=True)).to_be_visible()
   assert not btn(p,'确认补入').count();assert f['local_sets'](p)==want
   p.get_by_role('group',name='恢复前请确认').get_by_role('button',name='关闭',exact=True).click()
   close(p)
   print('PASS online same-owner recovery: wrong owner rejected, preview/cancel no writes, exact missing row added, conflicting row kept, paused until explicit resume, repeat no duplicates',flush=True)
   # Emulate offline OS while serving local static assets; all server traffic
   # remains intercepted. Record an actual extra group before emergency export.
   p.add_init_script("Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false})")
   p.reload();expect(btn(p,'设置')).to_be_visible(timeout=45000)
   # Use a new record from the verified cached owner. No RPC is allowed.
   before_calls=len(f['calls'])
   base['select_machine_curl'](p) if btn(p,'查找动作').is_visible() else btn(p,'器械弯举，记一组').click()
   sheet=p.locator('.record-set-sheet')
   sheet.get_by_role('spinbutton',name='重量',exact=True).fill('27')
   sheet.get_by_role('spinbutton',name='次数',exact=True).fill('11')
   sheet.locator('.set-save').click();base['wait_count'](p,3,scope)
   open_backup(p)
   expect(p.get_by_text('等待联网',exact=True)).to_be_visible()
   expect(p.get_by_text('联网后可用',exact=True)).to_be_visible()
   expect(p.locator('input[type=file]:visible')).to_have_count(0)
   localfile=download(p);assert localfile['ownerId']==f['A'] and {r['id']:r for r in localfile['document']['sets']}==f['local_sets'](p)
   assert len(localfile['document']['sets'])==3 and f['cloud_sets']()==want and len(f['calls'])==before_calls and raw(p)==source
   assert 'test-access' not in json.dumps(localfile) and 'test-refresh' not in json.dumps(localfile)
   p.screenshot(path=str(ART/'04-backup-offline.png'),animations='disabled')
   print('PASS offline local export: includes unsynced new set, same owner, no credentials or network, restore requires verified online access',flush=True)
   # A second device verifies the same account, restores the canonical cloud,
   # then reviews the same backup at a narrow dark viewport.
   for width,theme in [(320,'dark'),(430,'light')]:
    d,q=base['ctx_page'](b,width,theme)
    try:
     q.goto(base['URL']);base['entry'](q);f['enter_credentials'](q,f['NAME'],f['PASSWORD'])
     q.locator('.settings-auth-form button[type=submit]').click()
     btn(q,'恢复账号记录').click(timeout=45000)
     expect(q.locator('[data-settings-view=backup]')).to_be_visible(timeout=45000)
     assert f['local_sets'](q)==want
     choose(q,recover,'a'*100+'-synthetic-backup.json')
     expect(q.get_by_text('没有需要补入的新记录。',exact=True)).to_be_visible()
     assert q.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
     assert q.locator('.account-backup-review').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
     q.screenshot(path=str(ART/f'05-narrow-{width}-{theme}.png'),animations='disabled')
     assert f['local_sets'](q)==want
    finally:d.close()
   print('PASS second-device recovery and 320/430px long filename review in light/dark',flush=True)
   assert not f['unknown'] and not f['page_errors'],(f['unknown'],f['page_errors'])
  finally:c.close();b.close()
finally:f['server'].shutdown();f['server'].server_close()
