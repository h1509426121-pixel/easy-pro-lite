import { describe, it, expect } from 'vitest'
import { emptyDocument, exportBackup, importBackup } from '../src/core/schema.js'
import { planSlotId } from '../src/core/plans.js'
import { dayDecisionProjection, updateGenericDayDecision } from '../src/core/dayPlanState.js'
import { validatePrivateSnapshot } from '../src/core/privateBackupV3.js'
import { prepareLocalCommit } from '../src/core/cloudSync.js'
import { verifiedAccountIdentity, createAccountScopedStorage } from '../src/core/accountScope.js'
import { GUEST_ORIGIN_KEY, adoptNeverSharedGuestDocument } from '../src/core/guestAdoption.js'
import { STORE_KEY } from '../src/core/store.js'

const day='2026-12-14', nextDay='2026-12-15'
const bench={id:'preset:bench-press',name:'卧推',targetSets:3}, row={id:'preset:seated-cable-row',name:'划船',targetSets:3}
const replacement='preset:machine-chest-press'
const p='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', q='other'
function fixture(generic=true) {
 const doc=emptyDocument()
 doc.profiles=[{id:p,name:'访客',...(generic?{gymMode:'generic'}:{})}]
 const scheme=(id,profileId,active)=>({id,profileId,entryType:'planScheme',active,days:{1:{isFreeDay:false,moves:[bench,row]},2:{isFreeDay:false,moves:[bench,row]}}})
 doc.plans=[scheme('scheme-a',p,true),scheme('scheme-b',p,false)]
 return doc
}
function change(doc,device,command,at=day,owner=p) {return updateGenericDayDecision(doc,device,owner,at,command)}
function view(doc,device={},at=day,owner=p) {return dayDecisionProjection(doc,device,owner,at)}
function slot(doc,weekday=1,move=bench){return planSlotId(doc.plans[0],weekday,move)}
const switchScheme=doc=>({...doc,plans:doc.plans.map(s=>({...s,active:s.id==='scheme-b'}))})

describe('day decisions are durable, owner + date + scheme + weekday + movement scoped',()=>{
 it('changes no records, underlying plan template or other profiles; survives file round-trip and personal backup',()=>{
  let doc=fixture(); const before=structuredClone(doc)
  doc=change(doc,{}, {type:'override',value:2})
  doc=change(doc,{}, {type:'skip',moveId:bench.id,value:true})
  doc=change(doc,{}, {type:'alternative',moveId:row.id,value:replacement})
  const local=prepareLocalCommit(before,doc)
  expect(local.plans).toEqual(before.plans)
  expect(local.sets).toEqual(before.sets)
  expect(local._syncPending['profile:'+p]).toBe(true)
  expect(validatePrivateSnapshot(local,p)).toBe(local)
  const restored=importBackup(exportBackup(local))
  const projected=view(restored)
  expect(projected.plan.weekday).toBe(2)
  expect(projected.skippedForDay[bench.id]).toBe(true)
  expect(projected.alternativeFor(planSlotId(restored.plans[0],2,row))).toBe(replacement)
  expect(view(restored,{},nextDay).overrideWeekday).toBeUndefined()
  expect(view(restored,{},nextDay).skippedForDay).toEqual({})
 })
 it('switching scheme or weekday never copies a skipped movement or alternative despite identical actions',()=>{
  let doc=fixture()
  doc=change(doc,{}, {type:'skip',moveId:bench.id,value:true})
  doc=change(doc,{}, {type:'alternative',moveId:bench.id,value:replacement})
  let projected=view(switchScheme(doc))
  expect(projected.skippedForDay).toEqual({})
  expect(projected.alternativeFor(planSlotId(doc.plans[1],1,bench))).toBe('')
  doc=change(doc,{}, {type:'override',value:2})
  projected=view(doc)
  expect(projected.skippedForDay).toEqual({})
  expect(projected.alternativeFor(slot(doc,2))).toBe('')
  doc=change(doc,{}, {type:'override',value:null})
  expect(view(doc).skippedForDay[bench.id]).toBe(true)
  expect(view(doc).alternativeFor(slot(doc))).toBe(replacement)
 })
 it('first generic action preserves usable legacy current day choices; clearing stays cleared despite old device metadata',()=>{
  let doc=fixture()
  const device={dayOverrides:{[p]:{[day]:2}},skipped:{[p]:{[day]:{[bench.id]:true}}},planAlternatives:{[p]:{[day]:{[slot(doc,2,row)]:replacement}}}}
  expect(view(doc,device).skippedForDay[bench.id]).toBe(true)
  doc=change(doc,device,{type:'skip',moveId:bench.id,value:false})
  expect(view(doc,device).skippedForDay).toEqual({})
  expect(view(doc,device).alternativeFor(slot(doc,2,row))).toBe(replacement)
  doc=change(doc,device,{type:'alternative',moveId:row.id,value:''})
  expect(view(doc,device).alternativeFor(slot(doc,2,row))).toBe('')
  doc=change(doc,device,{type:'override',value:null})
  expect(view(doc,device).overrideWeekday).toBeUndefined()
  expect(view(doc,device, nextDay).skippedForDay).toEqual({})
 })
 it('old mapped profiles retain their per-device behavior unchanged and may never be rewritten by generic decision helper',()=>{
  const doc=fixture(false), original=JSON.stringify(doc)
  const device={dayOverrides:{[p]:{[day]:2}},skipped:{[p]:{[day]:{[bench.id]:true}}}}
  expect(view(doc,device).plan.weekday).toBe(2)
  expect(view(doc,device).skippedForDay[bench.id]).toBe(true)
  expect(change(doc,device,{type:'skip',moveId:bench.id,value:false})).toBeNull()
  expect(JSON.stringify(doc)).toBe(original)
 })
 it('cannot write nonexistent/other owner, unknown action, invalid day or weekday',()=>{
  const doc=fixture()
  for(const command of [{type:'skip',moveId:'unknown',value:true},{type:'override',value:8},{type:'alternative',moveId:row.id,value:null},{type:'bad'}])expect(change(doc,{},command)).toBeNull()
  expect(change(doc,{}, {type:'override',value:2},'2026-02-30')).toBeNull()
  expect(change(doc,{}, {type:'override',value:2},day,q)).toBeNull()
 })
})

it('guest adoption rekeys owner-derived scheme and nested planSlotId but preserves original bytes',()=>{
 let doc=fixture()
 doc.plans[0]={...doc.plans[0],id:'scheme:default:'+p}
 doc=change(doc,{}, {type:'skip',moveId:bench.id,value:true})
 doc=change(doc,{}, {type:'alternative',moveId:row.id,value:replacement})
 const raw=JSON.stringify(doc), origin=JSON.stringify({format:'easy-pro-lite-v3-never-shared',profileId:p})
 const m=new Map([[STORE_KEY,raw],[GUEST_ORIGIN_KEY,origin]])
 const storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}
 const owner='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'
 const identity=verifiedAccountIdentity({user_id:owner,must_change_password:false},owner)
 const scope=createAccountScopedStorage({identity,storage,getIdentity:()=>identity,getLegacyCloud:()=>({roomKey:''})})
 const adopted=adoptNeverSharedGuestDocument({scope,storage,expectedGuestRaw:raw,expectedOriginRaw:origin,consent:true,freshAccount:true}).document
 expect(adopted.profiles[0].dayPlanState.choices[0].schemeId).toBe('scheme:default:'+owner)
 const projected=view(adopted,{},day,owner)
 expect(projected.skippedForDay[bench.id]).toBe(true)
 expect(projected.alternativeFor(planSlotId(adopted.plans[0],1,row))).toBe(replacement)
 expect(validatePrivateSnapshot(adopted,owner)).toBe(adopted)
 expect(storage.getItem(STORE_KEY)).toBe(raw)
})
it('does not interpret or overwrite unknown optional state',()=>{
 const doc=fixture()
 doc.profiles[0].dayPlanState={unsupportedVersion:2,data:[1,2]}
 const bytes=JSON.stringify(doc)
 expect(view(doc).skippedForDay).toEqual({})
 expect(change(doc,{}, {type:'override',value:2})).toBeNull()
 expect(JSON.stringify(doc)).toBe(bytes)
 expect(importBackup(exportBackup(doc)).profiles[0]).toEqual(doc.profiles[0])
})
