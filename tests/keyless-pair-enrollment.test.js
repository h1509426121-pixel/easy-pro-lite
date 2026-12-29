import {describe,it,expect,vi} from 'vitest'
import * as enroll from '../src/core/protectedPairEnrollment.js'
import {readProtectedPairConfig,PROTECTED_PAIR_CONFIG_KEY as MARKER} from '../src/core/protectedPairConfig.js'
import {ACCOUNT_PARTNER_SESSION_KEY as SESSION,ACCOUNT_PARTNER_LEASE_KEY as LEASE} from '../src/core/accountPartnerV2.js'
import {STORE_KEY} from '../src/core/store.js'
import {CLOUD_KEY} from '../src/core/cloudSync.js'
import {newDeviceDocument} from '../src/core/schema.js'
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',PAIR='33333333-3333-4333-8333-333333333333'
const endpoint='https://imamiqvdqyhhxbzabnao.supabase.co'
const route='pair-v5:'+PAIR
function fixture(old=null){
 const doc=newDeviceDocument();doc.profiles.push({id:'other-profile',name:'乙'})
 const ids=doc.profiles.map(p=>p.id).sort(),raw=JSON.stringify(doc)
 const data=new Map([[STORE_KEY,raw],...(old?[[CLOUD_KEY,JSON.stringify(old)]]:[])]),writes=[]
 const storage={getItem:k=>data.get(k)??null,setItem(k,v){writes.push(k);data.set(k,v)},removeItem(k){data.delete(k)}}
 const opts={owner:A,ids,other:false,during:null}
 const apiFactory=({storage:t})=>({
   localIdentity:()=>opts.owner,
   login:async()=>{t.setItem(LEASE,'fixture-lease');t.setItem(SESSION,JSON.stringify({tenant:endpoint,user_id:opts.owner,access_token:'access',refresh_token:'refresh',expires_at:Math.floor(Date.now()/1000)+3600,lease:'fixture-lease',must_change_password:false}));return {user_id:opts.owner,active:true,must_change_password:false}},
   keylessPairInfo:async()=>({pair_id:PAIR,profile_ids:opts.ids,consented:false,own_profile_id:ids[0]}),
   keylessPairJoin:async()=>{opts.during?.();return {pair_id:PAIR,profile_ids:opts.ids,consented:true,own_profile_id:ids[0]}},
   pairPull:async(key,rev,user)=>{expect([key,rev,user]).toEqual([route,0,opts.owner]);return []},
   logout:async()=>({remoteRevoked:true})
 })
 return {data,writes,storage,opts,raw,run:()=>enroll.enrollKeylessPair({storage,apiFactory,account:'12345678901',password:'fixture-password',consent:true,enabled:true})}
}
describe('keyless account pair enrollment',()=>{
 it('restores a formerly local-only device with no old key, preserving all training bytes',async()=>{
  const f=fixture()
  expect(enroll.keylessPairEnrollmentAvailable?.(f.storage,true)).toBe(true)
  expect(await f.run()).toEqual({status:'ready',ownerId:A})
  expect(f.writes).toEqual([MARKER,CLOUD_KEY,LEASE,SESSION])
  expect(f.data.get(STORE_KEY)).toBe(f.raw)
  expect(JSON.parse(f.data.get(CLOUD_KEY))).toMatchObject({roomKey:route,offline:false,cursor:0,lastPushAt:''})
  expect(readProtectedPairConfig(f.storage).status).toBe('ready')
 })
 it('connected device switches to a verified opaque route and does not retain old room credential',async()=>{
  const f=fixture({endpoint,roomKey:'old-fixture-key',cursor:123,stamps:{},offline:false})
  expect(await f.run()).toEqual({status:'ready',ownerId:A})
  expect(f.data.get(CLOUD_KEY)).not.toContain('old-fixture-key')
  expect(f.data.get(STORE_KEY)).toBe(f.raw)
 })
 it('wrong pair, same name or changed local document never persists authorization',async()=>{
  const f=fixture();f.opts.ids=['different','other-profile'];await expect(f.run()).rejects.toThrow();expect(f.writes).toEqual([])
  const g=fixture();g.opts.during=()=>g.data.set(STORE_KEY,'changed');await expect(g.run()).rejects.toThrow();expect(g.writes).toEqual([])
 })
 it('partial marker recovery must remain protected and only the same verified owner may retry',async()=>{
  const f=fixture();const write=f.storage.setItem;f.storage.setItem=(k,v)=>{if(k===CLOUD_KEY)throw Error('disk');write(k,v)}
  await expect(f.run()).rejects.toMatchObject({code:'ENROLLMENT_BLOCKED'})
  expect(readProtectedPairConfig(f.storage).status).toBe('blocked')
  f.storage.setItem=write;f.opts.owner=B;await expect(f.run()).rejects.toThrow();expect(f.data.has(SESSION)).toBe(false)
  f.opts.owner=A;expect(await f.run()).toEqual({status:'ready',ownerId:A})
  expect(readProtectedPairConfig(f.storage).status).toBe('ready')
 })
})

describe('automatic recovery of an already authenticated former shared device',()=>{
 function returning({session=true,wrong=false,revoked=false,prepared=false}={}){
  const f=fixture()
  const auth=JSON.stringify({tenant:endpoint,user_id:A,access_token:'access',refresh_token:'refresh',expires_at:Math.floor(Date.now()/1000)+3600,lease:'fixture-lease',must_change_password:false})
  if(session){f.data.set(SESSION,auth);f.data.set(LEASE,'fixture-lease')}
  const api={
   localIdentity:()=>session?A:null,
   restore:vi.fn(async()=>revoked?null:{user_id:A,active:true,must_change_password:false}),
   keylessPairInfo:vi.fn(async()=>({pair_id:PAIR,profile_ids:wrong?['wrong','other-profile']:f.opts.ids,own_profile_id:f.opts.ids[0],consented:prepared})),
   keylessPairJoin:vi.fn(async()=>({pair_id:PAIR,profile_ids:f.opts.ids,own_profile_id:f.opts.ids[0],consented:true})),
   pairPull:vi.fn(async()=>[]),
  }
  return {...f,api,run:()=>enroll.resumeExistingKeylessPair({storage:f.storage,apiFactory:()=>api,enabled:true})}
 }
 it('reuses a verified cached account and exact original roster without showing a login',async()=>{
  const f=returning()
  expect(await f.run()).toBe(true)
  expect(f.api.restore).toHaveBeenCalledOnce()
  expect(f.api.keylessPairJoin).toHaveBeenCalledWith(f.opts.ids,A)
  expect(f.data.get(STORE_KEY)).toBe(f.raw)
  expect(readProtectedPairConfig(f.storage).config.roomKey).toBe(route)
  expect(f.writes).toEqual([MARKER,CLOUD_KEY])
 })
 it('never grants a local-only device with no verified account, revoked session, or wrong roster',async()=>{
  for(const flags of [{session:false},{wrong:true},{revoked:true}]){
   const f=returning(flags)
   expect(await f.run()).toBe(false)
   expect(f.api.keylessPairJoin).not.toHaveBeenCalled()
   expect(f.writes).toEqual([])
   expect(f.data.get(STORE_KEY)).toBe(f.raw)
  }
 })
 it('cannot overwrite edits occurring during server verification',async()=>{
  const f=returning()
  f.api.keylessPairInfo.mockImplementationOnce(async()=>{f.data.set(STORE_KEY,'changed');return {pair_id:PAIR,profile_ids:f.opts.ids,own_profile_id:f.opts.ids[0],consented:false}})
  expect(await f.run()).toBe(false)
  expect(f.api.keylessPairJoin).not.toHaveBeenCalled()
  expect(f.writes).toEqual([])
 })
})
