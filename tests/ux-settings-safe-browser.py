"""真实构建的设置安全回归；使用合成训练档案，外部请求阻断，RPC 局部模拟。
npm run build; CHROMIUM_PATH=/path/to/chromium python tests/ux-settings-safe-browser.py"""
import json
import runpy
import unittest
from pathlib import Path
from playwright.sync_api import expect
from ux_first_launch import seed_legacy
from browser_rpc_fixture import RPC_ENDPOINT, mock_training_rpc

fixture=runpy.run_path(str(Path(__file__).with_name("fix-shell-ui.test.py")))

class SettingsSafety(unittest.TestCase):
    setUpClass=classmethod(fixture["TestShell"].setUpClass.__func__)
    tearDownClass=classmethod(fixture["TestShell"].tearDownClass.__func__)
    tearDown=fixture["TestShell"].tearDown

    def setUp(self):
        fixture["TestShell"].setUp(self)
        self.p=self.page
        self.p.set_default_timeout(3500)
        self.p.clock.install(time="2026-12-25T12:00:00")
        self.payload=[]
        mock_training_rpc(self.p, pull=lambda:self.payload)

    def seed(self, cloud=True):
        p=self.p
        seed_legacy(p)
        p.goto(self.url)
        p.get_by_role('button',name='设置',exact=True).wait_for()
        p.evaluate("""([cloud, endpoint])=>{
          const key='easy-pro-store-v1',d=JSON.parse(localStorage.getItem(key))
          d.profiles=[{id:'a',name:'合成甲'},{id:'b',name:'合成乙'}]
          d.plans=d.profiles.map(profile=>({...d.plans[0],profileId:profile.id,id:'plan-'+profile.id,updatedAt:'2026-12-01T00:00:00Z'}))
          d.sets=[{id:'set-a',profileId:'a',day:'2026-12-25',movementId:'preset:bench-press',movementName:'平板杠铃卧推',mode:'total',equipmentId:'eq-29',reps:8,weight:20,perSide:false,note:'',updatedAt:'2026-12-25T01:00:00Z'}]
          localStorage.setItem(key,JSON.stringify(d))
          if(cloud)localStorage.setItem('easy-pro-cloud-v1',JSON.stringify({endpoint,anonKey:'fixture',roomKey:'local-fixture',cursor:1,stamps:{},lastPushAt:'2026-12-01T00:00:00Z'}))
        }""",[cloud, RPC_ENDPOINT])
        p.reload()
        p.get_by_role('button',name='设置',exact=True).click()

    def profiles(self): self.p.locator('.profile-card').click()
    def document(self): return self.p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")
    def cloud(self): return self.p.evaluate("JSON.parse(localStorage.getItem('easy-pro-cloud-v1'))")

    def menu(self, profile, option):
        self.p.get_by_role('button',name=profile+' 更多操作').click()
        self.p.get_by_role('dialog',name=profile).get_by_role('button',name=option,exact=False).click()

    def pull(self,kind,id,payload,condition,deleted=False):
        stamp='2026-12-25T13:00:00Z'
        self.payload.append(dict(kind=kind,item_id=id,rev=2+len(self.payload),updated_at=stamp,deleted=deleted,payload=payload))
        self.p.clock.fast_forward(6100)
        self.p.evaluate("window.dispatchEvent(new Event('online'))")
        self.p.wait_for_function(condition)

    def revision(self):
        updated={**self.document()['sets'][0],'weight':44,'updatedAt':'2026-12-25T13:00:00Z'}
        self.pull('set','set-a',updated,"JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets[0]?.weight===44")

    def test_last_profile_cannot_be_deleted_after_other_remote_delete(self):
        self.seed();self.profiles();self.menu('合成甲','删除')
        self.pull('profile','b',None,"JSON.parse(localStorage.getItem('easy-pro-store-v1')).profiles.length===1",deleted=True)
        self.p.get_by_role('button',name='确认删除').click()
        self.assertEqual([x['id'] for x in self.document()['profiles']],['a'])
        self.assertNotIn('a',self.document()['_tombstones'])

    def test_delete_confirmation_is_invalid_when_target_records_change_at_same_count(self):
        self.seed();self.profiles();self.menu('合成甲','删除')
        self.revision()
        self.p.get_by_role('button',name='确认删除').click()
        d=self.document()
        self.assertEqual({x['id'] for x in d['profiles']},{'a','b'})
        self.assertEqual(d['sets'][0]['weight'],44)
        self.assertNotIn('set-a',d['_tombstones'])

    def test_rename_cannot_overwrite_a_concurrently_changed_profile(self):
        self.seed();self.profiles();self.menu('合成甲','重命名')
        self.p.get_by_role('textbox',name='合成甲 的新名字').fill('拟改名')
        self.pull('profile','a',{'id':'a','name':'远端改名'},"JSON.parse(localStorage.getItem('easy-pro-store-v1')).profiles[0]?.name==='远端改名'")
        self.p.get_by_role('button',name='保存',exact=True).click()
        self.assertEqual(self.document()['profiles'][0]['name'],'远端改名')

    def test_backup_cannot_overwrite_a_record_synced_after_preview(self):
        self.seed();self.p.get_by_role('button',name='备份与恢复',exact=False).click()
        doc=self.document()
        imported={**doc,'profiles':[{'id':'restore','name':'待恢复的备份'}],'sets':[],'plans':[]}
        self.p.locator('input[type=file]').set_input_files({'name':'synthetic-restore.json','mimeType':'application/json','buffer':json.dumps(imported,ensure_ascii=False).encode()})
        expect(self.p.get_by_role('button',name='确认替换本机数据')).to_be_visible()
        self.revision()
        self.p.get_by_role('button',name='确认替换本机数据').click()
        d=self.document()
        self.assertEqual({x['id'] for x in d['profiles']},{'a','b'})
        self.assertEqual(d['sets'][0]['weight'],44)
        self.assertEqual(self.cloud()['roomKey'],'local-fixture')
        expect(self.p.get_by_role('button',name='确认替换本机数据')).to_have_count(0)
        expect(self.p.get_by_text('重新选择备份文件',exact=False)).to_be_visible()

    def test_abandoned_delete_confirmation_not_restored_after_navigating_back(self):
        self.seed(False);self.profiles();self.menu('合成甲','删除')
        self.p.get_by_role('button',name='返回',exact=True).click()
        self.profiles()
        expect(self.p.get_by_role('button',name='确认删除')).to_have_count(0)
        expect(self.p.get_by_role('button',name='合成甲 更多操作')).to_be_visible()

    def test_unrelated_profile_update_does_not_force_extra_confirmation(self):
        self.seed();self.profiles();self.menu('合成甲','删除')
        self.pull('profile','b',{'id':'b','name':'乙已更新'},"JSON.parse(localStorage.getItem('easy-pro-store-v1')).profiles.find(p=>p.id==='b')?.name==='乙已更新'")
        self.p.get_by_role('button',name='确认删除').click()
        d=self.document()
        self.assertEqual([(x['id'],x['name']) for x in d['profiles']],[('b','乙已更新')])
        self.assertIn('set-a',d['_tombstones'])

    def test_current_backup_can_restore_without_reconfirmation_and_disconnect_cloud(self):
        self.seed();self.p.get_by_role('button',name='备份与恢复',exact=False).click()
        doc=self.document()
        imported={**doc,'profiles':[{'id':'restore','name':'待恢复的备份'}],'sets':[],'plans':[]}
        self.p.locator('input[type=file]').set_input_files({'name':'synthetic-restore.json','mimeType':'application/json','buffer':json.dumps(imported,ensure_ascii=False).encode()})
        expect(self.p.get_by_role('button',name='确认替换本机数据')).to_be_visible()
        # 仅同步状态发生变化（无新增/修改业务记录），不需要重复确认。
        self.p.clock.fast_forward(6100)
        self.p.evaluate("window.dispatchEvent(new Event('online'))")
        self.p.get_by_role('button',name='确认替换本机数据').click()
        self.assertEqual([x['id'] for x in self.document()['profiles']],['restore'])
        self.assertEqual(self.cloud()['roomKey'],'')
        self.assertTrue(self.cloud()['offline'])

    def test_ordinary_rename_and_delete_remain_single_confirmation(self):
        self.seed(False);self.profiles();self.menu('合成乙','重命名')
        self.p.get_by_role('textbox',name='合成乙 的新名字').fill('合成丙')
        self.p.get_by_role('button',name='保存',exact=True).click()
        expect(self.p.get_by_role('button',name='合成丙 更多操作')).to_be_visible()
        self.menu('合成丙','删除')
        self.p.get_by_role('button',name='确认删除').click()
        self.assertEqual([x['id'] for x in self.document()['profiles']],['a'])

if __name__=='__main__':unittest.main()
