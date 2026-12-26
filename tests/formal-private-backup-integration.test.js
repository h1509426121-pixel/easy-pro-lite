import {describe,it,expect,vi} from 'vitest'
import {createFormalBuddyController} from '../src/core/formalBuddyController.js'
import {emptyDocument} from '../src/core/schema.js'
import {STORE_KEY} from '../src/core/store.js'
import {GUEST_ORIGIN_KEY} from '../src/core/guestAdoption.js'
const A='11111111-1111-4111-8111-111111111111', B='22222222-2222-4222-8222-222222222222', G='33333333-3333-4333-8333-333333333333'
const doc=(id,name)=>({...emptyDocument(), profiles:[{id,name,gymMode:'generic'}],sets:[{id:'s1',profileId:id,day:'2026-12-26',movementId:'preset:bench-press',weight:11,reps:8}]})
function fixture(){
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
 const raw=JSON.stringify(doc(G,'小王')),origin=JSON.stringify({format:'easy-pro-lite-v3-never-shared',profileId:G});storage.setItem(STORE_KEY,raw);storage.setItem(GUEST_ORIGIN_KEY,origin)
 let uid=A,remote={owner_id:A,revision:'0',document:null}
 const me=()=>({user_id:uid,legacy_profile_id:null,name:'账号',must_change_password:false,activation_expired:false,active:true})
 const api={localIdentity:()=>uid, login:vi.fn(async()=>me()),logout:vi.fn(async()=>{}),getPrivateBackup:vi.fn(async()=>structuredClone(remote)),setLiteName:vi.fn(async name=>({owner_id:uid,display_name:name}))}
 const controller=createFormalBuddyController({enabled:true,api,storage,getLegacyCloud:()=>({roomKey:''})})
 return {map,storage,raw,origin,api,controller,setUid:v=>uid=v,setRemote:v=>remote=v}
}
describe('verified personal backup/account workflow',()=>{
 it('explicit guest copy only after current server empty backup, keeps stable sets and local source',async()=>{
   const x=fixture();await x.controller.login('test','pw')
   expect(x.controller.snapshot().bindingRequired).toBe(true)
   expect(x.api.getPrivateBackup).not.toHaveBeenCalled()
   await x.controller.adoptGuest({expectedGuestRaw:x.raw,expectedOriginRaw:x.origin,consent:true})
   const copy=JSON.parse(x.controller.snapshot().scope.getItem(STORE_KEY))
   expect(copy.profiles).toEqual([{id:A,name:'小王',gymMode:'generic'}])
   expect(copy.sets).toEqual([{...doc(G,'小王').sets[0],profileId:A}])
   expect(x.storage.getItem(STORE_KEY)).toBe(x.raw);expect(x.storage.getItem(GUEST_ORIGIN_KEY)).toBeNull()
   expect(x.api.setLiteName).toHaveBeenCalledWith('小王',A)
   await x.controller.renameAccount('新昵称')
   expect(x.api.setLiteName).toHaveBeenLastCalledWith('新昵称',A)
   expect(x.controller.snapshot().account.displayName).toBe('新昵称')
   await x.controller.logout(); x.setUid(B);x.setRemote({owner_id:B,revision:'0',document:null});await x.controller.login('other','pw')
   await expect(x.controller.adoptGuest({expectedGuestRaw:x.raw,expectedOriginRaw:x.origin,consent:true})).rejects.toThrow()
 })
 it('existing cloud backup prevents copying local guest, explicit restore does not overwrite source',async()=>{
   const x=fixture();x.setRemote({owner_id:A,revision:'1',document:doc(A,'已有档案')})
   await x.controller.login('test','pw')
   await expect(x.controller.adoptGuest({expectedGuestRaw:x.raw,expectedOriginRaw:x.origin,consent:true})).rejects.toThrow()
   const preview=await x.controller.previewCloudBackup()
   await x.controller.restoreCloudBackup(preview,true)
   expect(JSON.parse(x.controller.snapshot().scope.getItem(STORE_KEY))).toEqual(doc(A,'已有档案'))
   expect(x.storage.getItem(STORE_KEY)).toBe(x.raw)
 })
 it('restore rejects if backup revision changed since preview',async()=>{
   const x=fixture();x.setRemote({owner_id:A,revision:'1',document:doc(A,'已有档案')})
   await x.controller.login('test','pw');const preview=await x.controller.previewCloudBackup()
   x.setRemote({owner_id:A,revision:'2',document:doc(A,'另一设备')})
   await expect(x.controller.restoreCloudBackup(preview,true)).rejects.toThrow()
   expect(x.controller.snapshot().bindingRequired).toBe(true)
 })
})
