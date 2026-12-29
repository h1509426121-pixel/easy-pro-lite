"""Actual simplified release UI: synthetic data only, no real network."""
import json, runpy, unittest
from pathlib import Path
from playwright.sync_api import expect
from ux_first_launch import legacy_document, seed_legacy
Shell=runpy.run_path(str(Path(__file__).with_name('fix-shell-ui.test.py')))['TestShell']
DOC='easy-pro-store-v1';CLOUD='easy-pro-cloud-v1'
class Simplified(unittest.TestCase):
    setUpClass=classmethod(Shell.setUpClass.__func__)
    tearDownClass=classmethod(Shell.tearDownClass.__func__)
    def test_pair_settings_and_preserved_local_records(self):
        d=legacy_document('合成甲');a=d['profiles'][0]['id'];b='synthetic-other'
        d['profiles'].append({'id':b,'name':'合成乙','gymMode':'generic'})
        d['plans'].append({**d['plans'][0],'id':'scheme:default:'+b,'profileId':b})
        row={'id':'kept-fixture-set','profileId':b,'day':'2026-12-29','movementId':'preset:leg-press','movementName':'倒蹬','mode':'total','weight':20,'reps':12,'createdAt':'2026-12-29T01:00:00.000Z','updatedAt':'2026-12-29T01:00:00.000Z'}
        d['sets']=[row]
        p=self.browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai');calls=[]
        def route(r):
            if r.request.url.startswith(self.url):r.continue_()
            else:calls.append(r.request.url);r.abort()
        try:
            p.route('**/*',route);p.clock.install(time='2026-12-29T19:00:00+08:00');seed_legacy(p,d);p.goto(self.url)
            p.get_by_role('button',name='切换训练人，当前：合成甲').click()
            expect(p.get_by_role('button',name='切换训练人，当前：合成乙')).to_be_visible()
            baseline=p.evaluate('localStorage.getItem("'+DOC+'")')
            p.get_by_role('button',name='设置',exact=True).click()
            root=p.locator('[data-settings-view=main][data-simple-sharing=true]');expect(root).to_be_visible()
            self.assertEqual(root.locator('.list-row .list-title').all_text_contents(),['外观','账号与备份','反馈建议','关于 Easy Pro'])
            expect(root.get_by_text('当前训练人',exact=False)).to_be_visible()
            root.locator('.profile-card').click()
            profiles=p.locator('[data-settings-view=profiles]');expect(profiles).to_be_visible()
            expect(profiles.get_by_text('添加训练人',exact=True)).to_have_count(0)
            p.get_by_role('button',name='返回',exact=True).click();expect(root).to_be_visible()
            p.get_by_role('button',name='账号与备份',exact=False).click()
            backup=p.locator('[data-settings-view=backup]');expect(backup).to_be_visible()
            expect(backup.get_by_text('搭子同步',exact=True)).to_be_visible()
            expect(backup.get_by_text('双人同步',exact=True)).to_have_count(0)
            expect(backup.get_by_role('button',name='关闭同步')).to_have_count(0)
            expect(backup.get_by_role('button',name='恢复搭子同步',exact=True)).not_to_be_visible()
            expect(backup.get_by_text('登录账号',exact=True)).not_to_be_visible()
            expect(backup.get_by_text('导出备份文件',exact=True)).to_be_visible();expect(backup.get_by_text('从文件恢复',exact=True)).to_be_visible()
            for hidden in ('训练搭子','添加搭子','复制恢复码','恢复原同步','立即同步'):
                expect(backup.get_by_text(hidden,exact=True)).to_have_count(0)
            backup.get_by_text('更多连接选项',exact=True).click()
            backup.get_by_role('button',name='恢复搭子同步').click()
            expect(backup.get_by_label('本人已有账号')).to_be_visible();expect(backup.get_by_role('button',name='登录并开启共享')).to_be_disabled()
            backup.get_by_role('button',name='取消',exact=True).click()
            p.get_by_role('button',name='关闭',exact=True).click()
            self.assertEqual(p.evaluate('localStorage.getItem("'+DOC+'")'),baseline)
            self.assertEqual(calls,[])
            self.assertEqual(p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.map(x=>x.id)"),[row['id']])
            p.reload();expect(p.get_by_role('button',name='切换训练人，当前：合成乙')).to_be_visible()
        finally:p.close()
    def test_fresh_guest_no_pair_or_invites_but_backup_and_training_remain(self):
        p=self.browser.new_page(viewport={'width':320,'height':790},is_mobile=True,has_touch=True)
        try:
            p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(self.url) else r.abort());p.goto(self.url)
            p.get_by_role('button',name='设置',exact=True).click()
            main=p.locator('[data-settings-view=main][data-simple-sharing=true]');expect(main).to_be_visible()
            expect(main.get_by_text('训练搭子',exact=True)).to_have_count(0)
            main.get_by_text('账号与备份',exact=True).click()
            backup=p.locator('[data-settings-view=backup]');expect(backup.get_by_text('登录账号',exact=True)).to_be_visible();expect(backup.get_by_text('导出备份文件',exact=True)).to_be_visible()
            expect(backup.get_by_role('button',name='恢复搭子同步')).to_have_count(0)
            expect(backup.get_by_role('button',name='恢复双人同步')).to_have_count(0)
            p.get_by_role('button',name='关闭',exact=True).click()
            expect(p.get_by_role('button',name='设置',exact=True)).to_be_visible()
        finally:p.close()
del Shell
if __name__=='__main__':unittest.main()
