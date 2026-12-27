import { describe,it,expect } from 'vitest'
import * as api from '../src/core/accountScope.js'
import {newAccountDocumentV4} from '../src/core/accountEntryV4.js'
import {validatePersonalGymMap} from '../src/core/personalGymMap.js'
import {STORE_KEY} from '../src/core/store.js'
const A='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'
function fixture(id=A){
 const m=new Map(),storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}
 const identity=api.verifiedAccountIdentity({user_id:id,must_change_password:false},id)
 const scope=api.createAccountScopedStorage({storage,identity,getIdentity:()=>identity,getLegacyCloud:()=>({roomKey:''})})
 return {scope,storage}
}
const document=(sets=[],owner=A)=>({...newAccountDocumentV4(owner,'testuser'),sets})
const row=(id,weight=20,owner=A)=>({id,profileId:owner,day:'2026-12-27',movementId:'preset:bench-press',movementName:'平板杠铃卧推',equipmentId:'',mode:'total',weight,reps:10,perSide:false,note:'',createdAt:'2026-12-27T08:00:00.000Z',updatedAt:'2026-12-27T08:00:00.000Z'})
function file(data,owner=A){const {scope}=fixture(owner);scope.setItem(STORE_KEY,JSON.stringify(data));return api.exportAccountBackup({scope})}
function target(data=document()){const {scope,storage}=fixture();scope.setItem(STORE_KEY,JSON.stringify(data));return {scope,storage,data}}
describe('verified emergency account file recovery — no destructive restore',()=>{
 it('previews and only appends missing IDs, preserves conflicting and deleted rows, never writes before confirmation',()=>{
  const current=document([row('same'),row('conflict',25)])
  current._tombstones.deleted={kind:'set',deleted:true,updatedAt:'2026-12-27T08:00:00.000Z'}
  const {scope}=target(current),before=scope.getItem(STORE_KEY)
  const text=file(document([row('same'),row('conflict',9),row('deleted'),row('missing',32)]))
  const preview=api.prepareEmergencyAccountRestore({scope,text,current})
  expect(preview.summary).toMatchObject({added:1,same:2,conflicts:1,deleted:1})
  expect(scope.getItem(STORE_KEY)).toBe(before)
  expect(()=>api.confirmEmergencyAccountRestore({scope,preview,consent:false,current})).toThrow()
  const next=api.confirmEmergencyAccountRestore({scope,preview,consent:true,current})
  expect(next.sets).toEqual([...current.sets,row('missing',32)])
  expect(next._tombstones).toEqual(current._tombstones)
  expect(scope.getItem(STORE_KEY)).toBe(before)
  // Re-import after commit: no duplicate and no change to conflicts or tombstones.
  scope.setItem(STORE_KEY,JSON.stringify(next))
  const second=api.prepareEmergencyAccountRestore({scope,text,current:next})
  expect(second.summary.added).toBe(0)
  expect(second.summary.same).toBe(3)
 })
 it('rejects cross-account, malformed, forged and stale preview, without touching current bytes',()=>{
  const {scope,data}=target(), before=scope.getItem(STORE_KEY)
  expect(()=>api.prepareEmergencyAccountRestore({scope,text:file(document([row('x',20,B)],B),B),current:data})).toThrow()
  const text=file(document([row('x')]))
  expect(()=>api.prepareEmergencyAccountRestore({scope,text:'{"bad":1}',current:data})).toThrow()
  const preview=api.prepareEmergencyAccountRestore({scope,text,current:data})
  expect(()=>api.confirmEmergencyAccountRestore({scope,preview:{...preview},consent:true,current:data})).toThrow()
  expect(()=>api.confirmEmergencyAccountRestore({scope,preview,consent:true,current:{...data}})).toThrow()
  const newer={...data,sets:[row('newer')]}
  scope.setItem(STORE_KEY,JSON.stringify(newer))
  expect(()=>api.confirmEmergencyAccountRestore({scope,preview,consent:true,current:data})).toThrow()
  expect(scope.getItem(STORE_KEY)).toBe(JSON.stringify(newer))
  expect(before).not.toBe(scope.getItem(STORE_KEY))
 })
 it('adds a missing plan inactive and never replaces the account profile or active plan',()=>{
  const current=document(), source=document()
  const scheme={...source.plans[0],id:'scheme:extra',name:'旧周计划',active:true,source:'custom'}
  source.plans=[scheme]
  source.profiles[0].name='oldname'
  const {scope}=target(current)
  const p=api.prepareEmergencyAccountRestore({scope,text:file(source),current})
  const next=api.confirmEmergencyAccountRestore({scope,preview:p,consent:true,current})
  expect(next.profiles).toEqual(current.profiles)
  expect(next.plans).toEqual([...current.plans,{...scheme,active:false}])
 })
})

it('restores an empty personal map, never changes a populated map, rejects foreign nested ownership',()=>{
 const current=document(), source=document()
 const map={version:1,stations:[{id:'gym-station:1',movementId:'preset:machine-shoulder-press',label:'黄机',loadContext:'machine:黄机',mode:'total',x:0,y:0}]}
 expect(validatePersonalGymMap(map)).toBe(true)
 source.profiles[0].gymMap=map
 const {scope}=target(current)
 const p=api.prepareEmergencyAccountRestore({scope,text:file(source),current})
 expect(p.summary.map).toBe(1)
 const next=api.confirmEmergencyAccountRestore({scope,preview:p,consent:true,current})
 expect(next.profiles[0].gymMap).toEqual(map)
 const existing=document();existing.profiles[0].gymMap={...map,stations:[{...map.stations[0],x:2}]}
 const second=target(existing)
 const q=api.prepareEmergencyAccountRestore({scope:second.scope,text:file(source),current:existing})
 expect(q.summary.map).toBe(0);expect(q.summary.conflicts).toBeGreaterThan(0)
 expect(api.confirmEmergencyAccountRestore({scope:second.scope,preview:q,consent:true,current:existing}).profiles[0].gymMap).toEqual(existing.profiles[0].gymMap)
 const corrupt=JSON.parse(file(source));corrupt.document.sets=[{...row('owned'),metadata:{ownerId:B}}]
 expect(()=>api.prepareEmergencyAccountRestore({scope,text:JSON.stringify(corrupt),current})).toThrow()
})
