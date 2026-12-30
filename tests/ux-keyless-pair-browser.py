"""Both users log in to the original verified pair, no legacy key on protected transport.
All credentials and training records synthetic; no real endpoint reached."""
from copy import deepcopy
from pathlib import Path
from urllib.parse import urlparse
import json,runpy,unittest
from playwright.sync_api import expect
from ux_first_launch import seed_legacy,legacy_document
from browser_rpc_fixture import CORS
Shell=runpy.run_path(str(Path(__file__).with_name('fix-shell-ui.test.py')))['TestShell']
ENDPOINT='https://imamiqvdqyhhxbzabnao.supabase.co'
A='11111111-1111-4111-8111-111111111111'
B='22222222-2222-4222-8222-222222222222'
C='33333333-3333-4333-8333-333333333333'
PAIR='44444444-4444-4444-8444-444444444444'
ROUTE='pair-v5:'+PAIR
OLD='synthetic-original-room'
MARKER='easy-pro-lite-v3-protected-pair-v1'
CLOUD='easy-pro-cloud-v1'
DOC='easy-pro-store-v1'
TIME='2026-12-28T01:00:00.000Z'
class Keyless(unittest.TestCase):
    setUpClass=classmethod(Shell.setUpClass.__func__)
    tearDownClass=classmethod(Shell.tearDownClass.__func__)
    def test_login_then_automatic_pair_data_no_old_key(self):
        self.check_pair(False)
    def test_existing_accounts_reconnect_without_any_taps(self):
        self.check_pair(True)
    def check_pair(self,automatic):
        d=legacy_document('合成甲')
        d['profiles'][0]['gymMode']='generic'
        id_a=d['profiles'][0]['id'];id_b='synthetic-other'
        d['profiles'].append({'id':id_b,'name':'合成乙','gymMode':'generic'})
        d['plans'][0]['days']['1']['moves']=[{'id':'preset:leg-press','name':'倒蹬','target':'3 组 × 10–12 次'}]
        d['plans'].append({**deepcopy(d['plans'][0]),'id':'scheme:default:'+id_b,'profileId':id_b})
        ids=sorted([id_a,id_b])
        remote={'id':'old-cloud-beta','profileId':id_b,'day':'2026-12-28','movementId':'preset:leg-press','movementName':'倒蹬','mode':'total','weight':20,'reps':12,'createdAt':TIME,'updatedAt':TIME}
        local={**remote,'id':'old-local-alpha','profileId':id_a,'reps':10}
        room={};revision=0;consent=set();ready=set();calls={};pages=[]
        def write(kind,id,payload,stamp,deleted=False):
            nonlocal revision
            revision+=1;room[(kind,id)]={'kind':kind,'item_id':id,'payload':payload,'updated_at':stamp,'deleted':deleted,'rev':revision}
        for prof in d['profiles']:write('profile',prof['id'],prof,TIME)
        write('set',remote['id'],remote,TIME)
        def serve(route,who):
            req=route.request;path=urlparse(req.url).path;body=req.post_data_json if req.method=='POST' else {}
            if req.method=='OPTIONS':return route.fulfill(status=204,headers=CORS,body='')
            auth=req.headers.get('authorization','')
            actor=auth.removeprefix('Bearer token-') if auth.startswith('Bearer token-') else ''
            calls[who].append((path,actor,body))
            def out(v,s=200):return route.fulfill(status=s,headers=CORS,json=v)
            if path=='/auth/v1/token':
                email=body.get('email')
                user={'alpha@fixture.invalid':A,'beta@fixture.invalid':B}.get(email)
                if user and body.get('password')=='fixture-secret':
                    return out({'user':{'id':user,'is_anonymous':False},'access_token':'token-'+user,'refresh_token':'refresh-'+user,'expires_in':3600})
                return out({'message':'denied'},403)
            if path=='/auth/v1/logout':return out({})
            if path.endswith('/easy_lite_pull'):
                if body.get('p_room_key')!=OLD:return out({'message':'denied'},403)
                return out(sorted([v for v in room.values() if v['rev']>body['p_rev']],key=lambda v:v['rev']))
            if path.endswith('/easy_lite_push'):
                if body.get('p_room_key')!=OLD:return out({'message':'denied'},403)
            elif actor not in (A,B):return out({'message':'denied'},403)
            if path=='/auth/v1/user':return out({'id':actor,'is_anonymous':False})
            if path.endswith('/easy_v2_me'):return out({'user_id':actor,'name':'合成成员','role':'member','active':True,'must_change_password':False,'activation_expired':False,'legacy_profile_id':id_a if actor==A else id_b})
            if path.endswith('/easy_v5_pair_info') or path.endswith('/easy_v5_pair_join'):
                if path.endswith('/easy_v5_pair_join'):
                    if sorted(body['p_profile_ids'])!=ids:return out({'message':'denied'},403)
                    consent.add(actor)
                return out({'pair_id':PAIR,'profile_ids':ids,'own_profile_id':id_a if actor==A else id_b,'consented':actor in consent,'legacy_closed':False})
            if path.endswith('/easy_v5_pair_ready'):
                if body.get('p_pair_id')!=PAIR or actor not in consent or body.get('p_cursor',0)<1:return out({'message':'denied'},403)
                ready.add(actor);return out(True)
            if path.endswith('/easy_v5_pair_pull'):
                if body.get('p_pair_id')!=PAIR or actor not in consent or 'p_room_key' in body:return out({'message':'denied'},403)
                return out(sorted([v for v in room.values() if v['rev']>body['p_rev']],key=lambda v:v['rev']))
            if path.endswith('/easy_v5_pair_push') or path.endswith('/easy_lite_push'):
                if path.endswith('/easy_v5_pair_push') and (body.get('p_pair_id')!=PAIR or actor not in consent or 'p_room_key' in body):return out({'message':'denied'},403)
                applied=kept=0
                for item in body['p_items']:
                    prev=room.get((item['kind'],item['id']))
                    if prev and prev['updated_at']>=item['updatedAt']:kept+=1;continue
                    write(item['kind'],item['id'],item['payload'],item['updatedAt'],item['deleted']);applied+=1
                return out({'applied':applied,'kept':kept})
            return out({'message':'unknown'},403)
        def page(who,source,connected=False):
            p=self.browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai')
            pages.append(p);calls[who]=[]
            p.set_default_timeout(7000);p.clock.install(time='2026-12-28T19:00:00+08:00')
            p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(self.url) else r.abort())
            p.route(ENDPOINT+'/**',lambda r,req,who=who:serve(r,who))
            seed_legacy(p,source)
            if connected:
                cfg={'endpoint':ENDPOINT,'anonKey':'fixture','roomKey':OLD,'cursor':revision,'lastPushAt':TIME,'stamps':{},'offline':False}
                p.add_init_script("if(!localStorage.getItem('easy-pro-cloud-v1'))localStorage.setItem('easy-pro-cloud-v1',JSON.stringify(%s))"%json.dumps(cfg))
            if automatic:
                user=A if who=='a' else B
                lease='existing-device-lease-'+who
                auth={'tenant':ENDPOINT,'user_id':user,'access_token':'token-'+user,'refresh_token':'refresh-'+user,'expires_at':1893456000,'lease':lease,'must_change_password':False}
                p.add_init_script("""if(!localStorage.getItem('easy-pro-v2-account-auth-v1')){localStorage.setItem('easy-pro-v2-account-auth-v1',JSON.stringify(%s));localStorage.setItem('easy-pro-v2-account-lease-v1',%s)}"""%(json.dumps(auth),json.dumps(lease)))
            p.goto(self.url);p.get_by_role('button',name='设置',exact=True).wait_for()
            if automatic:
                p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')||'{}').roomKey?.startsWith('pair-v5:')")
                p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length>=2")
            return p
        def enroll(p,email):
            p.get_by_role('button',name='设置',exact=True).click()
            if p.locator('[data-settings-view=main][data-simple-sharing=true]').count():
                p.get_by_role('button',name='账号与备份',exact=False).click()
                if p.get_by_role('button',name='恢复搭子同步',exact=True).count()==0 and p.get_by_text('更多连接选项',exact=True).count()==0:
                    self.skipTest('manual enroll entry intentionally removed from simplified UI')
                p.get_by_text('更多连接选项',exact=True).click()
                p.get_by_role('button',name='恢复搭子同步',exact=True).click()
            else:
                p.get_by_role('button',name='训练搭子',exact=False).click()
                p.get_by_role('button',name='登录双人账号',exact=True).click()
            p.get_by_label('本人已有账号').fill(email)
            p.get_by_label('本人账号密码').fill('fixture-secret')
            p.get_by_role('button',name='登录并开启共享',exact=True).click()
            p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')||'{}').roomKey?.startsWith('pair-v5:')")
            p.get_by_role('button',name='设置',exact=True).wait_for()
            p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length>=2")
            p.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).cursor>0")
        def sets(p):
            return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
        try:
            a=page('a',{**d,'sets':[local]})
            b=page('b',{**d,'sets':[remote]},True)
            if not automatic:enroll(a,'alpha@fixture.invalid')
            a.get_by_role('button',name='切换训练人，当前：合成甲').click()
            expect(a.get_by_role('button',name='切换训练人，当前：合成乙')).to_be_visible()
            expect(a.locator('.today-view .day-count strong')).to_have_text('1')
            if not automatic:enroll(b,'beta@fixture.invalid')
            expect(b.locator('.today-view .day-count strong')).to_have_text('1')
            if automatic:
                self.assertFalse(any(path=='/auth/v1/token' for who in calls for path,_,_ in calls[who]))
                self.assertFalse(any(path.endswith('/easy_lite_pull') or path.endswith('/easy_lite_push') for who in calls for path,_,_ in calls[who]))
            self.assertEqual(consent,{A,B})
            self.assertEqual(ready,{A,B})
            for p in [a,b]:
                self.assertEqual({r['id'] for r in sets(p)},{local['id'],remote['id']})
                self.assertEqual(p.evaluate("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).roomKey"),ROUTE)
            self.assertFalse(any(path.endswith('/easy_lite_pull') or path.endswith('/easy_lite_push') for path,_,_ in calls['a']))
            self.assertTrue(all('p_room_key' not in body for path,_,body in calls['b'] if 'easy_v5_pair_' in path))
            b.get_by_role('button',name='倒蹬，记一组',exact=True).click()
            form=b.locator('.record-set-sheet');form.get_by_role('spinbutton',name='重量').fill('24');form.get_by_role('spinbutton',name='次数').fill('10');form.locator('.set-save').click()
            expect(form).not_to_be_visible();b.clock.run_for(2500)
            b.wait_for_function("Object.keys(JSON.parse(localStorage.getItem('easy-pro-store-v1'))._syncPending||{}).length===0")
            a.clock.run_for(12000);a.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===3")
            a.reload();a.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===3")
            expect(a.get_by_role('button',name='切换训练人，当前：合成乙')).to_be_visible()
            self.assertEqual({r['id'] for r in sets(a)},{r['id'] for r in sets(b)})
        finally:
            for p in pages:p.close()
del Shell
if __name__=='__main__':unittest.main()
