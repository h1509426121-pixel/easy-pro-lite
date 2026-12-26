import { describe,it,expect,vi } from 'vitest'
import { createPrivateBackup, sameSnapshot } from '../src/core/privateBackupV3.js'
import { STORE_KEY } from '../src/core/store.js'
import { emptyDocument } from '../src/core/schema.js'
const A='00000000-0000-4000-8000-000000000001', B='00000000-0000-4000-8000-000000000002'
function doc(name='甲'){return {...emptyDocument(),profiles:[{id:A,name}]}}
function fixture(initial=doc()){
 const data=new Map(initial===null?[]:[[STORE_KEY,JSON.stringify(initial)]])
 const scope={ownerId:A,profileId:A,active:true,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}
 let remote={owner_id:A,revision:'0',document:null}, operations=new Map()
 const api={localIdentity:()=>A,getPrivateBackup:vi.fn(async()=>structuredClone(remote)),putPrivateBackup:vi.fn(async(revision,op,value)=>{
   if(operations.has(op))return {...operations.get(op),status:'already'}
   if(revision!==remote.revision)return{owner_id:A,revision:remote.revision,status:'conflict',operation_id:op}
   remote={owner_id:A,revision:String(Number(revision)+1),document:structuredClone(value)}
   const r={owner_id:A,revision:remote.revision,status:'applied',operation_id:op};operations.set(op,r);return r
 })}
 return {scope,api,data,remote:()=>remote,setRemote:v=>{remote=v},controller:createPrivateBackup({scope,api})}
}
describe('private backup snapshot CAS',()=>{
 it('enables and saves only after explicit request; no network when constructed',async()=>{
   const x=fixture();expect(x.api.getPrivateBackup).not.toHaveBeenCalled()
   expect(await x.controller.backup()).toMatchObject({status:'saved',revision:'1'})
   expect(x.remote().document).toEqual(doc());expect(x.api.putPrivateBackup).toHaveBeenCalledTimes(1)
   expect(await x.controller.backup()).toMatchObject({status:'unchanged'});expect(x.api.putPrivateBackup).toHaveBeenCalledTimes(1)
 })
 it('same account existing different remote without local baseline is a conflict',async()=>{
   const x=fixture();x.setRemote({owner_id:A,revision:'3',document:doc('另一个设备')})
   expect(await x.controller.backup()).toMatchObject({status:'conflict'});expect(x.api.putPrivateBackup).not.toHaveBeenCalled()
   expect(JSON.parse(x.data.get(STORE_KEY))).toEqual(doc())
 })
 it('later local changes upload, another device edit will not be overwritten',async()=>{
   const x=fixture();await x.controller.backup()
   x.scope.setItem(STORE_KEY,JSON.stringify(doc('乙')))
   expect(await x.controller.backup()).toMatchObject({status:'saved',revision:'2'})
   x.scope.setItem(STORE_KEY,JSON.stringify(doc('丙')))
   x.setRemote({owner_id:A,revision:'3',document:doc('其他设备')})
   expect(await x.controller.backup()).toMatchObject({status:'conflict'})
   expect(x.remote().document.profiles[0].name).toBe('其他设备')
 })
 it('lost acknowledgement retries exact operation and contents, not changed local record',async()=>{
   const x=fixture(), original=x.api.putPrivateBackup.getMockImplementation()
   x.api.putPrivateBackup.mockImplementationOnce(async(...a)=>{await original(...a);throw Error('lost ack')})
   await expect(x.controller.backup()).rejects.toThrow('lost ack')
   x.scope.setItem(STORE_KEY,JSON.stringify(doc('后来修改')))
   expect(await x.controller.backup()).toMatchObject({matchesCurrent:false})
   const first=x.api.putPrivateBackup.mock.calls[0],second=x.api.putPrivateBackup.mock.calls[1]
   expect(second).toEqual(first);expect(x.remote().document).toEqual(doc())
   await x.controller.backup();expect(x.remote().document).toEqual(doc('后来修改'))
 })
 it('foreign data or response rejected; no remote upload',async()=>{
   const x=fixture();x.setRemote({owner_id:B,revision:'1',document:doc()})
   await expect(x.controller.backup()).rejects.toThrow();expect(x.api.putPrivateBackup).not.toHaveBeenCalled()
   const y=fixture({...doc(),sets:[{id:'s',profileId:B}]})
   await expect(y.controller.backup()).rejects.toThrow();expect(y.api.putPrivateBackup).not.toHaveBeenCalled()
 })
 it('disk failure before sending leaves document intact',async()=>{
   const x=fixture();x.scope.setItem=()=>{throw Error('full')}
   await expect(x.controller.backup()).rejects.toThrow('full');expect(x.api.putPrivateBackup).not.toHaveBeenCalled()
   expect(JSON.parse(x.data.get(STORE_KEY))).toEqual(doc())
 })
 it('remote changes while request pending cannot update stale account journal',async()=>{
   const x=fixture();x.api.putPrivateBackup.mockImplementationOnce(async(revision,operation_id)=>{x.scope.active=false;return{owner_id:A,revision:'1',operation_id,status:'applied'}})
   await expect(x.controller.backup()).rejects.toThrow();expect(JSON.parse(x.data.get(STORE_KEY))).toEqual(doc())
 })
 it('pausing during GET never starts a new remote write',async()=>{
   const x=fixture();let enabled=true,resolve;const entered=new Promise(r=>{resolve=r})
   let release;const pending=new Promise(r=>{release=r})
   x.api.getPrivateBackup.mockImplementationOnce(async()=>{resolve();return pending})
   const backup=createPrivateBackup({scope:x.scope,api:x.api,isEnabled:()=>enabled})
   const request=backup.backup();await entered;enabled=false;release({owner_id:A,revision:'0',document:null})
   await expect(request).rejects.toThrow('暂停');expect(x.api.putPrivateBackup).not.toHaveBeenCalled()
 })
 it('uses UTF-8 bytes for the transport cap, not the number of characters',async()=>{
   const oversized={...doc(),sets:[{id:'s',profileId:A,note:'练'.repeat(540000)}]}
   const raw=JSON.stringify(oversized)
   expect(raw.length).toBeLessThan(1536*1024)
   expect(new TextEncoder().encode(raw).length).toBeGreaterThan(1536*1024)
   const x=fixture(oversized)
   await expect(x.controller.backup()).rejects.toThrow('训练备份过大')
   expect(x.api.getPrivateBackup).not.toHaveBeenCalled()
   expect(x.api.putPrivateBackup).not.toHaveBeenCalled()
   expect(x.scope.getItem(STORE_KEY)).toBe(raw)
 })
 it('retries a valid pending snapshot even after newer local records exceed the send limit',async()=>{
   const x=fixture(), original=x.api.putPrivateBackup.getMockImplementation()
   x.api.putPrivateBackup.mockImplementationOnce(async(...a)=>{await original(...a);throw Error('lost ack')})
   await expect(x.controller.backup()).rejects.toThrow('lost ack')
   const oversized={...doc(),sets:[{id:'s',profileId:A,note:'练'.repeat(540000)}]}
   const raw=JSON.stringify(oversized)
   x.scope.setItem(STORE_KEY,raw)
   expect(await x.controller.backup()).toMatchObject({status:'saved',revision:'1',matchesCurrent:false})
   expect(x.api.putPrivateBackup.mock.calls[1]).toEqual(x.api.putPrivateBackup.mock.calls[0])
   expect(x.remote().document).toEqual(doc())
   expect(x.scope.getItem(STORE_KEY)).toBe(raw)
   await expect(x.controller.backup()).rejects.toThrow('训练备份过大')
   expect(x.api.putPrivateBackup).toHaveBeenCalledTimes(2)
 })
 it('reports a confirmed earlier snapshot as saved, not a failed transfer, when local data grows during upload',async()=>{
   const x=fixture(), original=x.api.putPrivateBackup.getMockImplementation()
   const oversized={...doc(),sets:[{id:'s',profileId:A,note:'练'.repeat(540000)}]}
   const raw=JSON.stringify(oversized)
   x.api.putPrivateBackup.mockImplementationOnce(async(...a)=>{
     const result=await original(...a)
     x.scope.setItem(STORE_KEY,raw)
     return result
   })
   expect(await x.controller.backup()).toMatchObject({status:'saved',revision:'1',matchesCurrent:false})
   expect(x.remote().document).toEqual(doc())
   expect(x.scope.getItem(STORE_KEY)).toBe(raw)
   await expect(x.controller.backup()).rejects.toThrow('训练备份过大')
   expect(x.api.putPrivateBackup).toHaveBeenCalledTimes(1)
 })
 it('key ordering is not a data conflict',()=>{expect(sameSnapshot({b:1,a:[2,3]},{a:[2,3],b:1})).toBe(true);expect(sameSnapshot({a:[2,3]},{a:[3,2]})).toBe(false)})
})
