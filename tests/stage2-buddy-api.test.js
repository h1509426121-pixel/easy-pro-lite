import {expect,it} from 'vitest'
import {createAccountPartnerV2} from '../src/core/accountPartnerV2'
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002'
const code='ABCDEF0123456789ABCDEF0123456789',entry='lite-partner:00000000-0000-4000-8000-000000000003'
const payload={day:'2026-12-27',movementId:'preset:bench-press',movementName:'卧推',equipmentId:'',mode:'total',weight:20,reps:8,perSide:false,note:''}
const response=(data,status=200)=>({ok:status===200,status,text:async()=>JSON.stringify(data)})
function fixture(custom=()=>undefined){
 const m=new Map(),calls=[],storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}
 const api=createAccountPartnerV2({storage,enabled:true,fetchImpl:async(url,opts)=>{
  const path=new URL(url).pathname,body=opts.body?JSON.parse(opts.body):null;calls.push({path,body})
  const result=custom(path,body);if(result)return result
  if(path.endsWith('/token'))return response({access_token:'access',refresh_token:'refresh',expires_in:3600,user:{id:A}})
  if(path.endsWith('/user'))return response({id:A})
  if(path.endsWith('/easy_v2_me'))return response({user_id:A,must_change_password:false})
  if(path.endsWith('_capability'))return response({owner_id:A,version:1})
  if(path.endsWith('_code'))return response({owner_id:A,status:'ready',code,expires_at:'2026-12-27T12:00:00Z'})
  if(path.endsWith('_claim'))return response({owner_id:A,status:'accepted'})
  if(path.endsWith('_today'))return response({owner_id:B,actor_id:A,day:payload.day,plan:[{movementId:payload.movementId,name:'卧推',target:'3组',previous:{weight:20,mode:'total',equipmentId:'',perSide:false}}],mine:[]})
  if(path.endsWith('_submit'))return response({owner_id:B,entry_id:entry,duplicate:false})
  if(path.endsWith('_edit'))return response({owner_id:B,entry_id:entry,revision:'2',duplicate:false})
  throw Error('unknown endpoint')
 }})
 return {api,calls}
}
it('requires exact capability negotiation, does not use legacy invite fallback',async()=>{
 const {api,calls}=fixture();await api.login('a@example.invalid','x')
 await expect(api.createStage2BuddyCode(A)).rejects.toMatchObject({code:'RPC_UNAVAILABLE'})
 expect(await api.stage2BuddyCapability(A)).toBe(true)
 expect((await api.createStage2BuddyCode(A)).code).toBe(code)
 expect(await api.claimStage2BuddyCode(code.toLowerCase(),A)).toMatchObject({status:'accepted'})
 expect(calls.some(c=>c.path.endsWith('/easy_v2_partner_invite'))).toBe(false)
})
it('missing capability stays fail-closed and cannot invoke code or record endpoints',async()=>{
 const {api,calls}=fixture(path=>path.endsWith('_capability')?response({code:'PGRST202'},404):null);await api.login('a@example.invalid','x')
 await expect(api.stage2BuddyCapability(A)).rejects.toMatchObject({code:'RPC_UNAVAILABLE'})
 await expect(api.submitStage2Buddy(B,'client-id',payload,A)).rejects.toMatchObject({code:'RPC_UNAVAILABLE'})
 expect(calls.some(c=>c.path.endsWith('_submit'))).toBe(false)
})
it('strictly checks owner and narrow read response; edit only weight and reps',async()=>{
 const {api,calls}=fixture();await api.login('a@example.invalid','x');await api.stage2BuddyCapability(A)
 const day=await api.stage2BuddyToday(B,A);expect(day.plan[0].previous).toBeNull();expect(day.trainingVersion).toBe(1)
 expect((await api.submitStage2Buddy(B,'client-id',payload,A)).entry_id).toBe(entry)
 expect((await api.editStage2Buddy(B,entry,'1','edit-id',22,8,A)).revision).toBe('2')
 expect(calls.find(c=>c.path.endsWith('_edit')).body).toEqual({p_owner:B,p_item:entry,p_expected:'1',p_client_id:'edit-id',p_weight:22,p_reps:8})
})
it('foreign response, extra exposed data, and malformed invite rejected',async()=>{
 const {api}=fixture(path=>path.endsWith('_today')?response({owner_id:B,actor_id:A,day:payload.day,plan:[],mine:[],bodyStats:[1]}):null)
 await api.login('a@example.invalid','x');await api.stage2BuddyCapability(A)
 await expect(api.stage2BuddyToday(B,A)).rejects.toMatchObject({code:'INVALID_RESPONSE'})
 await expect(api.claimStage2BuddyCode('bad',A)).rejects.toMatchObject({code:'INVALID_INPUT'})
})

it('negotiated v2 uses only matching scoped endpoint and strips neither intent nor context',async()=>{
 const slot=JSON.stringify(['scheme:'+B,7,payload.movementId])
 const v2={...payload,planIntentVersion:1,planSlotId:slot,loadContext:'standard-free-weight'}
 const {api,calls}=fixture(path=>{
  if(path.endsWith('_training_capability'))return response({owner_id:A,version:2})
  if(path.endsWith('_today_v2'))return response({owner_id:B,actor_id:A,day:payload.day,plan:[{movementId:payload.movementId,name:'卧推',target:'3组',planSlotId:slot,previous:{weight:20,reps:8,mode:'total',equipmentId:'',perSide:false,loadContext:'standard-free-weight'}}],mine:[]})
  if(path.endsWith('_submit_v2'))return response({owner_id:B,entry_id:entry,duplicate:false})
  if(path.endsWith('_edit_v2'))return response({owner_id:B,entry_id:entry,revision:'2',duplicate:false})
 })
 await api.login('a@example.invalid','x');await api.stage2BuddyCapability(A)
 expect(api.stage2BuddyTrainingVersion(A)).toBe(2)
 const p=await api.stage2BuddyToday(B,A);expect(p.plan[0]).toMatchObject({planSlotId:slot,previous:{weight:20,reps:8,loadContext:'standard-free-weight'}})
 await api.submitStage2Buddy(B,'new-id',v2,A)
 expect(calls.find(c=>c.path.endsWith('_submit_v2')).body.p_set).toEqual(v2)
 await api.editStage2Buddy(B,entry,'1','edit-id',25,6,A)
 expect(calls.some(c=>c.path.endsWith('_edit_v2'))).toBe(true)
 const legacy=fixture();await legacy.api.login('a@example.invalid','x');await legacy.api.stage2BuddyCapability(A)
 await expect(legacy.api.submitStage2Buddy(B,'new-id',v2,A)).rejects.toMatchObject({code:'RPC_UNAVAILABLE'})
 expect(legacy.calls.every(c=>!c.path.includes('_submit'))).toBe(true)
})
