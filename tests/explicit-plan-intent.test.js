import { describe, expect, it, vi } from 'vitest'
import * as plans from '../src/core/plans.js'
import { emptyDocument, exportBackup, importBackup, makeSet } from '../src/core/schema.js'
import { createAccountScopedStorage, verifiedAccountIdentity } from '../src/core/accountScope.js'
import { syncFormalPartnerInbox, readFormalPartnerInbox } from '../src/core/formalPartnerTransport.js'
import { STORE_KEY } from '../src/core/store.js'

const day = '2026-12-14'
const bench = {id:'preset:bench-press',name:'卧推',targetSets:3}
const row = {id:'preset:seated-cable-row',name:'划船',targetSets:3}
const fixture = (generic=true) => ({
  ...emptyDocument(), profiles:[{id:'p',name:'访客',...(generic ? {gymMode:'generic'}:{})}],
  plans:[{id:'s',profileId:'p',entryType:'planScheme',active:true,days:{1:{isFreeDay:false,moves:[bench,row]}}}],
})
const fields = (extra={}) => ({profileId:'p',day,movementId:bench.id,movementName:bench.name,mode:'total',weight:20,reps:8,...extra})

describe('explicit generic plan intent; absent legacy marker remains historical',()=>{
  it('preserves an explicit null through makeSet and backup, never counts that new free identical movement towards plan',()=>{
    const doc=fixture(), slot=plans.planSlotId(doc.plans[0],1,bench)
    const free=makeSet(fields({planSlotId:null}))
    const planned=makeSet(fields({planSlotId:slot}))
    const old=makeSet(fields())
    expect(free).toHaveProperty('planSlotId',null)
    expect(old).not.toHaveProperty('planSlotId')
    const recovered=importBackup(exportBackup({...doc,sets:[free,planned,old]}))
    expect(recovered.sets[0]).toHaveProperty('planSlotId',null)
    const result=plans.dayPlan(recovered,'p',day).moves[0]
    expect(result.rows.map(s=>s.id)).toEqual([planned.id,old.id])
    expect(result.done).toBe(2)
  })
  it('preserves mapped legacy fallback for explicit null on an old migrated receipt',()=>{
    const doc=fixture(false)
    doc.sets=[{id:'old',...fields({planSlotId:null})}]
    expect(plans.dayPlan(doc,'p',day).moves[0].done).toBe(1)
  })
  it('records explicit intent only for captured owner and exact day; date editing clears old slot and never backfills',()=>{
    const doc=fixture(), profile=doc.profiles[0], slot=plans.planSlotId(doc.plans[0],1,bench)
    const ctx={profileId:'p',day,planSlotId:slot}
    const apply=(overrides)=>plans.planSetIntentFields({document:doc,profile,ctx,day,...overrides})
    expect(apply()).toEqual({planIntentVersion:1,planSlotId:slot})
    expect(apply({ctx:{profileId:'p',day}})).toEqual({planIntentVersion:1,planSlotId:null})
    expect(apply({day:'2026-12-15'})).toEqual({planIntentVersion:1,planSlotId:null})
    expect(apply({ctx:{...ctx,profileId:'other'}})).toEqual({planIntentVersion:1,planSlotId:null})
    expect(apply({ctx:{...ctx,planSlotId:JSON.stringify(['other',1,bench.id])}})).toEqual({planIntentVersion:1,planSlotId:null})
    expect(apply({editing:{day,planSlotId:slot}})).toEqual({})
    expect(apply({editing:{day,planSlotId:slot},day:'2026-12-15'})).toEqual({planIntentVersion:1,planSlotId:null})
    expect(apply({editing:{day},day:'2026-12-15'})).toEqual({planIntentVersion:1,planSlotId:null})
    expect(apply({profile:{id:'p'},ctx:{profileId:'p',day}})).toEqual({planIntentVersion:1,planSlotId:null})
    expect(apply({profile:{id:'p'}})).toEqual({planIntentVersion:1,planSlotId:slot})
  })
})

const A='00000000-0000-4000-8000-000000000001', B='00000000-0000-4000-8000-000000000002'
const stamp='2026-12-14T10:00:00.000Z'
const id='lite-partner:00000000-0000-4000-8000-000000000010'
const receipt={cursor:'1',entry_id:id,created_by:B,received_at:stamp,payload:{
  ...Object.fromEntries(Object.entries(fields()).filter(([k])=>k!=='profileId')),
  equipmentId:'',perSide:false,note:'',id,createdAt:stamp,updatedAt:stamp,
}}
function inboxFixture(generic=true, initial) {
  const values=new Map(), storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)}
  const identity=verifiedAccountIdentity({user_id:A,legacy_profile_id:'p',must_change_password:false},A)
  // identity.binding picks verified p, not helper ID
  const scope=createAccountScopedStorage({identity,storage,getIdentity:()=>identity,getLegacyCloud:()=>({roomKey:''})})
  let doc=fixture(generic)
  doc.profiles[0].id=scope.profileId;doc.plans[0].profileId=scope.profileId
  if(initial)doc.sets=[{...initial,profileId:scope.profileId}]
  scope.setItem(STORE_KEY,JSON.stringify(doc))
  const api={localIdentity:()=>A,pullLiteRecords:vi.fn(async(after)=>({owner_id:A,records:after==='0'?[receipt]:[],server_cursor:after==='0'?'1':after}))}
  const getDocument=()=>doc
  const commit=(next,{expectedDocument,fromSync})=>{
    if(expectedDocument!==doc||fromSync!==true)return false
    scope.setItem(STORE_KEY,JSON.stringify(next));doc=next;return true
  }
  return {scope,getDocument,inbox:()=>syncFormalPartnerInbox({scope,api,getDocument,commit,limit:20})}
}
it('new generic formal buddy receipt stays unassigned; exact replay does not duplicate or alter legacy recipient',async()=>{
  for(const generic of [true,false]){
    const f=inboxFixture(generic)
    expect(await f.inbox()).toMatchObject({added:1,cursor:'1'})
    const doc=f.getDocument(), set=doc.sets[0]
    if(generic) expect(set).toHaveProperty('planSlotId',null)
    else expect(set).not.toHaveProperty('planSlotId')
    expect(plans.dayPlan(doc,f.scope.profileId,day).moves[0].done).toBe(generic?0:1)
    expect((await f.inbox()).added).toBe(0)
    expect(f.getDocument().sets).toHaveLength(1)
    expect(readFormalPartnerInbox(f.scope).entries[0].original).toEqual(receipt)
  }
})
it('pre-upgrade unmarked formal receipt is retained exactly, not reclassified by replay',async()=>{
  const f=inboxFixture(true,receipt.payload)
  const before=f.getDocument().sets[0]
  expect(await f.inbox()).toMatchObject({added:0,retained:1,cursor:'1'})
  expect(f.getDocument().sets[0]).toEqual(before)
  expect(f.getDocument().sets[0]).not.toHaveProperty('planSlotId')
})

it('explicit planned locate only carries slot from matching map card and owner/day, never from a stale or different selection',async()=>{
  const {startSetFromMap,beginMapPick,pickedSetContext}=await import('../src/App.jsx')
  const slot=plans.planSlotId(fixture().plans[0],1,bench)
  const focus={nonce:10,profileId:'p',day,equipmentId:'eq-29',moveId:bench.id,planSlotId:slot}
  const context={focus,originNonce:10,profileId:'p',selectedDay:day}
  expect(startSetFromMap(day,'eq-29',bench.id,context)).toHaveProperty('planSlotId',slot)
  expect(startSetFromMap(day,'eq-29',bench.id,{...context,originNonce:11})).not.toHaveProperty('planSlotId')
  expect(startSetFromMap(day,'eq-29',bench.id,{...context,profileId:'other'})).toHaveProperty('planSlotId',null)
  expect(startSetFromMap(day,'eq-29',bench.id,{...context,selectedDay:'2026-12-15'})).toHaveProperty('planSlotId',null)
  expect(startSetFromMap(day,'eq-15',bench.id,context)).toHaveProperty('planSlotId',null)
  expect(startSetFromMap(day,'eq-29',row.id,context)).toHaveProperty('planSlotId',null)
  const pick=beginMapPick({pending:{movementId:bench.id,day,planSlotId:slot},day})
  expect(pickedSetContext(pick,'eq-29')).toHaveProperty('planSlotId',slot)
})

it('a free map focus never permits plan equipment substitution; a valid planned focus does, while old mapped flow stays unchanged',async()=>{
  const {mapPlanReplacementAllowed}=await import('../src/core/dayPlanState.js')
  const doc=fixture(), profile=doc.profiles[0],slot=plans.planSlotId(doc.plans[0],1,bench)
  const focus={profileId:'p', day,moveId:bench.id,equipmentId:'eq-29'}
  expect(mapPlanReplacementAllowed(doc,{},profile,focus,day)).toBe(false)
  expect(mapPlanReplacementAllowed(doc,{},profile,{...focus,planSlotId:slot},day)).toBe(true)
  expect(mapPlanReplacementAllowed(doc,{},profile,{...focus,planSlotId:slot},'2026-12-15')).toBe(false)
  expect(mapPlanReplacementAllowed(doc,{},profile,{...focus,planSlotId:slot,profileId:'other'},day)).toBe(false)
  expect(mapPlanReplacementAllowed(doc,{},profile,{...focus,planSlotId:slot,moveId:row.id},day)).toBe(false)
  expect(mapPlanReplacementAllowed(doc,{},fixture(false).profiles[0],focus,day)).toBe(true)
})
