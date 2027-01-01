"""Public display code never grants data. Test two separately approved device proofs."""
import hashlib, json, runpy, unittest
from pathlib import Path
from urllib.parse import urlparse
from copy import deepcopy
from playwright.sync_api import expect
from ux_first_launch import seed_legacy,legacy_document
from browser_rpc_fixture import CORS
Shell=runpy.run_path(str(Path(__file__).with_name('fix-shell-ui.test.py')))['TestShell']
ENDPOINT='https://imamiqvdqyhhxbzabnao.supabase.co'
OLD='fixture-original-room';CLOUD='easy-pro-cloud-v1';DOC='easy-pro-store-v1'
TIME='2026-12-28T01:00:00.000Z'
def hash_token(token):return hashlib.sha256(token.encode()).hexdigest()
class DeviceRecovery(unittest.TestCase):
    setUpClass=classmethod(Shell.setUpClass.__func__)
    tearDownClass=classmethod(Shell.tearDownClass.__func__)
    def test_pending_no_access_then_independent_device_proofs_automatically_merge(self):
        d=legacy_document('合成甲');id_a=d['profiles'][0]['id'];id_b='device-fixture-beta'
        d['profiles'][0]['gymMode']='generic';d['profiles'].append({'id':id_b,'name':'合成乙','gymMode':'generic'})
        d['plans'][0]['days']['1']['moves']=[{'id':'preset:leg-press','name':'倒蹬','target':'3 组 × 10–12 次'}]
        d['plans'].append({**deepcopy(d['plans'][0]),'id':'scheme:default:'+id_b,'profileId':id_b})
        ids=sorted([id_a,id_b])
        remote={'id':'old-cloud-beta','profileId':id_b,'day':'2026-12-28','movementId':'preset:leg-press','movementName':'倒蹬','mode':'total','weight':20,'reps':12,'createdAt':TIME,'updatedAt':TIME}
        local={**remote,'id':'old-local-alpha','profileId':id_a,'reps':10}
        rows={};revision=0;requests={};approved=set();ready=set();calls={};pages=[]
        def write(kind,id,payload,stamp,deleted=False):
            nonlocal revision
            revision+=1;rows[(kind,id)]={'kind':kind,'item_id':id,'payload':payload,'updated_at':stamp,'deleted':deleted,'rev':revision}
        for prof in d['profiles']:write('profile',prof['id'],prof,TIME)
        write('set',remote['id'],remote,TIME)
        def serve(route,who):
            req=route.request;path=urlparse(req.url).path;body=req.post_data_json if req.method=='POST' else {}
            if req.method=='OPTIONS':return route.fulfill(status=204,headers=CORS,body='')
            calls[who].append(path)
            def out(v,s=200):return route.fulfill(status=s,headers=CORS,json=v)
            if path.endswith('/easy_v6_device_request'):
                if sorted(body.get('p_profile_ids',[]))!=ids:return out({'message':'denied'},403)
                if 'p_token' in body or len(body.get('p_device_hash',''))!=64:return out({},403)
                h=body['p_device_hash'];requests.setdefault(who,h)
                if requests[who]!=h:return out({},403)
                return out({'state':'pending','code':('a' if who=='a' else 'b')*12,'expires_at':'2099-01-01T00:00:00Z'})
            if path.endswith('/easy_v6_device_status'):
                h=hash_token(body['p_token'])
                if requests.get(who)!=h:return out({'state':'unknown'})
                return out({'state':'approved'} if who in approved else {'state':'pending','code':('a' if who=='a' else 'b')*12,'expires_at':'2099-01-01T00:00:00Z'})
            if path.endswith('/easy_v6_device_ready'):
                if who not in approved or requests.get(who)!=hash_token(body['p_token']):return out({},403)
                ready.add(who);return out(True)
            if path.endswith('/easy_lite_pull') or path.endswith('/easy_lite_push'):
                key=body['p_room_key']
                if key==OLD:
                    if who!='b':return out({},403)
                elif who not in approved or requests.get(who)!=hash_token(key):return out({},403)
                if path.endswith('_pull'):
                    return out(sorted([v for v in rows.values() if v['rev']>body['p_rev']],key=lambda v:v['rev']))
                applied=kept=0
                for item in body['p_items']:
                    prev=rows.get((item['kind'],item['id']))
                    if prev and prev['updated_at']>=item['updatedAt']:kept+=1;continue
                    write(item['kind'],item['id'],item['payload'],item['updatedAt'],item['deleted']);applied+=1
                return out({'applied':applied,'kept':kept})
            return out({},403)
        def page(who,source,connected=False):
            p=self.browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai')
            pages.append(p);calls[who]=[];p.clock.install(time='2026-12-28T19:00:00+08:00')
            p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(self.url) else r.abort())
            p.route(ENDPOINT+'/**',lambda r,req,who=who:serve(r,who));seed_legacy(p,source)
            if connected:
                cfg={'endpoint':ENDPOINT,'anonKey':'fixture','roomKey':OLD,'cursor':revision,'lastPushAt':TIME,'stamps':{},'offline':False}
                p.add_init_script("if(!localStorage.getItem('easy-pro-cloud-v1'))localStorage.setItem('easy-pro-cloud-v1',JSON.stringify(%s))"%json.dumps(cfg))
            p.goto(self.url);p.get_by_role('button',name='设置',exact=True).click()
            return p
        def sets(p):return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
        try:
            a=page('a',{**d,'sets':[local]});b=page('b',{**d,'sets':[remote]},True)
            for page_obj, code in [(a, 'a'*12),(b,'b'*12)]:
                expect(page_obj.get_by_text('设备码 '+code,exact=True)).to_have_count(0)
                page_obj.get_by_text('账号与备份',exact=True).click()
                expect(page_obj.get_by_text(code,exact=True)).to_be_visible(timeout=10000)
            self.assertFalse(any('easy_lite_pull' in x for x in calls['a']))
            self.assertEqual({x['id'] for x in sets(a)},{local['id']})
            # This is the fixture operator's verified exact code approval, not
            # an automatic grant on request or nickname.
            approved.update(('a','b'))
            for p in (a,b):
                p.get_by_role('button',name='关闭',exact=True).click()
                p.clock.run_for(12000)
                p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')||'{}').roomKey?.startsWith('epd6_')")
                p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length>=2")
                p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).cursor>0")
            # A legacy source may already have merged both rows. Wait for the
            # new device route's persisted cursor and explicit ready RPC,
            # rather than merely counting already present local records.
            for _ in range(10):
                if ready=={'a','b'}:break
                a.clock.run_for(1000);b.clock.run_for(1000)
            self.assertEqual(ready,{'a','b'})
            self.assertEqual({x['id'] for x in sets(a)},{x['id'] for x in sets(b)})
            a.get_by_role('button',name='切换训练人，当前：合成甲').click()
            expect(a.get_by_role('button',name='切换训练人，当前：合成乙')).to_be_visible()
            expect(a.locator('.today-view .day-count strong')).to_have_text('1')
            b.get_by_role('button',name='倒蹬，记一组',exact=True).click()
            form=b.locator('.record-set-sheet');form.get_by_role('spinbutton',name='重量').fill('24');form.get_by_role('spinbutton',name='次数').fill('10');form.locator('.set-save').click()
            b.clock.run_for(2500);b.wait_for_function("Object.keys(JSON.parse(localStorage.getItem('easy-pro-store-v1'))._syncPending||{}).length===0")
            a.clock.run_for(12000);a.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===3")
            a.reload();a.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===3")
            expect(a.get_by_role('button',name='切换训练人，当前：合成乙')).to_be_visible()
        finally:
            for p in pages:p.close()
del Shell
if __name__=='__main__':unittest.main()
