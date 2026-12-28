import { describe, expect, it, vi } from 'vitest'
import { partnerRecordPayload, createPartnerRecordSession } from '../src/components/PartnerRecordSheet.jsx'
import { localDate } from '../src/core/date.js'
import { inputDraftValue } from '../src/core/entryDraft.js'

const today=localDate()
const baseline={day:today,movementId:'preset:bench-press',equipmentId:'eq-29',mode:'plates',weight:'17.25',reps:'9',perSide:false,note:'备注'}
const base=(changes={})=>partnerRecordPayload({...baseline,...changes},today)
const owner='11000000-0000-4000-8000-000000000001', helper='11000000-0000-4000-8000-000000000002'
const buddy={id:owner,allow:true}
const ack={owner_id:owner,entry_id:'lite-partner:33000000-0000-4000-8000-000000000001',duplicate:false}
describe('metric matrix – independent training cases',()=>{
 it('TR01 deliberately empty both metrics is not a group',()=>expect(()=>base({weight:'',reps:''})).toThrow('有效'))
 it('TR02 zero weight is valid only with a complete quantity',()=>{expect(()=>base({weight:'0',reps:''})).toThrow();expect(base({weight:'0',reps:'10'})).toMatchObject({weight:0,reps:10})})
 it('TR03 fractional weight is preserved, fractional count and nonfinite weight rejected',()=>{
  expect(base({weight:'7.125',reps:'12'})).toMatchObject({weight:7.125,reps:12})
  expect(()=>base({reps:'2.1'})).toThrow()
  expect(()=>base({weight:'Infinity'})).toThrow()
 })
 it('TR04 unfinished native number token does not silently become null',()=>expect(()=>base({weight:inputDraftValue({value:'',validity:{badInput:true}}),reps:'10'})).toThrow())
 it('TR05 each-side plates/each-dumbbell and total-mode weights are not converted',()=>{
  expect(base({mode:'plates',weight:'12.5'})).toMatchObject({mode:'plates',weight:12.5})
  expect(base({equipmentId:'',mode:'dumbbell',weight:'6.25'})).toMatchObject({mode:'dumbbell',weight:6.25})
  expect(base({mode:'total',weight:'30'})).toMatchObject({mode:'total',weight:30})
 })
 it('TR06 single-sided action retains count basis and exact number',()=>expect(base({movementId:'preset:dumbbell-row',equipmentId:'',mode:'dumbbell',weight:'5.5',reps:'8',perSide:true})).toMatchObject({weight:5.5,reps:8,perSide:true}))
 it('TR07 timed and distance actions store exact numerical units and no each-side flag',()=>{
  expect(base({movementId:'preset:plank',equipmentId:'',mode:'body',weight:'',reps:'61',perSide:true})).toMatchObject({weight:null,reps:61,perSide:false})
  expect(base({movementId:'preset:farmers-walk',equipmentId:'',mode:'dumbbell',weight:'6.25',reps:'35',perSide:true})).toMatchObject({weight:6.25,reps:35,perSide:false})
 })
 it('TR08 rejects impossible and future dates; accepts historic day',()=>{expect(()=>base({day:'2026-02-30'})).toThrow();expect(()=>base({day:'2099-12-31'})).toThrow();expect(base({day:'2025-01-03'}).day).toBe('2025-01-03')})
 it('TR09 never silently accepts unrelated equipment or a forged preset name',()=>{
  expect(()=>base({equipmentId:'eq-999999'})).toThrow()
  expect(base({movementName:'恶意替换'}).movementName).toBe('平板杠铃卧推')
 })
 it('TR10 two simultaneous save clicks only dispatch one immutable group',async()=>{
  let done;let pending=null
  const submit=vi.fn(()=>new Promise(r=>done=r))
  const client={getDraftScope:()=>helper,loadDraft:()=>pending,saveDraft:(_id,p)=>{pending=p;return true},clearDraft:()=>{pending=null;return true},submit}
  const s=createPartnerRecordSession(client,owner,{cooldownMs:0,makeId:()=>'matrix-id'})
  const one=s.save(buddy,baseline)
  expect(await s.save(buddy,{...baseline,reps:'99'})).toBe(false)
  expect(submit).toHaveBeenCalledTimes(1);expect(submit.mock.calls[0][2].reps).toBe(9)
  done(ack);expect(await one).toBe(true)
 })
})
