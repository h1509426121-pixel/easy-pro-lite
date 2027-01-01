"""真实生产构建的计划流程测试，全部合成数据、RPC 局部模拟，无网络依赖。
npm run build; CHROMIUM_PATH=/path/to/chromium python tests/ux-plan-browser.py"""
import runpy
import unittest
import json
from pathlib import Path
from playwright.sync_api import expect
from ux_first_launch import seed_legacy
from browser_rpc_fixture import RPC_ENDPOINT, mock_training_rpc

fixture = runpy.run_path(str(Path(__file__).with_name("fix-shell-ui.test.py")))

class PlanBrowser(unittest.TestCase):
    setUpClass = classmethod(fixture["TestShell"].setUpClass.__func__)
    tearDownClass = classmethod(fixture["TestShell"].tearDownClass.__func__)
    tearDown = fixture["TestShell"].tearDown

    def setUp(self):
        fixture["TestShell"].setUp(self)
        self.page.set_default_timeout(3500)
        self.page.clock.install(time="2026-12-25T12:00:00")
        self.payload=[]
        mock_training_rpc(self.page, pull=lambda:self.payload)

    def seed(self, cloud=False):
        p=self.page
        seed_legacy(p)
        p.goto(self.url)
        p.get_by_role('button',name='设置',exact=True).wait_for()
        p.evaluate("""([cloud, endpoint])=>{
          const key='easy-pro-store-v1',d=JSON.parse(localStorage.getItem(key))
          const a={...d.plans[0],id:'plan-a',name:'合成方案甲',active:true,updatedAt:'2026-12-01T00:00:00Z'}
          const b={...a,id:'plan-b',name:'合成方案乙',active:false}
          d.plans=[a,b];localStorage.setItem(key,JSON.stringify(d))
          if(cloud)localStorage.setItem('easy-pro-cloud-v1', JSON.stringify({
            endpoint,anonKey:'fixture',roomKey:'local-fixture',cursor:1,stamps:{},lastPushAt:'2026-12-01T00:00:00Z'}))
        }""",[cloud, RPC_ENDPOINT])
        p.reload()
        p.get_by_role('tab',name='周计划').click()
        expect(p.get_by_role('button',name='当前生效方案')).to_contain_text('合成方案甲')

    def open_menu(self, item):
        p=self.page
        p.get_by_role('button',name='方案管理').click()
        p.get_by_role('dialog').get_by_role('button',name=item,exact=False).click()

    def document(self):
        return self.page.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1'))")

    def remote_switch(self):
        p=self.page
        d=self.document()
        new='2026-12-25T13:00:00Z'
        self.payload.extend(dict(kind='scheme',item_id=row['id'],rev=2+i,updated_at=new,deleted=False,
                                 payload={**row,'updatedAt':new,'active':row['id']=='plan-b'})
                            for i,row in enumerate(d['plans']))
        p.clock.fast_forward(6100)
        p.evaluate("window.dispatchEvent(new Event('online'))")
        expect(p.get_by_role('button',name='当前生效方案')).to_contain_text('合成方案乙')

    def test_remote_switch_does_not_delete_wrong_plan(self):
        self.seed(cloud=True)
        self.open_menu('删除方案')
        self.page.get_by_role('dialog',name='删除方案').get_by_role('button',name='合成方案甲',exact=False).click()
        self.remote_switch()
        self.page.get_by_role('button',name='确认删除').click()
        d=self.document()
        self.assertEqual({row['id'] for row in d['plans']},{'plan-a','plan-b'})
        self.assertNotIn('plan-b',d['_tombstones'])
        self.assertEqual(next(row['name'] for row in d['plans'] if row['id']=='plan-b'),'合成方案乙')

    def test_remote_switch_does_not_rename_wrong_plan(self):
        self.seed(cloud=True)
        self.open_menu('重命名')
        self.page.get_by_role('dialog',name='重命名').get_by_role('button',name='合成方案甲',exact=False).click()
        self.page.get_by_role('textbox',name='方案名称').fill('拟改甲')
        self.remote_switch()
        self.page.get_by_role('button',name='保存').click()
        d=self.document()
        self.assertEqual(next(row['name'] for row in d['plans'] if row['id']=='plan-b'),'合成方案乙')

    def test_rest_day_can_import_without_altering_rest_when_cancelled(self):
        self.seed()
        p=self.page
        p.get_by_role('tab',name='周日',exact=False).click()
        p.get_by_role('button',name='编辑 周日').click()
        p.get_by_role('button',name='导入这一天').click()
        expect(p.get_by_role('dialog',name='导入计划')).to_be_visible()
        p.get_by_role('dialog',name='导入计划').get_by_role('button',name='关闭').click()
        editor=p.get_by_role('dialog',name='编辑计划')
        expect(editor.get_by_role('switch',name='自由日')).to_be_checked()
        before=self.document()
        editor.get_by_role('button',name='导入这一天').click()
        importer=p.get_by_role('dialog',name='导入计划')
        importer.get_by_role('button',name='粘贴计划').click()
        importer.get_by_role('textbox',name='计划内容').fill(json.dumps({'moves':[{'name':'平板杠铃卧推','target':'4 组 × 8 次','targetSets':3}]},ensure_ascii=False))
        importer.get_by_role('button',name='预览').click()
        expect(importer.get_by_text('组数不一致（4 组和 3 组）',exact=False)).to_be_visible()
        expect(importer.get_by_role('button',name='替换周日计划')).to_have_count(0)
        self.assertEqual(self.document(),before)
        importer.get_by_role('textbox',name='计划内容').fill(json.dumps({'moves':[{'name':'平板杠铃卧推','target':'4 组 × 8 次'}]},ensure_ascii=False))
        importer.get_by_role('button',name='预览').click()
        importer=p.get_by_role('dialog',name='计划预览')
        expect(importer.get_by_text('1 个动作 · 4 组',exact=False)).to_be_visible()
        expect(importer.get_by_text('平板杠铃卧推',exact=True)).to_be_visible()
        importer.get_by_role('button',name='替换周日计划').click()
        after=self.document()
        old=next(row for row in before['plans'] if row['id']=='plan-a')['days']
        new=next(row for row in after['plans'] if row['id']=='plan-a')['days']
        self.assertEqual({k:v for k,v in old.items() if k!='7'},{k:v for k,v in new.items() if k!='7'})
        self.assertEqual(new['7']['moves'][0]['targetSets'],4)
        self.assertFalse(new['7']['isFreeDay'])

if __name__=='__main__':
    unittest.main()
