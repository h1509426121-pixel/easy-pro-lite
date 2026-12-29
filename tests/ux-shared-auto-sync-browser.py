"""Two independent installed-app browser contexts using a synthetic revisioned shared room."""
import json
import runpy
import unittest
from pathlib import Path
from playwright.sync_api import expect
from ux_first_launch import seed_legacy, legacy_document
from browser_rpc_fixture import RPC_ENDPOINT, RPC_PREFIX, CORS

Shell=runpy.run_path(str(Path(__file__).with_name('fix-shell-ui.test.py')))['TestShell']
KEY='easy-pro-store-v1'
CLOUD='easy-pro-cloud-v1'

class SharedAutoSync(unittest.TestCase):
    setUpClass=classmethod(Shell.setUpClass.__func__)
    tearDownClass=classmethod(Shell.tearDownClass.__func__)

    def test_both_foreground_without_manual_sync(self):
        server_rows={}
        revision=7
        calls={'a':[],'b':[]}
        def serve(route,who):
            nonlocal revision
            req=route.request
            name=req.url[len(RPC_PREFIX):]
            if req.method=='OPTIONS':
                return route.fulfill(status=204,headers=CORS,body='')
            body=req.post_data_json
            assert body['p_room_key']=='synthetic-shared-room'
            calls[who].append(name)
            if name=='easy_lite_pull':
                result=sorted([v for v in server_rows.values() if v['rev']>body['p_rev']],key=lambda v:v['rev'])
            elif name=='easy_lite_push':
                applied=kept=0
                for value in body['p_items']:
                    key=(value['kind'],value['id'])
                    old=server_rows.get(key)
                    if old and old['updated_at']>=value['updatedAt']:
                        kept+=1
                        continue
                    revision+=1
                    server_rows[key]={'kind':value['kind'],'item_id':value['id'],'payload':value['payload'],'deleted':value['deleted'],'updated_at':value['updatedAt'],'rev':revision}
                    applied+=1
                result={'applied':applied,'kept':kept}
            else:
                raise AssertionError(name)
            route.fulfill(json=result,headers=CORS)
        doc=legacy_document('合成玉')
        doc['profiles'][0]['gymMode']='generic'
        doc['profiles'].append({'id':'synthetic-other','name':'合成何','gymMode':'generic'})
        doc['plans'][0]['days']['1']['moves']=[{'id':'preset:leg-press','name':'倒蹬','target':'3 组 × 10–12 次'}]
        config={'endpoint':RPC_ENDPOINT,'anonKey':'fixture','roomKey':'synthetic-shared-room','cursor':7,'lastPushAt':'2026-12-28T00:00:00.000Z','stamps':{}}
        pages={}
        try:
            for who in ('a','b'):
                p=self.browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai')
                pages[who]=p
                p.set_default_timeout(3500)
                p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(self.url) else r.abort())
                p.route(RPC_PREFIX+'**',lambda r,req,who=who:serve(r,who))
                p.clock.install(time='2026-12-28T19:00:00+08:00')
                seed_legacy(p,doc)
                p.add_init_script('''(cfg=>{if(!localStorage.getItem('easy-pro-cloud-v1'))localStorage.setItem('easy-pro-cloud-v1',JSON.stringify(cfg));Object.defineProperty(document,'visibilityState',{get:()=>window.fixtureHidden?'hidden':'visible'});Object.defineProperty(navigator,'onLine',{get:()=>!window.fixtureOffline})})(%s)'''%json.dumps(config))
                p.goto(self.url)
                p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).lastPushAt > '2026-12-28T00:00:00.000Z'")
                expect(p.locator('.today-view .day-count strong')).to_have_text('0')
            a,b=pages['a'],pages['b']
            def rows(p):
                return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
            def record(p,reps):
                p.get_by_role('button',name='倒蹬，记一组',exact=True).click()
                form=p.locator('.record-set-sheet')
                form.get_by_role('spinbutton',name='重量').fill('20')
                form.get_by_role('spinbutton',name='次数').fill(str(reps))
                form.locator('.set-save').click()
                expect(form).not_to_be_visible()
            record(a,12)
            a.clock.run_for(2500)
            a.wait_for_function("Object.keys(JSON.parse(localStorage.getItem('easy-pro-store-v1'))._syncPending || {}).length === 0")
            self.assertEqual(len([r for r in server_rows.values() if r['kind']=='set']),1)
            self.assertEqual(len(rows(a)),1)
            # B has not taken any action since launch. A real receive tick must update the UI.
            b.clock.run_for(12000)
            expect(b.locator('.today-view .day-count strong')).to_have_text('1',timeout=2000)
            self.assertEqual(rows(a),rows(b))
            record(b,10)
            b.clock.run_for(2500)
            b.wait_for_function("Object.keys(JSON.parse(localStorage.getItem('easy-pro-store-v1'))._syncPending || {}).length === 0")
            self.assertEqual(len([r for r in server_rows.values() if r['kind']=='set']),2)
            a.clock.run_for(12000)
            expect(a.locator('.today-view .day-count strong')).to_have_text('2',timeout=2500)
            self.assertEqual({r['id']:r for r in rows(a)},{r['id']:r for r in rows(b)})
            self.assertEqual(len([r for r in server_rows.values() if r['kind']=='set']),2)
            # No periodic network reads when hidden or offline, but immediate catch-up on return.
            b.evaluate("window.fixtureHidden=true;document.dispatchEvent(new Event('visibilitychange'))")
            n=len(calls['b']);b.clock.run_for(30000);self.assertEqual(len(calls['b']),n)
            b.evaluate("window.fixtureHidden=false;document.dispatchEvent(new Event('visibilitychange'))")
            b.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).lastPushAt > '2026-12-28T11:00:20Z'")
            b.evaluate("window.fixtureOffline=true;window.dispatchEvent(new Event('offline'))")
            n=len(calls['b']);record(b,9);b.clock.run_for(30000)
            self.assertEqual(len(calls['b']),n)
            self.assertEqual(len(rows(b)),3)
            self.assertEqual(len([r for r in server_rows.values() if r['kind']=='set']),2)
            record(a,8);a.clock.run_for(2500)
            a.wait_for_function("Object.keys(JSON.parse(localStorage.getItem('easy-pro-store-v1'))._syncPending || {}).length===0")
            self.assertEqual(len([r for r in server_rows.values() if r['kind']=='set']),3)
            b.evaluate("window.fixtureOffline=false;window.dispatchEvent(new Event('online'))")
            b.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===4 && Object.keys(JSON.parse(localStorage.getItem('easy-pro-store-v1'))._syncPending || {}).length===0")
            a.clock.run_for(12000)
            a.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===4")
            self.assertEqual({r['id']:r for r in rows(a)},{r['id']:r for r in rows(b)})
            self.assertEqual(len([r for r in server_rows.values() if r['kind']=='set']),4)
        finally:
            for p in pages.values(): p.close()

del Shell
if __name__=='__main__':unittest.main()
