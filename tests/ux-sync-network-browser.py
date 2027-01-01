"""Built-app network regression with in-page fake fetch and virtual time.
All actual request routing remains loopback-only; no production tenant."""
import runpy
import unittest
from pathlib import Path
from playwright.sync_api import expect
from ux_first_launch import seed_legacy
from browser_rpc_fixture import RPC_ENDPOINT

fixture = runpy.run_path(str(Path(__file__).with_name("fix-shell-ui.test.py")))

class NetworkLifecycle(unittest.TestCase):
    setUpClass = classmethod(fixture["TestShell"].setUpClass.__func__)
    tearDownClass = classmethod(fixture["TestShell"].tearDownClass.__func__)
    tearDown = fixture["TestShell"].tearDown
    setUp = fixture["TestShell"].setUp

    def seed(self, mode="fail"):
        p = self.page
        p.clock.install(time="2026-12-25T12:00:00")
        p.add_init_script("""
        (() => {
          if (!localStorage.getItem('easy-pro-cloud-v1')) localStorage.setItem('easy-pro-cloud-v1',JSON.stringify({
            endpoint:"RPC_FIXTURE_ENDPOINT",anonKey:'fixture',roomKey:'synthetic-room',cursor:7,lastPushAt:'2026-01-01T00:00:00.000Z',stamps:{}
          }));
          window.__clockOnline=true; Object.defineProperty(navigator,'onLine',{get:()=>window.__clockOnline});
          window.__rpcCalls=[];window.__syncMode=MODE;
          const original=window.fetch;
          window.fetch=(url,opts)=>{
            if(!String(url).startsWith('RPC_FIXTURE_ENDPOINT/rest/v1/rpc/easy_lite_')) return original(url,opts);
            window.__rpcCalls.push(String(url).split('/').at(-1));
            if(window.__syncMode==='fail') return Promise.reject(new TypeError('Failed to fetch'));
            if(window.__syncMode==='stall') return new Promise(()=>{});
            if(window.__syncMode==='forbidden') return Promise.resolve({ok:false,status:403});
            const json=String(url).endsWith('_pull')?[]:{applied:JSON.parse(opts.body).p_items.length,kept:0};
            return Promise.resolve({ok:true,json:()=>Promise.resolve(json)});
          };
        })()
        """.replace("RPC_FIXTURE_ENDPOINT", RPC_ENDPOINT).replace("MODE", repr(mode)))
        seed_legacy(p)
        p.goto(self.url)
        p.get_by_role("button", name="设置", exact=True).wait_for()
        if mode != "stall":
            expect(p.locator(".banner")).to_be_visible()

    def pulls(self):
        return self.page.evaluate("window.__rpcCalls.filter(x=>x==='easy_lite_pull').length")

    def test_online_event_immediately_retries_recent_failed_sync(self):
        self.seed()
        p=self.page
        n=self.pulls()
        p.evaluate("window.__syncMode='ok';window.dispatchEvent(new Event('online'))")
        p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).lastPushAt > '2026-12-01'",timeout=2500)
        self.assertGreater(self.pulls(),n)
        expect(p.locator(".banner")).to_have_count(0)

    def test_dismissed_error_reappears_after_success_and_new_outage(self):
        self.seed()
        p=self.page
        p.get_by_role("button", name="知道了", exact=True).click()
        expect(p.locator(".banner")).to_have_count(0)
        # Automatic retries during the same outage should not spam the banner.
        n=self.pulls()
        p.clock.fast_forward(2500)
        p.wait_for_function(f"window.__rpcCalls.filter(x=>x==='easy_lite_pull').length > {n}")
        expect(p.locator(".banner")).to_have_count(0)
        # A real recovery resets the dismissal.
        p.evaluate("window.__syncMode='ok';window.dispatchEvent(new Event('online'))")
        p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).lastPushAt > '2026-12-01'")
        expect(p.locator(".banner")).to_have_count(0)
        p.clock.fast_forward(1000)
        n=self.pulls()
        p.evaluate("window.__syncMode='fail';window.dispatchEvent(new Event('online'))")
        p.wait_for_function(f"window.__rpcCalls.filter(x=>x==='easy_lite_pull').length > {n}")
        expect(p.locator(".banner")).to_be_visible(timeout=2500)

    def test_transient_retry_is_bounded_and_waits_when_offline(self):
        self.seed()
        p=self.page
        initial=self.pulls()
        p.clock.fast_forward(2500)
        p.wait_for_function(f"window.__rpcCalls.filter(x=>x==='easy_lite_pull').length > {initial}", timeout=2500)
        # Offline releases the pending retry; no thrashing network while training offline.
        p.evaluate("window.__clockOnline=false;window.dispatchEvent(new Event('offline'))")
        n=self.pulls()
        p.clock.fast_forward(60000)
        self.assertEqual(self.pulls(),n)
        p.evaluate("window.__clockOnline=true;window.dispatchEvent(new Event('online'))")
        p.wait_for_function(f"window.__rpcCalls.filter(x=>x==='easy_lite_pull').length > {n}", timeout=2500)
        # A fresh network failure is retried at most three times and then waits for user/network change.
        n=self.pulls()
        for delay in (2500,8500,31000,120000):
            p.clock.fast_forward(delay)
            p.evaluate("Promise.resolve()")
        self.assertEqual(self.pulls(),n+3)

    def test_permanent_rejection_does_not_retry_automatically(self):
        self.seed("forbidden")
        n=self.pulls()
        self.page.clock.fast_forward(120000)
        self.assertEqual(self.pulls(),n)

    def test_stalled_request_releases_sync_for_immediate_retry(self):
        self.seed("stall")
        p=self.page
        p.clock.fast_forward(16000)
        expect(p.locator(".banner")).to_contain_text("超时",timeout=2000)
        p.evaluate("window.__syncMode='ok';window.dispatchEvent(new Event('online'))")
        p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).lastPushAt > '2026-12-01'",timeout=2500)
        expect(p.locator(".banner")).to_have_count(0)

if __name__=="__main__":
    unittest.main()
