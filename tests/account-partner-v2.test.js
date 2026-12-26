import { describe, expect, it, vi } from 'vitest'
import { ACCOUNT_PARTNER_V2_ENABLED, ACCOUNT_PARTNER_SESSION_KEY, createAccountPartnerV2 } from '../src/core/accountPartnerV2'
const A = '00000000-0000-4000-8000-000000000001', B = '00000000-0000-4000-8000-000000000002', R = '00000000-0000-4000-8000-000000000003'
const now = 1_800_000_000_000
const storage = () => { const m = new Map(); return {getItem:k=>m.get(k) ?? null, setItem:(k,v)=>m.set(k,String(v)), removeItem:k=>m.delete(k)} }
const response = (data, status=200) => ({ ok: status >= 200 && status < 300, status, text: async () => data === undefined ? '' : JSON.stringify(data) })
const grant = (id=A, expires=3600) => ({access_token:'access-'+id,refresh_token:'refresh-'+id,expires_in:expires,user:{id}})
const record = {id:'lite-set-1',payload:{kind:'set',sessionId:'lite-session-1',d:'2026-12-25',start:now,exId:'bench-press',set:{w:20,r:8,done:true,note:'组间休息'}}}
const defer = () => { let resolve; const promise=new Promise(r=>{resolve=r}); return {promise,resolve} }
const setup=(override=()=>undefined, opts={})=>{
 const st=opts.storage??storage(), calls=[]
 const fetchImpl=vi.fn(async(url,options)=>{
  const u=new URL(url),body=options.body?JSON.parse(options.body):null,token=options.headers.Authorization
  const c={path:u.pathname,query:u.searchParams,body,token,options};calls.push(c)
  expect(u.origin).toBe('https://imamiqvdqyhhxbzabnao.supabase.co')
  expect(options.redirect).toBe('error')
  const custom=override(c); if(custom!==undefined)return await custom
  const id=token==='Bearer access-'+B?B:A
  if(c.path.endsWith('/easy-phone-auth')) return response({email:'mapped@example.invalid'})
  if(c.path.endsWith('/token')) return response(grant(body.email==='b@example.invalid'||body.refresh_token==='refresh-'+B?B:A))
  if(c.path.endsWith('/user')) return response({id})
  if(c.path.endsWith('/easy_v2_me')) return response({user_id:id,legacy_profile_id:'p-'+id,name:'测试用户',role:'user',must_change_password:false,activation_expired:false})
  if(c.path.endsWith('/logout')) return response(undefined,204)
  throw Error('unknown route '+c.path)
 })
 const client=createAccountPartnerV2({storage:st,fetchImpl,enabled:true,now:opts.now??(()=>now),timeoutMs:opts.timeoutMs??1000})
 return {client,calls,st,fetchImpl}
}
describe('formal account partner adapter',()=>{
 it('disabled by default, does not consult old shared-room key or make requests',async()=>{
  const st=storage(),fetchImpl=vi.fn();st.setItem('easy_account_session_v1',JSON.stringify(grant()))
  const c=createAccountPartnerV2({storage:st,fetchImpl})
  expect(ACCOUNT_PARTNER_V2_ENABLED).toBe(false);expect(c.localIdentity()).toBeNull()
  await expect(c.login('11111111111','secret')).rejects.toMatchObject({code:'FEATURE_DISABLED'})
  expect(fetchImpl).not.toHaveBeenCalled()
 })
 it('numeric sign-in resolves only explicit account then verifies Auth uid and formal account; no secret in returned identity',async()=>{
  const {client,calls,st}=setup();expect(client.localIdentity()).toBeNull();expect(await client.restore()).toBeNull();expect(calls).toHaveLength(0)
  const me=await client.login('111 1111-1111','secret')
  expect(me).toMatchObject({user_id:A,legacy_profile_id:'p-'+A})
  expect(me).not.toHaveProperty('access_token');expect(client.localIdentity()).toBe(A)
  expect(calls.map(c=>c.path.split('/').at(-1))).toEqual(['easy-phone-auth','token','user','easy_v2_me'])
  expect(calls[0].body).toEqual({action:'resolve',phone:'11111111111'})
  expect(calls[1].query.get('grant_type')).toBe('password')
  expect(calls[1].body).toEqual({email:'mapped@example.invalid',password:'secret'})
  expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).not.toContain('secret')
  expect(await client.restore()).toMatchObject({user_id:A})
 })
 it('refuses mismatched identities and never persists unverified grants',async()=>{
  for(const suffix of ['/user','/easy_v2_me']){
   const {client,st}=setup(c=>c.path.endsWith(suffix)?response(c.path.endsWith('/user')?{id:B}:{user_id:B}):undefined)
   await expect(client.login('a@example.invalid','secret')).rejects.toMatchObject({code:'IDENTITY_MISMATCH'})
   expect(client.localIdentity()).toBeNull();expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
  }
 })
 it('account switch fences a late login and a pending RPC; no old token sent after user check returns',async()=>{
  const old=defer(), entered=defer();let delayed=false
  const {client,calls}=setup(c=>{
   if(delayed&&c.path.endsWith('/user')&&c.token==='Bearer access-'+A){delayed=false;entered.resolve();return old.promise}
   if(c.path.endsWith('/easy_v2_partners'))return response([])
  })
  await client.login('a@example.invalid','x');delayed=true
  const stale=client.listPartners();const staleCheck=expect(stale).rejects.toMatchObject({code:'SESSION_CHANGED'});await entered.promise
  await client.login('b@example.invalid','x');old.resolve(response({id:A}));await staleCheck
  expect(client.localIdentity()).toBe(B)
  expect(calls.filter(c=>c.path.endsWith('/easy_v2_partners'))).toHaveLength(0)
  await expect(client.listPartners(A)).rejects.toMatchObject({code:'SESSION_CHANGED'})
 })
 it('new sign-in wins over delayed earlier sign-in and logout invalidates in-flight response',async()=>{
  const old=defer(),entered=defer(),rpc=defer(),rpcEntered=defer()
  const {client}=setup(c=>{
   if(c.path.endsWith('/token')&&c.body.email==='a@example.invalid'){entered.resolve();return old.promise}
   if(c.path.endsWith('/easy_v2_partners')){rpcEntered.resolve();return rpc.promise}
  })
  const first=client.login('a@example.invalid','x');const firstCheck=expect(first).rejects.toMatchObject({code:'SESSION_CHANGED'})
  await entered.promise;await client.login('b@example.invalid','x');old.resolve(response(grant()));await firstCheck
  const pending=client.listPartners();const pendingCheck=expect(pending).rejects.toMatchObject({code:'SESSION_CHANGED'});await rpcEntered.promise
  await client.logout();rpc.resolve(response([{user_id:A,name:'他',can_record_for:true,can_record_for_me:false}]));await pendingCheck
  expect(client.localIdentity()).toBeNull()
 })
 it('uses exact independent link/grant flags and verifies owner-bearing envelopes',async()=>{
  const {client,calls}=setup(c=>{
   switch(c.path.split('/').at(-1)){
   case 'easy_v2_partners':return response([{user_id:B,name:'搭子',can_record_for:true,can_record_for_me:false}])
   case 'easy_v2_partner_link_list':return response({owner_id:A,requests:[{request_id:R,other_id:B,other_name:'搭子',direction:'incoming',created_at:'2026-12-25T10:00:00Z',expires_at:'2026-12-26T10:00:00Z'}]})
   case 'easy_v2_partner_link_request':return response({owner_id:A,request_id:R,status:'pending',expires_at:'2026-12-26T10:00:00Z',reused:false})
   case 'easy_v2_partner_link_respond':return response({owner_id:A,request_id:R,status:'accepted'})
   case 'easy_v2_partner_link_cancel':return response({owner_id:A,request_id:R,status:'cancelled'})
   case 'easy_v2_partner_unlink':return response({owner_id:A,partner_id:B,revoked:2})
   case 'easy_v2_partner_set':return response(undefined,204)
   }
  })
  await client.login('a@example.invalid','x')
  expect(await client.listPartners()).toEqual([{id:B,name:'搭子',allow:true,allowForMe:false}])
  expect((await client.listLinks())[0]).toMatchObject({id:R,otherId:B,incoming:true})
  expect(await client.requestLink('11111111111')).toMatchObject({request_id:R})
  expect(await client.respondLink(R,true)).toMatchObject({status:'accepted'})
  await client.cancelLink(R);await client.unlink(B);await client.revokeGrant(B)
  expect(calls.find(c=>c.path.endsWith('link_request')).body).toEqual({p_email:'mapped@example.invalid'})
  expect(calls.find(c=>c.path.endsWith('link_respond')).body).toEqual({p_request:R,p_accept:true})
  expect(calls.find(c=>c.path.endsWith('_set')).body).toEqual({p_partner:B,p_allow:false})
  expect(calls.filter(c=>c.path.endsWith('/easy-phone-auth'))[0].token).toBe('Bearer access-'+A)
 })
 it('uses dedicated push/pull only, rejects unknown health fields and wrong owner or cursor',async()=>{
  let bad=false
  const {client,calls}=setup(c=>{
   if(c.path.endsWith('_record_push'))return response({owner_id:bad?A:B,accepted:[record.id],rejected:[]})
   if(c.path.endsWith('_record_pull'))return response({owner_id:A,records:[{...record,created_by:B,seq:4,created_at:'2026-12-25T10:00:00Z'}],server_seq:bad?5:4})
  })
  await client.login('a@example.invalid','x')
  expect(await client.pushRecords(B,[record])).toMatchObject({owner_id:B,accepted:[record.id]})
  expect(await client.pullRecords(0,5)).toMatchObject({owner_id:A,server_seq:4})
  const before=calls.length
  await expect(client.pushRecords(B,[{...record,payload:{...record.payload,weight:75}}])).rejects.toMatchObject({code:'INVALID_RECORD'})
  await expect(client.pushRecords(B,[{...record,payload:{...record.payload,set:{...record.payload.set,sides:{bodyFat:22}}}}])).rejects.toMatchObject({code:'INVALID_RECORD'})
  expect(calls).toHaveLength(before)
  bad=true;await expect(client.pushRecords(B,[record])).rejects.toMatchObject({code:'OWNER_MISMATCH'})
  await expect(client.pullRecords(0,5)).rejects.toMatchObject({code:'INVALID_RESPONSE'})
 })
 it('session refresh is single flight and identity pinned; local network error retains session',async()=>{
  let clock=now, refresh=false, fail=false
  const {client,calls,st}=setup(c=>{
   if(c.path.endsWith('/token')&&c.query.get('grant_type')==='refresh_token'){if(fail)return response({error:'server_error'},503);refresh=true;return response(grant(A))}
   if(c.path.endsWith('/easy_v2_partners'))return response([])
  },{now:()=>clock})
  await client.login('a@example.invalid','x');clock+=3_600_000;fail=true
  const before=st.getItem(ACCOUNT_PARTNER_SESSION_KEY)
  await expect(client.restore()).rejects.toMatchObject({code:'SERVICE_UNAVAILABLE'})
  expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBe(before)
  fail=false;await Promise.all([client.listPartners(),client.listPartners()])
  expect(refresh).toBe(true)
  expect(calls.filter(c=>c.path.endsWith('/token')&&c.query.get('grant_type')==='refresh_token')).toHaveLength(2)
 })
 it('one hard deadline includes response parsing, never persists an incomplete login',async()=>{
  const stalled=defer()
  const {client,calls,st}=setup(c=>c.path.endsWith('/token')?{ok:true,status:200,text:()=>stalled.promise}:undefined,{timeoutMs:20})
  await expect(client.login('a@example.invalid','password')).rejects.toMatchObject({code:'TIMEOUT'})
  expect(calls[0].options.signal.aborted).toBe(true);expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
  stalled.resolve(JSON.stringify(grant()))
 })
})

describe('separate mutual and Lite-native contracts',()=>{
 const liteSet={day:'2026-12-25',movementId:'custom-movement',movementName:'自定义动作',equipmentId:'rack',mode:'plates',weight:20,reps:8,perSide:true,note:'合成数据'}
 const liteEntry='lite-partner:00000000-0000-4000-8000-000000000004'
 const stamp='2026-12-25T10:00:00.000Z'
 it('never downgrades mutual request to one-way authorization and hides unaccepted outgoing identity',async()=>{
   const {client,calls}=setup(c=>{
     switch(c.path.split('/').at(-1)){
       case 'easy_v2_mutual_request':return response({owner_id:A,request_id:R,status:'pending',direction:'outgoing',expires_at:stamp,reused:false})
       case 'easy_v2_mutual_request_existing':return response({owner_id:A,request_id:R,status:'pending',direction:'incoming',expires_at:stamp,reused:true})
       case 'easy_v2_mutual_list':return response({owner_id:A,requests:[{request_id:R,direction:'outgoing',other_id:null,other_name:'',created_at:stamp,expires_at:stamp}]})
       case 'easy_v2_mutual_respond':return response({owner_id:A,request_id:R,status:'accepted'})
       case 'easy_v2_mutual_cancel':return response({owner_id:A,request_id:R,status:'cancelled'})
       case 'easy_v2_mutual_unlink':return response({owner_id:A,partner_id:B,revoked:2,cancelled:1})
     }
   })
   await client.login('a@example.invalid','x')
   expect(await client.requestMutual('11111111111')).toMatchObject({status:'pending',direction:'outgoing'})
   expect(await client.upgradeMutual(B)).toMatchObject({status:'pending',direction:'incoming'})
   expect((await client.listMutual())[0]).toMatchObject({id:R,otherId:null,otherName:'',incoming:false})
   expect(await client.respondMutual(R,true)).toMatchObject({status:'accepted'})
   await client.cancelMutual(R);await client.unlinkMutual(B)
   expect(calls.some(c=>c.path.includes('partner_link_'))).toBe(false)
 })
 it('rejects wrong mutual owner and malformed outgoing visibility',async()=>{
   let wrongOwner=true
   const {client}=setup(c=>c.path.endsWith('mutual_list')?response({owner_id:wrongOwner?B:A,requests:[{request_id:R,direction:'outgoing',other_id:B,other_name:'泄漏',created_at:stamp,expires_at:stamp}]}):undefined)
   await client.login('a@example.invalid','x')
   await expect(client.listMutual()).rejects.toMatchObject({code:'OWNER_MISMATCH'})
   wrongOwner=false;await expect(client.listMutual()).rejects.toMatchObject({code:'INVALID_RESPONSE'})
 })
 it('Lite-native sends full set only, keeps exact idempotent receipt and decimal cursor; rejects unsafe fields',async()=>{
   let bad=false
   const {client,calls}=setup(c=>{
     if(c.path.endsWith('lite_partner_submit'))return response({owner_id:bad?A:B,entry_id:liteEntry,duplicate:false})
     if(c.path.endsWith('lite_partner_pull'))return response({owner_id:A,records:[{cursor:'9007199254740993',entry_id:liteEntry,created_by:B,received_at:stamp,payload:{...liteSet,id:liteEntry,createdAt:stamp,updatedAt:stamp}}],server_cursor:bad?'9007199254740994':'9007199254740993'})
   })
   await client.login('a@example.invalid','x')
   expect(await client.submitLiteRecord(B,'stable-id',liteSet)).toEqual({owner_id:B,entry_id:liteEntry,duplicate:false})
   expect((await client.pullLiteRecords('9007199254740992',2)).records[0].payload).toMatchObject(liteSet)
   expect(calls.find(c=>c.path.endsWith('lite_partner_submit')).body).toEqual({p_owner:B,p_client_id:'stable-id',p_set:liteSet})
   const before=calls.length
   await expect(client.submitLiteRecord(B,'stable-id',{...liteSet,profileId:'private'})).rejects.toMatchObject({code:'INVALID_RECORD'})
   expect(calls.length).toBe(before)
   bad=true
   await expect(client.submitLiteRecord(B,'stable-id',liteSet)).rejects.toMatchObject({code:'OWNER_MISMATCH'})
   await expect(client.pullLiteRecords('9007199254740992',2)).rejects.toMatchObject({code:'INVALID_RESPONSE'})
 })
})

describe('durable identity lease and actual account flags',()=>{
 it('logout in another adapter fences login still waiting for a grant even while storage is empty',async()=>{
   const st=storage(),old=defer(),entered=defer()
   const {client:first}=setup(c=>{
     if(c.path.endsWith('/token')){entered.resolve();return old.promise}
   },{storage:st})
   const {client:second}=setup(()=>undefined,{storage:st})
   const pending=first.login('a@example.invalid','x')
   const check=expect(pending).rejects.toMatchObject({code:'SESSION_CHANGED'})
   await entered.promise;await second.logout();old.resolve(response(grant()))
   await check;expect(first.localIdentity()).toBeNull();expect(second.localIdentity()).toBeNull()
 })
 it('actual me account state and role are verified, required password change/expired activation blocked',async()=>{
   for(const extra of [{must_change_password:true},{must_change_password:undefined},{activation_expired:true}]){
     const {client,st}=setup(c=>c.path.endsWith('/easy_v2_me')?response({user_id:A,name:'测试用户',role:'user',legacy_profile_id:null,must_change_password:false,activation_expired:false,...extra}):undefined)
     await expect(client.login('a@example.invalid','x')).rejects.toMatchObject({code:'ACCOUNT_REQUIRED'})
     expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
   }
   const {client}=setup()
   expect(await client.login('a@example.invalid','x')).toMatchObject({user_id:A,display_name:'测试用户',role:'user',must_change_password:false,activation_expired:false})
 })
})

describe('AUTH release-review: formal identity and lease boundaries',()=>{
 it('AUTH-01 rejects an explicit anonymous grant before persisting authentication',async()=>{
  const {client,st,calls}=setup(c=>c.path.endsWith('/token')?response({...grant(),user:{id:A,is_anonymous:true}}):undefined)
  await expect(client.login('a@example.invalid','pw')).rejects.toMatchObject({code:'ACCOUNT_REQUIRED'})
  expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
  expect(calls.some(c=>c.path.endsWith('/easy_v2_me'))).toBe(false)
 })
 it('AUTH-02 rejects an explicitly anonymous Auth user even with matching UUID',async()=>{
  const {client,st}=setup(c=>c.path.endsWith('/user')?response({id:A,is_anonymous:true}):undefined)
  await expect(client.login('a@example.invalid','pw')).rejects.toMatchObject({code:'ACCOUNT_REQUIRED'})
  expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
 })
 it('AUTH-03 rejects an explicit anonymous formal account response',async()=>{
  const {client,st}=setup(c=>c.path.endsWith('/easy_v2_me')?response({user_id:A,name:'合成',is_anonymous:true,role:'user',must_change_password:false}):undefined)
  await expect(client.login('a@example.invalid','pw')).rejects.toMatchObject({code:'ACCOUNT_REQUIRED'})
  expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
 })
 it('AUTH-04 explicit account-not-found 404 preserves accurate user-facing outcome',async()=>{
  const {client,st}=setup(c=>c.path.endsWith('/easy-phone-auth')?response({code:'ACCOUNT_NOT_FOUND'},404):undefined)
  await expect(client.login('11111111111','pw')).rejects.toMatchObject({code:'ACCOUNT_NOT_FOUND'})
  expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
 })
 it('AUTH-05 generic 404 remains a missing-interface error, not an account lookup result',async()=>{
  const {client}=setup(c=>c.path.endsWith('/easy-phone-auth')?response({code:'HTTP_NOT_FOUND'},404):undefined)
  await expect(client.login('11111111111','pw')).rejects.toMatchObject({code:'RPC_UNAVAILABLE'})
 })
 it('AUTH-06 PostgREST schema-cache miss stays RPC_UNAVAILABLE even with status 400',async()=>{
  const {client}=setup(c=>c.path.endsWith('/easy_v2_me')?response({code:'PGRST202'},400):undefined)
  await expect(client.login('a@example.invalid','pw')).rejects.toMatchObject({code:'RPC_UNAVAILABLE'})
 })
 it('AUTH-07 formal account marked inactive cannot establish session despite matching UUID',async()=>{
  const {client,st}=setup(c=>c.path.endsWith('/easy_v2_me')?response({user_id:A,name:'合成',active:false,must_change_password:false}):undefined)
  await expect(client.login('a@example.invalid','pw')).rejects.toMatchObject({code:'ACCOUNT_REQUIRED'})
  expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
 })
 it('AUTH-08 initial active session cannot use explicitly anonymous refresh grant',async()=>{
  let clock=now
  const {client,st,calls}=setup(c=>{
   if(c.path.endsWith('/token')&&c.query.get('grant_type')==='refresh_token') return response({...grant(),user:{id:A,is_anonymous:true}})
   if(c.path.endsWith('/easy_v2_partners')) return response([])
  },{now:()=>clock})
  await client.login('a@example.invalid','pw')
  const old=st.getItem(ACCOUNT_PARTNER_SESSION_KEY);clock+=3_600_000
  await expect(client.listPartners()).rejects.toMatchObject({code:'ACCOUNT_REQUIRED'})
  expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBe(old)
  expect(calls.some(c=>c.path.endsWith('/easy_v2_partners'))).toBe(false)
 })
 it('AUTH-09 a malformed explicit anonymous marker is not silently treated as a formal account',async()=>{
  const {client,st}=setup(c=>c.path.endsWith('/user')?response({id:A,is_anonymous:'false'}):undefined)
  await expect(client.login('a@example.invalid','pw')).rejects.toMatchObject({code:'ACCOUNT_REQUIRED'})
  expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
 })
 it('AUTH-10 cross-instance lease switch after matching user verification prevents formal RPC',async()=>{
  const shared=storage(),wait=defer(),entered=defer()
  let pause=false
  const first=setup(c=>{
   if(pause&&c.path.endsWith('/easy_v2_me')){entered.resolve();return wait.promise}
   if(c.path.endsWith('/easy_v2_partners'))return response([])
  },{storage:shared})
  const second=setup(()=>undefined,{storage:shared})
  await first.client.login('a@example.invalid','pw');pause=true
  const p=first.client.listPartners(),check=expect(p).rejects.toMatchObject({code:'SESSION_CHANGED'})
  await entered.promise;await second.client.login('b@example.invalid','pw');wait.resolve(response({user_id:A,must_change_password:false}))
  await check
  expect(first.calls.some(c=>c.path.endsWith('/easy_v2_partners'))).toBe(false)
  expect(second.client.localIdentity()).toBe(B)
 })
})

describe('concurrent readiness verification, never permission cache',()=>{
 it('coalesces three simultaneous same-session readiness checks but runs every endpoint and re-verifies the next call',async()=>{
  const hold=defer(),entered=defer();let block=false
  const {client,calls}=setup(c=>{
   if(block&&c.path.endsWith('/user')){entered.resolve();return hold.promise}
   if(c.path.endsWith('/easy_v2_partners'))return response([])
   if(c.path.endsWith('/easy_v2_mutual_list'))return response({owner_id:A,requests:[]})
   if(c.path.endsWith('/easy_v2_lite_partner_pull'))return response({owner_id:A,records:[],server_cursor:'0'})
  })
  await client.login('a@example.invalid','x');calls.length=0;block=true
  const jobs=[client.listPartners(A),client.listMutual(A),client.pullLiteRecords('0',10,A)]
  await entered.promise;block=false;hold.resolve(response({id:A}))
  await Promise.all(jobs)
  expect(calls.filter(c=>c.path.endsWith('/user'))).toHaveLength(1)
  expect(calls.filter(c=>c.path.endsWith('/easy_v2_me'))).toHaveLength(1)
  expect(calls.filter(c=>/partners|mutual_list|lite_partner_pull$/.test(c.path))).toHaveLength(3)
  await client.listPartners(A)
  expect(calls.filter(c=>c.path.endsWith('/user'))).toHaveLength(2)
  expect(calls.filter(c=>c.path.endsWith('/easy_v2_me'))).toHaveLength(2)
 })
 it('fences all shared waiters on account switch and new account gets independent verification',async()=>{
  const hold=defer(),entered=defer();let block=false
  const {client,calls}=setup(c=>{
   if(block&&c.path.endsWith('/user')&&c.token==='Bearer access-'+A){entered.resolve();return hold.promise}
   if(c.path.endsWith('/easy_v2_partners'))return response([])
   if(c.path.endsWith('/easy_v2_mutual_list'))return response({owner_id:c.token==='Bearer access-'+B?B:A,requests:[]})
  })
  await client.login('a@example.invalid','x');calls.length=0;block=true
  const first=client.listPartners(A),second=client.listMutual(A)
  const checks=[expect(first).rejects.toMatchObject({code:'SESSION_CHANGED'}),expect(second).rejects.toMatchObject({code:'SESSION_CHANGED'})]
  await entered.promise
  await client.login('b@example.invalid','x')
  expect(await client.listPartners(B)).toEqual([])
  hold.resolve(response({id:A}));await Promise.all(checks)
  expect(calls.filter(c=>c.token==='Bearer access-'+A&&c.path.endsWith('/user'))).toHaveLength(1)
  expect(calls.filter(c=>c.token==='Bearer access-'+A&&/partners|mutual_list/.test(c.path))).toHaveLength(0)
  expect(client.localIdentity()).toBe(B)
 })
 it('failed shared readiness never invokes endpoint and never becomes a cached failure',async()=>{
  const hold=defer(),entered=defer();let block=false
  const {client,calls}=setup(c=>{
   if(block&&c.path.endsWith('/easy_v2_me')){entered.resolve();return hold.promise}
   if(c.path.endsWith('/easy_v2_partners'))return response([])
  })
  await client.login('a@example.invalid','x');calls.length=0;block=true
  const one=client.listPartners(A),two=client.listPartners(A)
  const checks=[expect(one).rejects.toMatchObject({code:'ACCOUNT_REQUIRED'}),expect(two).rejects.toMatchObject({code:'ACCOUNT_REQUIRED'})]
  await entered.promise;block=false;hold.resolve(response({user_id:A,must_change_password:true}));await Promise.all(checks)
  expect(calls.filter(c=>c.path.endsWith('/easy_v2_me'))).toHaveLength(1)
  expect(calls.filter(c=>c.path.endsWith('/easy_v2_partners'))).toHaveLength(0)
  expect(await client.listPartners(A)).toEqual([])
  expect(calls.filter(c=>c.path.endsWith('/easy_v2_me'))).toHaveLength(2)
 })
})

describe('explicit numeric account registration',()=>{
 const numeric='123 4567-8910', phone='12345678910',password='synthetic密码123'
 const ack=response({ok:true,status:200})
 it('registers normalized numeric ID through official action then exact login and identity verification; no password persisted',async()=>{
  const {client,calls,st}=setup(c=>c.body?.action==='register'?ack:undefined)
  const me=await client.register(numeric,password)
  expect(me).toMatchObject({user_id:A,legacy_profile_id:'p-'+A});expect(client.localIdentity()).toBe(A)
  expect(calls.map(c=>c.path.split('/').at(-1))).toEqual(['easy-phone-auth','easy-phone-auth','token','user','easy_v2_me'])
  expect(calls[0].body).toEqual({action:'register',phone,password})
  expect(calls[1].body).toEqual({action:'resolve',phone})
  expect(calls[2].body).toEqual({email:'mapped@example.invalid',password})
  expect(JSON.stringify(me)).not.toContain(password);expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).not.toContain(password)
 })
 it('does not trust idempotent existing-account registration; incorrect password is rejected by actual login',async()=>{
  const {client,calls,st}=setup(c=>c.body?.action==='register'?ack:c.path.endsWith('/token')?response({error_code:'invalid_credentials'},400):undefined)
  await expect(client.register(numeric,password)).rejects.toMatchObject({code:'INVALID_CREDENTIALS'})
  expect(calls.map(c=>c.path.split('/').at(-1))).toEqual(['easy-phone-auth','easy-phone-auth','token'])
  expect(client.localIdentity()).toBeNull();expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
 })
 it('rejects invalid numeric IDs and passwords before network or existing login mutation',async()=>{
  const {client,calls,st}=setup()
  await client.login('a@example.invalid','old');const raw=st.getItem(ACCOUNT_PARTNER_SESSION_KEY);calls.length=0
  for(const [id,pw] of [['email@example.invalid',password],['123',password],[numeric,'1234567'],[numeric,'😀😀😀😀😀😀😀'],[numeric,null]]){
   await expect(client.register(id,pw)).rejects.toMatchObject({code:'INVALID_INPUT'})
  }
  expect(calls).toHaveLength(0);expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBe(raw);expect(client.localIdentity()).toBe(A)
 })
 it('malformed or unverified register acknowledgement cannot initiate login',async()=>{
  for(const data of [{ok:false,status:200},{ok:true,status:201},{ok:true},{status:200},null]){
   const {client,calls,st}=setup(c=>c.body?.action==='register'?response(data):undefined)
   await expect(client.register(numeric,password)).rejects.toMatchObject({code:'INVALID_RESPONSE'})
   expect(calls).toHaveLength(1);expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
  }
 })
 it('logout in another adapter invalidates pending register lease, no subsequent resolve or login sent',async()=>{
  const entered=defer(),hold=defer(),st=storage()
  const {client,calls}=setup(c=>{if(c.body?.action==='register'){entered.resolve();return hold.promise}},{storage:st})
  const other=setup(()=>undefined,{storage:st}).client
  const job=client.register(numeric,password),check=expect(job).rejects.toMatchObject({code:'SESSION_CHANGED'})
  await entered.promise;await other.logout();hold.resolve(ack);await check
  expect(calls).toHaveLength(1);expect(client.localIdentity()).toBeNull();expect(st.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
 })
 it('new login wins over pending registration even when register response arrives late',async()=>{
  const entered=defer(),hold=defer()
  const {client,calls}=setup(c=>{if(c.body?.action==='register'){entered.resolve();return hold.promise}})
  const job=client.register(numeric,password),check=expect(job).rejects.toMatchObject({code:'SESSION_CHANGED'})
  await entered.promise;await client.login('b@example.invalid','new');hold.resolve(ack);await check
  expect(client.localIdentity()).toBe(B);expect(calls.filter(c=>c.body?.action==='resolve')).toHaveLength(0)
  expect(calls.filter(c=>c.path.endsWith('/token'))).toHaveLength(1)
 })
 it('register respects disabled feature and never uses generic Auth signup or anonymous actions',async()=>{
  const fetchImpl=vi.fn(),client=createAccountPartnerV2({storage:storage(),fetchImpl,enabled:false})
  await expect(client.register(numeric,password)).rejects.toMatchObject({code:'FEATURE_DISABLED'})
  expect(fetchImpl).not.toHaveBeenCalled()
 })
})
