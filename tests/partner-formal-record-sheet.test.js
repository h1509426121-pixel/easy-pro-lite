import { describe, expect, it, vi } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import PartnerRecordSheet, { createPartnerRecordSession, partnerRecordPayload, partnerRecordSession, isRecordBuddy } from '../src/components/PartnerRecordSheet.jsx'
const owner='11000000-0000-4000-8000-000000000001', helper='11000000-0000-4000-8000-000000000002', other='11000000-0000-4000-8000-000000000003'
const buddy={id:owner,name:'合成搭子',allow:true}
const opaqueId='lite-partner:33000000-0000-4000-8000-000000000001'
const validAck={owner_id:owner,entry_id:opaqueId,duplicate:false}
const draft={day:'2026-12-25',movementId:'preset:bench-press',equipmentId:'eq-29',mode:'plates',weight:'17.25',reps:'9',perSide:false,note:'原值'}
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
function fake(submit=vi.fn(async()=>validAck)){
 let uid=helper,stored=null,rejectWrite=false,rejectClear=false
 const client={
  getDraftScope:()=>uid,
  loadDraft:(id,scope)=>{if(scope!==uid)throw Error('scope');return stored?.owner===id&&stored.uid===scope?structuredClone(stored.value):null},
  saveDraft:(id,value,scope)=>{if(scope!==uid||rejectWrite||id===uid)throw Error('write');stored={owner:id,uid,value:structuredClone(value)};return true},
  clearDraft:(id,clientId,scope)=>{if(scope!==uid||rejectClear||stored?.value.clientId!==clientId)throw Error('clear');stored=null;return true},
  submit,
 }
 return {client,pending:()=>stored,setUid:id=>uid=id,failWrite:()=>rejectWrite=true,failClear:value=>rejectClear=value}
}
function controller(client,id=owner){
 let seq=0;return createPartnerRecordSession(client,id,{makeId:()=>String(++seq),cooldownMs:0})
}
describe('formal account Lite native helper sheet',()=>{
 it('accepts only actual formal UUID owner and explicit allow, never anonymous request labels or display names',()=>{
  expect(isRecordBuddy(buddy)).toBe(true)
  for(const bad of [{...buddy,allow:false},{...buddy,id:'甲'},{request_id:owner,direction:'outgoing',status:'accepted',owner_label:'甲'}]){
   expect(isRecordBuddy(bad)).toBe(false)
   expect(renderToStaticMarkup(h(PartnerRecordSheet,{buddy:bad,client:fake().client,open:true}))).not.toContain('提交一组')
  }
  expect(renderToStaticMarkup(h(PartnerRecordSheet,{buddy,client:fake().client,open:true}))).toContain('合成搭子')
 })
 it('uses the same disambiguated nickname in the record form, without changing identity',()=>{
  const html=renderToStaticMarkup(h(PartnerRecordSheet,{buddy:{...buddy,displayName:'合成搭子（编号 000001）'},client:fake().client,open:true}))
  expect(html).toContain('合成搭子（编号 000001）')
  expect(html).not.toContain(owner)
 })
 it('requires the formal authenticated helper scope and durable queue, including never helping oneself',async()=>{
  const submit=vi.fn(async()=>validAck)
  expect(await controller({submit}).save(buddy,draft)).toBe(false)
  const f=fake(submit);f.setUid(owner)
  expect(await controller(f.client).save(buddy,draft)).toBe(false)
  expect(submit).not.toHaveBeenCalled()
 })
 it('native payload supports all count modes, complete and zero-weight fields and custom exact opaque names, not old full-app mapping',()=>{
  expect(partnerRecordPayload(draft,'2026-12-25')).toMatchObject({movementId:'preset:bench-press',movementName:'平板杠铃卧推',mode:'plates',weight:17.25,reps:9,equipmentId:'eq-29'})
  expect(partnerRecordPayload({...draft,movementId:'preset:farmers-walk',equipmentId:'',mode:'dumbbell',reps:'30'},'2026-12-25')).toMatchObject({movementId:'preset:farmers-walk',reps:30})
  expect(()=>partnerRecordPayload({...draft,reps:'',weight:'0'},'2026-12-25')).toThrow()
  expect(partnerRecordPayload({...draft,reps:'12',weight:'0'},'2026-12-25')).toMatchObject({reps:12,weight:0})
  const custom={...draft,movementId:'custom:real-id',movementName:'原始名称',equipmentId:'',mode:'total'}
  expect(partnerRecordPayload(custom,'2026-12-25')).toMatchObject({movementId:'custom:real-id',movementName:'原始名称'})
  expect(()=>partnerRecordPayload({...draft,weight:'-1'},'2026-12-25')).toThrow()
 })
 it('rejects a newly incomplete buddy form but preserves an old in-flight original exactly',async()=>{
  const f=fake(),s=controller(f.client)
  expect(await s.save(buddy,{...draft,weight:''})).toBe(false)
  expect(f.client.submit).not.toHaveBeenCalled()
  const original={clientId:'legacy-inflight',payload:{...partnerRecordPayload(draft,'2026-12-25'),weight:null}}
  expect(f.client.saveDraft(owner,original,helper)).toBe(true)
  const reopened=controller(f.client)
  expect(reopened.getSnapshot().pending).toEqual(original)
  expect(await reopened.save(buddy,{...draft,weight:'99'})).toBe(true)
  expect(f.client.submit).toHaveBeenCalledWith(owner,original.clientId,original.payload,helper)
  expect(f.pending()).toBeNull()
 })
 it('never submits to a stale different owner; double tap while awaiting ACK and later repeated group use correct distinct IDs',async()=>{
  const d=deferred(),submit=vi.fn().mockReturnValueOnce(d.promise).mockResolvedValueOnce(validAck)
  const {client}=fake(submit),s=controller(client)
  expect(await s.save({...buddy,id:other},draft)).toBe(false)
  const first=s.save(buddy,draft)
  expect(await s.save(buddy,draft)).toBe(false)
  expect(submit).toHaveBeenCalledTimes(1)
  d.resolve(validAck);expect(await first).toBe(true)
  expect(await s.save(buddy,draft,2)).toBe(false)
  expect(await s.save(buddy,draft)).toBe(true)
  expect(submit.mock.calls.map(c=>c.slice(0,2))).toEqual([[owner,'1'],[owner,'2']])
 })
 it('lost ACK, restart and wrong-owner ACK retain exact original ID/value; validated duplicate ACK clears it',async()=>{
  const submit=vi.fn().mockRejectedValueOnce(Error('lost')).mockResolvedValueOnce({...validAck,owner_id:other}).mockResolvedValueOnce({...validAck,duplicate:true})
  const f=fake(submit)
  expect(await controller(f.client).save(buddy,draft)).toBe(false)
  const restarted=controller(f.client)
  expect(restarted.getSnapshot().pending.clientId).toBe('1')
  expect(await restarted.save(buddy,{...draft,reps:'99'})).toBe(false)
  expect(await restarted.save(buddy,{...draft,reps:'66'})).toBe(true)
  expect(submit.mock.calls[0]).toStrictEqual(submit.mock.calls[1])
  expect(submit.mock.calls[1]).toStrictEqual(submit.mock.calls[2])
  expect(f.pending()).toBeNull()
 })
 it('local quota failure blocks network, revoked response stops and retains exact original',async()=>{
  const submit=vi.fn().mockRejectedValueOnce(Object.assign(Error('PARTNER_NOT_AUTHORIZED'),{code:'PARTNER_NOT_AUTHORIZED'}))
  const q=fake(submit);q.failWrite()
  expect(await controller(q.client).save(buddy,draft)).toBe(false)
  expect(submit).not.toHaveBeenCalled()
  const f=fake(submit),s=controller(f.client)
  expect(await s.save(buddy,draft)).toBe(false);expect(s.getSnapshot().blocked).toBe(true)
  expect(f.pending().value.payload.weight).toBe(17.25)
  expect(await s.save(buddy,draft)).toBe(false);expect(submit).toHaveBeenCalledTimes(1)
 })
 it.each(['SESSION_CHANGED','SESSION_REQUIRED','ACCOUNT_REQUIRED','IDENTITY_MISMATCH'])('halts stale form on %s even if cached account UUID remains unchanged',async(code)=>{
  // The authenticated transport can reject a replaced session/lease before or
  // after its network request while the cached account UUID is still the same.
  // Such a form must not retry itself against the new session. The exact
  // pending group remains available for an explicit fresh open.
  const submit=vi.fn().mockRejectedValueOnce(Object.assign(Error('身份待核对'),{code})).mockResolvedValueOnce(validAck)
  const f=fake(submit),s=partnerRecordSession(f.client,owner)
  expect(await s.save(buddy,draft)).toBe(false)
  expect(s.getSnapshot().blocked).toBe(true)
  const pending=f.pending().value
  expect(await s.save(buddy,{...draft,reps:'99'})).toBe(false)
  expect(submit).toHaveBeenCalledTimes(1)
  expect(partnerRecordSession(f.client,owner)).toBe(s)
  const reopened=partnerRecordSession(f.client,owner,{explicitOpen:true})
  expect(reopened.getSnapshot().pending).toEqual(pending)
  expect(submit).toHaveBeenCalledTimes(1)
  expect(await reopened.save(buddy,{...draft,reps:'99'})).toBe(true)
  expect(submit.mock.calls[0]).toEqual(submit.mock.calls[1])
 })
 it('old identity session cannot submit after scope change on same client',async()=>{
  const f=fake(),before=partnerRecordSession(f.client,owner)
  f.setUid(other)
  expect(partnerRecordSession(f.client,owner)).not.toBe(before)
  expect(await before.save(buddy,draft)).toBe(false)
  expect(f.client.submit).not.toHaveBeenCalled()
 })
})

it('confirmed stale recipient slot leaves editable original form values, not a locked duplicate-risk retry',async()=>{
 const submit=vi.fn().mockRejectedValueOnce(Object.assign(Error('对方的今日计划已变化，本组尚未保存。'),{code:'STAGE2_PLAN_CHANGED'})).mockResolvedValueOnce(validAck)
 const f=fake(submit),session=controller(f.client)
 const planned={...draft,equipmentId:'',planIntentVersion:1,planSlotId:JSON.stringify(['recipient-plan',5,draft.movementId]),loadContext:'standard-free-weight'}
 expect(await session.save(buddy,planned)).toBe(false)
 expect(session.getSnapshot().pending).toBeNull()
 expect(session.getSnapshot().error).toContain('返回刷新计划')
 expect(await session.save(buddy,{...planned,planSlotId:null})).toBe(true)
 expect(submit.mock.calls[0][1]).not.toEqual(submit.mock.calls[1][1])
 expect(submit.mock.calls[1][2]).toMatchObject({planIntentVersion:1,planSlotId:null,weight:17.25,reps:9})
})
