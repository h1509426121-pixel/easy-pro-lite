"""Restore an already paired legacy device without a name-based grant.
All training records and credentials below are synthetic; no live HTTP calls."""
import json, runpy, unittest
from pathlib import Path
from playwright.sync_api import expect
from ux_first_launch import legacy_document, seed_legacy
from browser_rpc_fixture import CORS
Shell=runpy.run_path(str(Path(__file__).with_name('fix-shell-ui.test.py')))['TestShell']
ENDPOINT='https://imamiqvdqyhhxbzabnao.supabase.co'
PREFIX=ENDPOINT+'/rest/v1/rpc/'
CLOUD='easy-pro-cloud-v1'
DOC='easy-pro-store-v1'
KEY='0123456789abcdef'*2
DAY='2026-12-28'
TIME=DAY+'T01:00:00.000Z'

class Reconnect(unittest.TestCase):
    setUpClass=classmethod(Shell.setUpClass.__func__)
    tearDownClass=classmethod(Shell.tearDownClass.__func__)

    def test_recover_only_matching_pair_and_keep_both_sides_records(self):
        doc=legacy_document('合成甲')
        owner=doc['profiles'][0]['id']
        doc['profiles'].append({'id':'synthetic-other','name':'合成乙'})
        doc['plans'].append({**doc['plans'][0],'id':'scheme:default:synthetic-other','profileId':'synthetic-other'})
        old={'id':'local-record','profileId':owner,'day':DAY,'movementId':'preset:leg-press','movementName':'倒蹬','mode':'total','weight':20,'reps':10,'createdAt':TIME,'updatedAt':TIME}
        new={**old,'id':'cloud-record','profileId':'synthetic-other','reps':12}
        rows={};rev=0;calls={}
        def put(kind,id,payload,stamp):
            nonlocal rev
            rev+=1; rows[(kind,id)]=dict(kind=kind,item_id=id,payload=payload,deleted=False,updated_at=stamp,rev=rev)
        for prof in doc['profiles']:put('profile',prof['id'],prof,TIME)
        put('set',new['id'],new,TIME)
        def serve(route,who):
            req=route.request
            name=req.url[len(PREFIX):]
            if name not in ('easy_lite_pull','easy_lite_push'):return route.abort()
            if req.method=='OPTIONS':return route.fulfill(status=204,headers=CORS,body='')
            body=req.post_data_json
            calls[who].append(name)
            if body['p_room_key']!=KEY:
                return route.fulfill(json=[] if name=='easy_lite_pull' else {'applied':0,'kept':len(body['p_items'])},headers=CORS)
            if name=='easy_lite_pull':
                result=sorted([v for v in rows.values() if v['rev']>body['p_rev']],key=lambda v:v['rev'])
            else:
                applied=kept=0
                for item in body['p_items']:
                    oldrow=rows.get((item['kind'],item['id']))
                    if oldrow and item['updatedAt']<=oldrow['updated_at']:kept+=1;continue
                    put(item['kind'],item['id'],item['payload'],item['updatedAt']);applied+=1
                result={'applied':applied,'kept':kept}
            route.fulfill(json=result,headers=CORS)
        pages=[]
        def page(who,d,connected=False):
            p=self.browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,timezone_id='Asia/Shanghai')
            pages.append(p); calls[who]=[]
            p.set_default_timeout(4500)
            p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(self.url) else r.abort())
            p.route(PREFIX+'**',lambda r,req,who=who:serve(r,who))
            p.clock.install(time='2026-12-28T19:00:00+08:00')
            seed_legacy(p,d)
            cfg={'endpoint':ENDPOINT,'anonKey':'fixture','roomKey':KEY if connected else '','offline':not connected,'cursor':rev if connected else 0,'lastPushAt':'2026-12-28T02:00:00.000Z' if connected else '','stamps':{}}
            p.add_init_script("if(%s&&!localStorage.getItem('easy-pro-cloud-v1'))localStorage.setItem('easy-pro-cloud-v1',JSON.stringify(%s));Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>{window.fixtureCopied=s}}})"%('false' if connected is None else 'true',json.dumps(cfg)))
            p.goto(self.url)
            p.get_by_role('button',name='设置',exact=True).wait_for()
            return p
        def cloud(p):return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')||'{}')")
        def sets(p):return p.evaluate("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets")
        def open_restore(p):
            p.get_by_role('button',name='设置',exact=True).click()
            p.get_by_role('button',name='训练搭子',exact=False).click()
            p.get_by_role('button',name='恢复原同步',exact=True).click()
        try:
            source=page('source',{**doc,'sets':[new]},True)
            source.get_by_role('button',name='设置',exact=True).click()
            source.get_by_role('button',name='数据与同步',exact=False).click()
            source.get_by_role('button',name='复制恢复码',exact=True).click()
            code=source.evaluate('window.fixtureCopied')
            self.assertTrue(code)
            receiver=page('receiver',{**doc,'sets':[old]})
            open_restore(receiver)
            n=len(calls['receiver'])
            # Same nickname, wrong room/key: validate before sending or changing any data.
            receiver.get_by_label('恢复码',exact=True).fill('EASY-RECOVER-1:'+('f'*32))
            receiver.get_by_role('button',name='确认恢复同步',exact=True).click()
            expect(receiver.get_by_role('alert')).to_be_visible()
            self.assertEqual(sets(receiver),[old])
            self.assertFalse(cloud(receiver)['roomKey'])
            self.assertNotIn('easy_lite_push',calls['receiver'][n:])
            receiver.get_by_label('恢复码',exact=True).fill(code)
            receiver.get_by_role('button',name='确认恢复同步',exact=True).click()
            receiver.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-cloud-v1')).roomKey.length===32")
            receiver.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===2")
            self.assertEqual({r['id']:r for r in sets(receiver)},{r['id']:r for r in [old,new]})
            self.assertEqual(len([r for r in rows.values() if r['kind']=='set']),2)
            receiver.get_by_role('dialog',name='设置').get_by_role('button',name='关闭',exact=True).click()
            receiver.get_by_role('button',name='切换训练人，当前：合成甲').click()
            expect(receiver.get_by_role('button',name='切换训练人，当前：合成乙')).to_be_visible()
            expect(receiver.locator('.today-view .day-count strong')).to_have_text('1')
            # A subsequent restart resumes the same connection with no code entry.
            receiver.reload()
            expect(receiver.get_by_role('button',name='切换训练人，当前：合成乙')).to_be_visible()
            expect(receiver.locator('.today-view .day-count strong')).to_have_text('1')
            source.clock.run_for(12000)
            source.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===2")
            self.assertEqual({r['id']:r for r in sets(source)},{r['id']:r for r in sets(receiver)})
            # Identical displayed nickname but different owner ID must be rejected.
            stranger=page('stranger',{**doc,'profiles':[doc['profiles'][0],{'id':'wrong-id','name':'合成乙'}],'sets':[old]})
            open_restore(stranger);stranger.get_by_label('恢复码',exact=True).fill(code)
            stranger.get_by_role('button',name='确认恢复同步',exact=True).click()
            expect(stranger.get_by_role('alert')).to_be_visible()
            self.assertFalse(cloud(stranger)['roomKey'])
            self.assertNotIn('easy_lite_push',calls['stranger'])
            self.assertEqual(sets(stranger),[old])
            missing=page('missing',doc,None)
            open_restore(missing)
            missing.get_by_label('恢复码',exact=True).fill(code)
            missing.get_by_role('button',name='确认恢复同步',exact=True).click()
            missing.wait_for_function("JSON.parse(localStorage.getItem('easy-pro-store-v1')).sets.length===2")
            self.assertEqual({r['id'] for r in sets(missing)},{old['id'],new['id']})
            solo=page('solo',legacy_document('新朋友'),None)
            solo.get_by_role('button',name='设置',exact=True).click()
            solo.get_by_role('button',name='训练搭子',exact=False).click()
            expect(solo.get_by_role('button',name='恢复原同步',exact=True)).to_have_count(0)
            self.assertEqual(calls['solo'],[])
        finally:
            for p in pages:p.close()
del Shell
if __name__=='__main__':unittest.main()
