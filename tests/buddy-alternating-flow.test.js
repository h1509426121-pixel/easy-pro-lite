import { describe, expect, it, vi } from 'vitest'
import { singleRecordBuddy, partnerInitialDraft, partnerMovementContext, createPartnerRecordSession, partnerRecordSession, partnerAlternationContext } from '../src/components/PartnerRecordSheet.jsx'
const TODAY='2026-12-25'
const actor='11000000-0000-4000-8000-000000000002'
const owner='11000000-0000-4000-8000-000000000001'
const other='11000000-0000-4000-8000-000000000003'
const buddy={id:owner,name:'乙',allow:true,allowForMe:true}
const hint={day:TODAY,movementId:'preset:bench-press',movementName:'平板杠铃卧推',equipmentId:'eq-29',weight:200,reps:4,mode:'plates',perSide:true,note:'private own note'}
const acked={day:TODAY,movementId:'preset:bench-press',movementName:'平板杠铃卧推',equipmentId:'eq-29',mode:'total',weight:30,reps:12,perSide:false,note:'prior buddy note'}
const service={enabled:true,account:{userId:actor},recordClient:{},partners:[buddy]}
describe('alternating training group shortcuts',()=>{
 it('only one exact verified eligible peer gets a shortcut; never names, self, blocked or multiple',()=>{
  expect(singleRecordBuddy(service)).toEqual(buddy)
  for (const change of [{blocked:true},{bindingRequired:true},{account:null},{recordClient:null},{enabled:false},{partners:[{...buddy,id:actor}]},{partners:[buddy,{...buddy,id:other}]},{partners:[{...buddy,allow:false}]}]) expect(singleRecordBuddy({...service,...change})).toBeNull()
 })
 it('cross-gym hint contains only generic movement; station stays in own return context',()=>{
  expect(partnerMovementContext(hint,TODAY)).toEqual({day:TODAY,movementId:'preset:bench-press',movementName:'平板杠铃卧推',equipmentId:''})
  const context=partnerAlternationContext(hint,TODAY)
  expect(context).toEqual({target:{day:TODAY,movementId:hint.movementId,movementName:hint.movementName,equipmentId:''},own:{day:TODAY,movementId:hint.movementId,equipmentId:'eq-29'}})
  const initial=partnerInitialDraft({},context.target,TODAY)
  expect(initial).toMatchObject({movementId:hint.movementId,equipmentId:'',mode:'total',weight:'',reps:'',note:''})
  expect(partnerMovementContext({...hint,day:'2026-12-24'},TODAY)).toBeNull()
 })
 it('only acknowledged matching generic target context may reuse values; old map station requires fresh values',()=>{
  const generic={...acked,equipmentId:'',mode:'plates'}
  const same=partnerInitialDraft({lastConfirmed:generic},hint,TODAY)
  expect(same).toMatchObject({mode:'plates',weight:30,reps:12,note:''})
  for(const input of [hint,{...hint,equipmentId:''},null])expect(partnerInitialDraft({lastConfirmed:acked},input,TODAY)).toMatchObject({equipmentId:'',mode:'total',weight:'',reps:'',note:''})
  expect(partnerInitialDraft({lastConfirmed:acked},hint,'2026-12-26')).toMatchObject({movementId:'',weight:'',reps:''})
  expect(partnerInitialDraft({lastConfirmed:generic},null,TODAY)).toMatchObject({movementId:hint.movementId,weight:30,reps:12,note:''})
 })
 it('uses a stable preset alias without changing the exact original movement ID on local return',()=>{
  const old={...hint,movementId:'equipment:eq-29'}
  const context=partnerAlternationContext(old,TODAY)
  expect(context.target).toMatchObject({movementId:'preset:bench-press',equipmentId:''})
  expect(context.own).toMatchObject({movementId:'equipment:eq-29',equipmentId:'eq-29'})
 })
 it('fixed-only action has no safe generic match: choose target action without guessing, while preserving own return',()=>{
  const source={...hint,movementId:'equipment:eq-16',movementName:'器械臀桥',equipmentId:'eq-16'}
  const context=partnerAlternationContext(source,TODAY)
  expect(context.own).toMatchObject({movementId:source.movementId,equipmentId:'eq-16'})
  expect(partnerInitialDraft({lastConfirmed:{...acked,equipmentId:''}},context.target,TODAY)).toMatchObject({movementId:'',equipmentId:'',weight:'',reps:''})
  expect(partnerMovementContext(source,TODAY)).toBeNull()
 })
 it('keeps plan slot and local load context only for own next group',()=>{
  const planSlotId=JSON.stringify(['weekly-plan',2,hint.movementId])
  const loadContext='machine:三号推胸机'
  const context=partnerAlternationContext({...hint,equipmentId:'',planSlotId,loadContext},TODAY)
  expect(context.own).toMatchObject({planSlotId,loadContext})
  expect(context.target).not.toHaveProperty('planSlotId')
  expect(context.target).not.toHaveProperty('loadContext')
  const initial=partnerInitialDraft({},context.target,TODAY)
  expect(initial).not.toHaveProperty('planSlotId');expect(initial).not.toHaveProperty('loadContext')
  const invalid=partnerAlternationContext({...hint,planSlotId:'x'.repeat(1025),loadContext:'machine:'},TODAY)
  expect(invalid.own).not.toHaveProperty('planSlotId');expect(invalid.own).not.toHaveProperty('loadContext')
 })
 it('always restores exact pending payload before any shortcut or acknowledged defaults',()=>{
  const pending={...acked,day:'2026-12-24',weight:42,reps:9,note:'pending unchanged'}
  expect(partnerInitialDraft({pending:{clientId:'id',payload:pending},lastConfirmed:acked},hint,TODAY)).toMatchObject(pending)
 })
 it('only valid confirmed/cleared ACK can update reusable draft, not uncertain or rejected sends',async()=>{
  let saved=null;let n=0
  const submit=vi.fn().mockRejectedValueOnce(Error('lost ACK')).mockResolvedValueOnce({owner_id:owner,entry_id:'lite-partner:33000000-0000-4000-8000-000000000001',duplicate:true})
  const client={getDraftScope:()=>actor,loadDraft:()=>saved,saveDraft:(id,value)=>{saved=value;return true},clearDraft:()=>{saved=null;return true},submit}
  const session=createPartnerRecordSession(client,owner,{makeId:()=>String(++n),cooldownMs:0})
  expect(await session.save(buddy,acked)).toEqual(false)
  expect(session.getSnapshot().lastConfirmed).toBeNull()
  expect(await session.save(buddy,{...acked,weight:999})).toEqual(true)
  expect(session.getSnapshot().lastConfirmed).toMatchObject({weight:30,reps:12})
  expect(submit.mock.calls[0]).toEqual(submit.mock.calls[1])
 })
})

describe('explicit reopen after grant changed',()=>{
 it('terminal denial cannot unlock by rendering; an explicit new open keeps the exact pending ID and only a manual send can retry',async()=>{
  let stored=null
  const submit=vi.fn().mockRejectedValueOnce(Object.assign(Error('PARTNER_NOT_AUTHORIZED'),{status:403})).mockResolvedValueOnce({owner_id:owner,entry_id:'lite-partner:33000000-0000-4000-8000-000000000001',duplicate:false})
  const client={getDraftScope:()=>actor,loadDraft:()=>stored,saveDraft:(id,value)=>{stored=value;return true},clearDraft:()=>{stored=null;return true},submit}
  const first=partnerRecordSession(client,owner)
  expect(await first.save(buddy,acked)).toBe(false)
  expect(first.getSnapshot().blocked).toBe(true)
  // Ordinary renders/lookups must never reset the stop.
  expect(partnerRecordSession(client,owner)).toBe(first)
  expect(await first.save(buddy,acked)).toBe(false)
  expect(submit).toHaveBeenCalledTimes(1)
  const pending=stored
  // Caller only invokes this explicit path after a new user open with a currently allowed peer.
  const reopened=partnerRecordSession(client,owner,{explicitOpen:true})
  expect(reopened).not.toBe(first)
  expect(reopened.getSnapshot().blocked).toBe(false)
  expect(reopened.getSnapshot().pending).toEqual(pending)
  expect(submit).toHaveBeenCalledTimes(1)
  expect(await reopened.save(buddy,{...acked,weight:999})).toBe(true)
  expect(submit.mock.calls[0]).toEqual(submit.mock.calls[1])
  expect(stored).toBeNull()
 })
 it('explicit opens during a busy send must keep the live session and never duplicate it',async()=>{
  let stored=null,ack
  const submit=vi.fn().mockImplementation(()=>new Promise(resolve=>{ack=resolve}))
  const client={getDraftScope:()=>actor,loadDraft:()=>stored,saveDraft:(id,value)=>{stored=value;return true},clearDraft:()=>{stored=null;return true},submit}
  const first=partnerRecordSession(client,owner)
  const saving=first.save(buddy,acked)
  expect(first.getSnapshot().busy).toBe(true)
  expect(partnerRecordSession(client,owner,{explicitOpen:true})).toBe(first)
  expect(submit).toHaveBeenCalledTimes(1)
  ack({owner_id:owner,entry_id:'lite-partner:33000000-0000-4000-8000-000000000001',duplicate:false})
  expect(await saving).toBe(true)
 })
})
