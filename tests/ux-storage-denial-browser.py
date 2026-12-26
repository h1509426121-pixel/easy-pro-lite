"""Read-denial startup checks: only loopback assets and intercepted synthetic RPCs."""
import unittest
import runpy
from pathlib import Path
from playwright.sync_api import expect
from ux_first_launch import seed_legacy
from browser_rpc_fixture import RPC_ENDPOINT, mock_training_rpc

fixture=runpy.run_path(str(Path(__file__).with_name("fix-shell-ui.test.py")))

BRIDGE = """
(() => {
  const storage = window.localStorage;
  const get = Storage.prototype.getItem, put = Storage.prototype.setItem, del = Storage.prototype.removeItem, fetch0=window.fetch;
  const fault = () => get.call(sessionStorage,'denial');
  const bootRead = {};
  window.denialReads = [];
  window.mainWrites=0;window.rpcCalls=0;window.readyScreens=[];
  window.__raw = k => get.call(storage,k);
  window.EasyProShell={markReady(){window.readyScreens.push(document.querySelector('#root h1')?.textContent || '')}};
  Storage.prototype.getItem=function(k) {
    if(this===storage){
      window.denialReads.push(k);
      bootRead[k]=(bootRead[k]||0)+1;
      if (fault()===k || (fault()==='second-main-read'&&k==='easy-pro-store-v1'&&bootRead[k]===2))
        throw new DOMException('Synthetic access denied','SecurityError');
    }
    return get.call(this,k);
  };
  Storage.prototype.setItem=function(k,v){if(this===storage)window.mainWrites++;return put.call(this,k,v)};
  Storage.prototype.removeItem=function(k){if(this===storage)window.mainWrites++;return del.call(this,k)};
  window.fetch=(...args)=>{if(String(args[0]).includes('/rest/v1/rpc/'))window.rpcCalls++;return fetch0(...args)};
  if(fault()==='getter')Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Synthetic storage blocked','SecurityError')}});
  if(get.call(sessionStorage,'legacy')==='yes')Object.defineProperty(navigator,'locks',{value:undefined});
})()
"""

class StorageDenial(unittest.TestCase):
    setUpClass=classmethod(fixture["TestShell"].setUpClass.__func__)
    tearDownClass=classmethod(fixture["TestShell"].tearDownClass.__func__)
    setUp=fixture["TestShell"].setUp
    tearDown=fixture["TestShell"].tearDown

    def seed(self,mode,legacy=False):
        p=self.page
        mock_training_rpc(p,pull=lambda:[])
        seed_legacy(p)
        p.goto(self.url)
        p.get_by_role("button",name="设置",exact=True).wait_for()
        result=p.evaluate("""([mode,legacy,endpoint])=>{
          const key='easy-pro-store-v1',d=JSON.parse(localStorage.getItem(key));
          d.profiles[0].name='原档案'
          d.sets=[{id:'synthetic-original',profileId:d.profiles[0].id,day:'2026-12-24',movementId:'preset:machine-curl',movementName:'器械弯举',equipmentId:'eq-07',mode:'total',weight:19.25,reps:7,perSide:false,note:'保留字节',updatedAt:'2026-12-24T01:00:00Z'}];
          const raw=JSON.stringify(d);
          localStorage.setItem(key,raw);localStorage.setItem(key+'.bak',raw);
          const cloud=JSON.stringify({endpoint,anonKey:'fixture',roomKey:'test-room',cursor:1,lastPushAt:'2026-12-25T01:00:00Z',stamps:{}});
          localStorage.setItem('easy-pro-cloud-v1',cloud);
          sessionStorage.setItem('denial',mode); if(legacy)sessionStorage.setItem('legacy','yes');
          return [raw,cloud]
        }""",[mode,legacy,RPC_ENDPOINT])
        p.add_init_script(BRIDGE)
        p.reload()
        return result

    def assert_safe_gate(self, expected, legacy=False):
        p=self.page
        if legacy:
            p.get_by_role("button",name="我已关闭其他页面，继续").click()
        title="无法访问本机存储"
        expect(p.get_by_role("heading",name=title)).to_be_visible()
        expect(p.get_by_text("不要清除",exact=False)).to_be_visible()
        p.wait_for_function("window.readyScreens.includes('无法访问本机存储')")
        self.assertEqual(p.evaluate("window.readyScreens.at(-1)"),title)
        self.assertEqual(p.evaluate("[window.mainWrites,window.rpcCalls]"),[0,0])
        self.assertEqual(p.evaluate("[window.__raw('easy-pro-store-v1'),window.__raw('easy-pro-store-v1.bak'),window.__raw('easy-pro-cloud-v1')]"),[expected[0],expected[0],expected[1]])
        expect(p.get_by_role("button",name="设置",exact=True)).to_have_count(0)
        expect(p.get_by_role("button",name="地图",exact=True)).to_have_count(0)
        expect(p.get_by_role("button",name="我已关闭其他页面，继续")).to_have_count(0)

        # Retry while denied must not bypass the protective gate.
        p.get_by_role("button",name="重新检查").click()
        if legacy:p.get_by_role("button",name="我已关闭其他页面，继续").click()
        expect(p.get_by_role("heading",name=title)).to_be_visible()
        self.assertEqual(p.evaluate("[window.mainWrites,window.rpcCalls]"),[0,0])

        # Browser permission/device access is restored; re-check opens the same
        # original data through the normal single-writer gate.
        p.evaluate("sessionStorage.removeItem('denial')")
        p.get_by_role("button",name="重新检查").click()
        if legacy:p.get_by_role("button",name="我已关闭其他页面，继续").click()
        expect(p.get_by_role("button",name="设置",exact=True)).to_be_visible()
        d=p.evaluate("JSON.parse(window.__raw('easy-pro-store-v1'))")
        self.assertEqual(d['profiles'][0]['name'],'原档案')
        self.assertEqual([(row['id'],row['weight'],row['reps'],row['note']) for row in d['sets']],[('synthetic-original',19.25,7,'保留字节')])

    def test_denied_main_read(self):
        self.assert_safe_gate(self.seed('easy-pro-store-v1'))

    def test_denied_cloud_config_read_is_not_treated_as_unconnected(self):
        self.assert_safe_gate(self.seed('easy-pro-cloud-v1'))

    def test_denied_local_storage_getter(self):
        self.assert_safe_gate(self.seed('getter'))

    def test_legacy_explicit_continue_cannot_bypass_storage_gate(self):
        self.assert_safe_gate(self.seed('easy-pro-store-v1',legacy=True),legacy=True)

    def test_failure_after_preflight_gets_the_same_storage_gate(self):
        self.assert_safe_gate(self.seed('second-main-read'))

if __name__=='__main__':unittest.main()
