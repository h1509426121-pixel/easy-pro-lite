"""Explicit isolated stage-only synthetic two-session REST rehearsal.
Requires a private chmod-0600 fixture from the approved synthetic Auth test.
Never prints credentials, JWTs, user IDs, record payloads or URLs.
"""
import json, os, sys, urllib.request, urllib.error, uuid
from concurrent.futures import ThreadPoolExecutor
p=os.environ['EASYPRO157_STAGE_FIXTURE']
assert os.stat(p).st_mode & 0o077 == 0
f=json.load(open(p))
assert f['url'].rstrip('/')=='https://ilrozzmlzneqtrujzlxo.supabase.co'
base=f['url'].rstrip('/'); owner=f['owner_id']; key=f['apiKey']
def post(path,data,token=None,expect=200):
    h={'apikey':key,'content-type':'application/json'}
    if token: h['Authorization']='Bearer '+token
    req=urllib.request.Request(base+path,json.dumps(data,ensure_ascii=False).encode(),headers=h,method='POST')
    try:
        with urllib.request.urlopen(req,timeout=25) as res:
            assert res.status==expect,(path,res.status,expect)
            return json.load(res)
    except urllib.error.HTTPError as e:
        # No body printing; return HTTP status for explicit denial assertion.
        if expect!=200: return e.code
        raise AssertionError(('unexpected HTTP status',path,e.code)) from None
def rpc(name,data,token,expect=200):return post('/rest/v1/rpc/easy_v4_lite_sync_'+name,data,token,expect)
def pull(token,after='0',head=None):return rpc('pull',{'p_after':after,'p_head':head},token)
def push(token,changes,op=None):return rpc('push',{'p_operation_id':op or str(uuid.uuid4()),'p_changes':changes},token)
def change(kind,id,value,expected='0',deleted=False):return {'kind':kind,'id':id,'expected':expected,'value':value,'deleted':deleted}
def setrow(id,weight=1,expected='0'):return change('set',id,{'id':id,'profileId':owner,'day':'2026-12-26','weight':weight,'reps':5},expected)
a=f['access_token']; auth=post('/auth/v1/token?grant_type=password',{'email':f['email'],'password':f['password']})
b=auth['access_token'];assert a!=b and auth['user']['id']==owner
assert pull(a)['revision']=='0','fixture already used; use a fresh synthetic account'
initial=[change('profile',owner,{'id':owner,'name':'合成测试','gymMode':'generic'}),change('scheme','scheme:default:'+owner,{'id':'scheme:default:'+owner,'profileId':owner,'entryType':'planScheme','source':'blank','name':'自由训练','active':True,'days':{}})]
with ThreadPoolExecutor(2) as pool:
    results=list(pool.map(lambda token:push(token,initial),[a,b]))
assert sorted(x['status'] for x in results)==['applied','conflict']
assert pull(a)['revision']=='2' and pull(b)['revision']=='2'
print('PASS two real Auth sessions concurrent first initialization, one winner')
with ThreadPoolExecutor(2) as pool:
    rs=list(pool.map(lambda t:push(t[0],[setrow(t[1])]),[(a,'synthetic-1'),(b,'synthetic-2')]))
assert all(x['status']=='applied' for x in rs)
assert pull(a)['revision']=='4';print('PASS independent rows concurrently committed without overwrite')
original=next(x for x in pull(a)['rows'] if x['id']=='synthetic-1'); r=original['revision']
op1,op2=str(uuid.uuid4()),str(uuid.uuid4())
inputs=[(a,[setrow('synthetic-1',2,r)],op1),(b,[setrow('synthetic-1',3,r)],op2)]
with ThreadPoolExecutor(2) as pool:rs=list(pool.map(lambda t:push(*t),inputs))
assert sorted(x['status'] for x in rs)==['applied','conflict']
winner=next(i for i,x in enumerate(rs) if x['status']=='applied')
loser=1-winner
assert push(*inputs[winner])['status']=='already' and push(*inputs[loser])['status']=='conflict'
r=rs[winner]['rows'][0]['revision'];print('PASS overlapping row CAS, exact replay and immutable conflict')
d=change('set','synthetic-1',{'kind':'set','deleted':True},r,True)
deleted=push(a,[d]);assert deleted['status']=='applied'
assert push(b,[setrow('synthetic-1',99,r)])['status']=='conflict'
recoverable=rpc('recoverable',{'p_after':'0'},b)['rows']; assert len(recoverable)==1
original=recoverable[0];assert original['value']['weight']==(2 if winner==0 else 3)
restored=push(b,[change('set',original['id'],original['value'],original['revision'])]);assert restored['status']=='applied'
assert not rpc('recoverable',{'p_after':'0'},a)['rows']
print('PASS deleted original recovery on second phone, stale edit cannot resurrect')
assert rpc('pull',{'p_after':'0','p_head':None},None,expect=401)>=400
assert post('/rest/v1/rpc/easy_v4_lite_sync_push',{'p_operation_id':str(uuid.uuid4()),'p_changes':[]},None,expect=401)>=400
print('PASS unauthenticated RPC denied')
print('All synthetic two-session actual JWT REST rehearsal checks passed.')
