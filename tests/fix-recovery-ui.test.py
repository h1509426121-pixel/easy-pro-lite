"""npm run build; CHROMIUM_PATH=/path/to/chromium python tests/fix-recovery-ui.test.py.
No live network or user data. Test values are deliberately synthetic."""
from importlib.util import spec_from_file_location, module_from_spec
from pathlib import Path
import json
import unittest
from playwright.sync_api import expect
from ux_first_launch import seed_legacy
from browser_rpc_fixture import RPC_ENDPOINT, mock_training_rpc

spec = spec_from_file_location("shell_fixture", Path(__file__).with_name("fix-shell-ui.test.py"))
fixture = module_from_spec(spec)
spec.loader.exec_module(fixture)


class TestRecovery(unittest.TestCase):
    setUpClass = classmethod(fixture.TestShell.setUpClass.__func__)
    tearDownClass = classmethod(fixture.TestShell.tearDownClass.__func__)
    setUp = fixture.TestShell.setUp
    tearDown = fixture.TestShell.tearDown

    def seed(self, *, empty, write_fails):
        p = self.page
        p.set_viewport_size({"width": 360, "height": 800})
        seed_legacy(p)
        p.goto(self.url)
        expect(p.get_by_role("button", name="设置", exact=True)).to_be_visible()
        raw = '{broken-测试\n { "source" : "keep exactly" '
        p.evaluate("""([empty, raw]) => {
          const key='easy-pro-store-v1', doc=JSON.parse(localStorage.getItem(key))
          if(empty) {doc._tombstones={[doc.profiles[0].id]:{kind:'profile',deleted:true,updatedAt:'2026-12-01T00:00:00.000Z'}};doc.profiles=[];doc.plans=[]}
          localStorage.setItem(key+'.bak',JSON.stringify(doc));localStorage.setItem(key,raw)
        }""", [empty, raw])
        if write_fails:
            p.add_init_script("""const put = Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){
              if (key === 'easy-pro-store-v1.corrupt' && !sessionStorage.getItem('allow-copy'))
                throw new DOMException('Simulated device quota', 'QuotaExceededError')
              return put.call(this,key,value)}""")
        p.reload()
        return raw

    def test_locked_zero_profile_exports_exact_original_plus_tombstone_backup(self):
        p = self.page
        raw = self.seed(empty=True, write_fails=True)
        expect(p.get_by_role("heading", name="本机数据需要恢复")).to_be_visible(timeout=2000)
        expect(p.get_by_role("button",name="新建本机训练人")).to_have_count(0)
        before = p.evaluate("Object.fromEntries(Object.entries(localStorage))")
        with p.expect_download() as d:
            p.get_by_role("button", name="导出异常原件").click()
        self.assertEqual(d.value.path().read_bytes(), raw.encode())
        with p.expect_download() as d:
            p.get_by_role("button", name="导出当前可读数据").click()
        snap=json.loads(d.value.path().read_text())
        self.assertEqual(snap["profiles"],[])
        self.assertEqual(len(snap["_tombstones"]),1)
        p.get_by_text("无法下载？手动复制原件", exact=True).click()
        self.assertEqual(p.get_by_role("textbox", name="异常原件文本").input_value(),raw)
        self.assertEqual(before,p.evaluate("Object.fromEntries(Object.entries(localStorage))"))
        p.evaluate("sessionStorage.setItem('allow-copy','yes')")
        p.get_by_role("button", name="已释放空间，重新检查").click()
        expect(p.get_by_role("button",name="新建本机训练人")).to_be_visible()
        self.assertEqual(raw,p.evaluate("localStorage.getItem('easy-pro-store-v1.corrupt')"))
        self.assertEqual([],p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).profiles"))

    def test_locked_export_combines_previous_and_pending_accidents_without_writing(self):
        p=self.page
        seed_legacy(p)
        p.goto(self.url)
        # The writer gate initializes asynchronously; seed the crash only
        # after its first writable root has mounted, like seed() does.
        expect(p.get_by_role("button",name="设置",exact=True)).to_be_visible()
        old='{first synthetic accident\r\n'
        earlier='{"format":"easy-pro-recovery-raw-v1","originals":{"example":"second"}}'
        pending='{third pending synthetic accident\n'
        p.evaluate("""([old,earlier,pending])=>{
          const key='easy-pro-store-v1'
          localStorage.setItem(key+'.corrupt',old)
          localStorage.setItem(key+'.corrupt.1',earlier)
          localStorage.setItem(key+'.bak',pending)
        }""",[old,earlier,pending])
        p.add_init_script("""const put=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){
          if(key==='easy-pro-store-v1.corrupt.2'&&!sessionStorage.getItem('allow-copy'))
            throw new DOMException('Synthetic quota','QuotaExceededError')
          return put.call(this,key,value)}""")
        p.reload()
        expect(p.get_by_role("heading",name="本机数据需要恢复")).to_be_visible()
        before=p.evaluate("Object.fromEntries(Object.entries(localStorage))")
        with p.expect_download() as d:
            p.get_by_role("button",name="导出异常原件").click()
        envelope={"format":"easy-pro-recovery-history-v2","originals":[old,earlier,pending]}
        self.assertEqual(json.loads(d.value.path().read_text()),envelope)
        p.get_by_text("无法下载？手动复制原件",exact=True).click()
        self.assertEqual(json.loads(p.get_by_role("textbox",name="异常原件文本").input_value()),envelope)
        self.assertEqual(p.evaluate("Object.fromEntries(Object.entries(localStorage))"),before)
        p.evaluate("sessionStorage.setItem('allow-copy','yes')")
        p.get_by_role("button",name="已释放空间，重新检查").click()
        expect(p.get_by_role("button",name="设置",exact=True)).to_be_visible()
        self.assertEqual(p.evaluate("localStorage.getItem('easy-pro-store-v1.corrupt.2')"),pending)
        self.assertEqual(p.evaluate("localStorage.getItem('easy-pro-store-v1.corrupt')"),old)

    def test_locked_valid_snapshot_shows_no_training_or_replace_controls(self):
        p = self.page
        self.seed(empty=False, write_fails=True)
        expect(p.get_by_role("heading",name="本机数据需要恢复")).to_be_visible(timeout=2000)
        expect(p.get_by_role("button",name="设置",exact=True)).to_have_count(0)
        expect(p.get_by_role("button",name="地图",exact=True)).to_have_count(0)
        expect(p.get_by_role("button",name="导出异常原件")).to_be_visible()
        p.evaluate("sessionStorage.setItem('allow-copy','yes')")
        p.get_by_role("button",name="已释放空间，重新检查").click()
        expect(p.get_by_role("button",name="设置",exact=True)).to_be_visible()

    def test_normal_empty_screen_exports_tombstones_without_recreating_profile(self):
        p=self.page
        self.seed(empty=True, write_fails=False)
        expect(p.get_by_role("button",name="新建本机训练人")).to_be_visible()
        with p.expect_download(timeout=3000) as d:
            p.get_by_role("button",name="导出当前可读数据").click(timeout=1600)
        doc=json.loads(d.value.path().read_text())
        self.assertEqual(doc["profiles"],[])
        self.assertTrue(doc["_tombstones"])
        self.assertEqual([],p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).profiles"))

    def test_recovery_lock_blocks_rpc_and_connected_empty_creation_stays_local(self):
        p=self.page
        self.seed(empty=True,write_fails=True)
        # HTTPS-shaped synthetic URL: fully intercepted before reload.
        calls=[]
        mock_training_rpc(p, pull=lambda:[], calls=calls)
        p.evaluate("""url => localStorage.setItem("easy-pro-cloud-v1",JSON.stringify({
          endpoint:url,anonKey:"synthetic",roomKey:"synthetic-room",cursor:2,lastPushAt:"2026-12-21T00:00:00Z",stamps:{}
        }))""",RPC_ENDPOINT)
        p.reload()
        expect(p.get_by_role("heading",name="本机数据需要恢复")).to_be_visible()
        p.evaluate("window.dispatchEvent(new Event('online'))")
        p.wait_for_timeout(250)
        self.assertEqual(calls,[])
        p.evaluate("sessionStorage.setItem('allow-copy','yes')")
        with p.expect_response(lambda r:r.url.endswith("_pull") and r.request.method == "POST"):
            p.get_by_role("button",name="已释放空间，重新检查").click()
        create=p.get_by_role("button",name="断开同步并新建本机训练人")
        expect(create).to_be_visible()
        self.assertEqual([],p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).profiles"))
        calls_before=len(calls)
        create.click()
        expect(p.get_by_role("button",name="设置",exact=True)).to_be_visible()
        self.assertTrue(p.evaluate("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).offline"))
        p.evaluate("window.dispatchEvent(new Event('online'))")
        p.wait_for_timeout(1700)
        self.assertEqual(len(calls),calls_before)
        self.assertEqual(1,p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).profiles.length"))

if __name__ == "__main__":
    unittest.main()
