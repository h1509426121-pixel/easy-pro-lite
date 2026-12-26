import { describe, expect, it, vi } from 'vitest'
import { singleRecordBuddy, partnerInitialDraft, partnerMovementContext, createPartnerRecordSession, partnerRecordSession } from '../src/components/PartnerRecordSheet.jsx'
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
 it('same action hint only contains movement, station and day; own metrics and note not copied',()=>{
  expect(partnerMovementContext(hint,TODAY)).toEqual({day:TODAY,movementId:'preset:bench-press',movementName:'平板杠铃卧推',equipmentId:'eq-29'})
  const initial=partnerInitialDraft({},hint,TODAY)
  expect(initial).toMatchObject({movementId:hint.movementId,equipmentId:hint.equipmentId,weight:'',reps:'',note:''})
  expect(partnerMovementContext({...hint,day:'2026-12-24'},TODAY)).toBeNull()
 })
 it('reuse only acknowledged same-day exact action+station template, no duplicated note or wrong target',()=>{
  const same=partnerInitialDraft({lastConfirmed:acked},hint,TODAY)
  expect(same).toMatchObject({mode:'total',weight:30,reps:12,note:''})
  expect(partnerInitialDraft({lastConfirmed:acked},{...hint,equipmentId:''},TODAY)).toMatchObject({weight:'',reps:'',note:''})
  expect(partnerInitialDraft({lastConfirmed:acked},hint,'2026-12-26')).toMatchObject({movementId:'',weight:'',reps:''})
  expect(partnerInitialDraft({lastConfirmed:acked},null,TODAY)).toMatchObject({movementId:hint.movementId,weight:30,reps:12,note:''})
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
