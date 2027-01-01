import {describe, expect, it} from 'vitest'
import {emptyDocument, exportBackup, importBackup, makeSet, patchSet, withSet} from '../src/core/schema.js'
import {dayPlan, planSetIntentFields, planSlotId} from '../src/core/plans.js'
import {planEquipmentSubs} from '../src/components/SetSheet.jsx'
import {mapPlanReplacementAllowed} from '../src/core/dayPlanState.js'
import {quickRepeatDraft} from '../src/core/setReference.js'
import {capturedReviewCandidates,startSetFromMap,matchingPlanSlotsForRecord,safeCapturedReviewSlots,resolveSetPlanContext,differentReplacementContext} from '../src/App.jsx'

const day='2026-12-14'
const movedDay='2026-12-15'
const move={id:'preset:bench-press',name:'卧推',targetSets:3}
const setup=generic=>{
  const profile={id:'p',name:'教练',...(generic?{gymMode:'generic'}:{})}
  const plan={id:'s',profileId:'p',entryType:'planScheme',active:true,days:{
    1:{isFreeDay:false,moves:[move]},2:{isFreeDay:false,moves:[move]}}}
  const doc={...emptyDocument(), profiles:[profile],plans:[plan]}
  const slot=planSlotId(plan,1,move)
  const fields=extra=>({profileId:'p',movementId:move.id,day,mode:'total',weight:20,reps:10,...extra})
  const write=(extra={},slotId=slot)=>makeSet({...fields(extra),...planSetIntentFields({document:doc,profile,ctx:{profileId:'p',day,planSlotId:slotId},day})})
  return {profile,doc,slot,fields,write}
}
describe('versioned new plan record intent with unchanged historical accounting',()=>{
  it.each([false,true])('new records must not satisfy a plan when weight is missing, explicit free or owner differs; all valid types count',generic=>{
    const {doc,write,slot,fields}=setup(generic)
    const good=write(), pending=write({weight:null}), free=write({},null)
    const warmup={...write(),setType:'warmup'}
    expect(good).toMatchObject({planIntentVersion:1,planSlotId:slot})
    expect(free).toMatchObject({planIntentVersion:1,planSlotId:null})
    doc.sets=[good,pending,free,warmup,makeSet(fields({profileId:'someone'}))]
    expect(dayPlan(doc,'p',day).moves[0].done).toBe(2)
    expect(dayPlan(doc,'p',day).moves[0].rows.map(row=>row.id)).toEqual([good.id,pending.id,warmup.id])
    const filled=patchSet(doc,pending.id,{weight:0})
    expect(dayPlan(filled,'p',day).moves[0].done).toBe(3)
    expect(doc.sets[1].weight).toBeNull()
  })
  it.each([false,true])('keeps old attribution and exact rows but counts only complete work across restore',generic=>{
    const {doc,slot,fields}=setup(generic)
    const historical=[makeSet(fields()),makeSet(fields({weight:null,planSlotId:slot})),makeSet(fields({planSlotId:null}))]
    doc.sets=historical
    const initial=dayPlan(doc,'p',day).moves[0].done
    expect(initial).toBe(generic?1:2)
    const recovered=importBackup(exportBackup(doc))
    expect(recovered.sets).toEqual(historical)
    expect(dayPlan(recovered,'p',day).moves[0].done).toBe(initial)
  })
  it.each([false,true])('same day edits keep the old slot/marker; moved day never attaches to the new plan',generic=>{
    const {profile,doc,write,fields,slot}=setup(generic)
    const planned=write(), old=makeSet(fields())
    doc.sets=[planned,old]
    const sameDay=planSetIntentFields({document:doc,profile,ctx:{},day,editing:planned})
    expect(sameDay).toEqual({})
    expect(patchSet(doc,planned.id,sameDay).sets[0]).toMatchObject({planIntentVersion:1,planSlotId:slot})
    for(const row of [planned,old]){
      const moved=planSetIntentFields({document:doc,profile,ctx:{},day:movedDay,editing:row})
      expect(moved).toMatchObject({planIntentVersion:1,planSlotId:null})
      const next=patchSet(doc,row.id,{...moved,day:movedDay})
      expect(dayPlan(next,'p',movedDay).moves[0].done).toBe(0)
    }
    expect(doc.sets[1]).not.toHaveProperty('planIntentVersion')
  })
  it.each([false,true])('backup roundtrip retains the explicit version and null; repeats cannot become implicit',generic=>{
    const {doc,write,profile}=setup(generic)
    const free=write({},null)
    doc.sets=[free]
    const restored=importBackup(exportBackup(doc))
    const draft=quickRepeatDraft(restored,{profileId:'p',movementId:move.id,day,mode:'total',equipmentId:'',planSlotId:null})
    expect(draft).toBeTruthy()
    const repeat=makeSet({...draft,...planSetIntentFields({document:restored,profile,ctx:draft,day})})
    const next=withSet(restored,repeat)
    expect(next.sets).toHaveLength(2)
    expect(next.sets.every(row=>row.planIntentVersion===1&&row.planSlotId===null)).toBe(true)
    expect(dayPlan(next,'p',day).moves[0].done).toBe(0)
  })
  it.each([false,true])('captured prior scheme/weekday never backfills a newer plan or a different override',generic=>{
    const {doc,profile,slot,fields}=setup(generic)
    const other={...doc.plans[0],id:'new',active:true}
    const changed={...doc,plans:[{...doc.plans[0],active:false},other]}
    const captured=planSetIntentFields({document:changed,profile,ctx:{profileId:'p',day,planSlotId:slot},day})
    const row=makeSet({...fields(),...captured})
    expect(row).toMatchObject({planIntentVersion:1,planSlotId:slot})
    expect(dayPlan(withSet(changed,row),'p',day).moves[0].done).toBe(0)
    expect(dayPlan(withSet(doc,row),'p',day,2).moves[0].done).toBe(0)
    expect(dayPlan(withSet(doc,row),'p',day,1).moves[0].done).toBe(1)
  })
  it('free intent never schedules confirmation; only captured ambiguity does and stale focused map clears attribution',()=>{
    const {doc,write,slot}=setup(false)
    const free=write({},null), planned=write()
    const other=planSlotId(doc.plans[0],2,move)
    expect(capturedReviewCandidates(free,undefined)).toEqual([])
    expect(capturedReviewCandidates(planned,[slot,other])).toEqual([])
    expect(capturedReviewCandidates(free,[slot,other])).toEqual([slot,other])
    const focus={nonce:5,profileId:'p',equipmentId:'eq-29',day,moveId:move.id,planSlotId:null}
    const ctx={focus,originNonce:5,profileId:'p',selectedDay:day}
    expect(startSetFromMap(day,'eq-29',move.id,ctx)).toHaveProperty('planSlotId',null)
    expect(startSetFromMap(day,'eq-29',move.id,{...ctx,focus:{...focus,planSlotId:slot},selectedDay:movedDay})).toHaveProperty('planSlotId',null)
    expect(startSetFromMap(day,'eq-29',move.id,{...ctx,originNonce:undefined})).not.toHaveProperty('planSlotId')
  })
  it('explicit free machine record does not replace a legacy planned station; targeted record can',()=>{
    const {doc,slot,fields}=setup(false)
    const device={subs:{p:{[day]:{[move.id]:'eq-29'}}}}
    expect(planEquipmentSubs({document:doc,device,profileId:'p',set:{...fields(),equipmentId:'eq-30',planSlotId:null,planIntentVersion:1}})).toBeNull()
    expect(planEquipmentSubs({document:doc,device,profileId:'p',set:{...fields(),equipmentId:'eq-30',planSlotId:slot,planIntentVersion:1}})).toMatchObject({p:{[day]:{[move.id]:'eq-30'}}})
  })
})

describe('confirm captured ambiguity against the original record date',()=>{
  it('finds yesterday’s actual captured alternatives, never today’s or another owner’s',()=>{
    const {doc,profile,fields}=setup(true)
    const actual='preset:dumbbell-curl'
    const plan=doc.plans[0], a={...move,id:'preset:machine-curl',altId:actual,name:'器械弯举'},
      b={...move,id:'preset:barbell-curl',altId:actual,name:'杠铃弯举'}
    plan.days[1]={isFreeDay:false,moves:[a,b]}
    plan.days[2]={isFreeDay:false,moves:[{...move,id:actual}]}
    const row={...fields({movementId:actual}),profileId:profile.id,id:'yesterday',planIntentVersion:1,planSlotId:null}
    const expected=plan.days[1].moves.map(m=>planSlotId(plan,1,m))
    const capture={id:row.id,day,slots:expected}
    doc.sets=[row]
    expect(matchingPlanSlotsForRecord(doc,{},row).map(x=>x.slotId)).toEqual(expected)
    expect(safeCapturedReviewSlots(doc,{},row,capture).map(x=>x.slotId)).toEqual(expected)
    expect(safeCapturedReviewSlots(doc,{},row,{...capture,day:movedDay})).toEqual([])
    expect(safeCapturedReviewSlots(doc,{}, {...row,profileId:'other'},capture)).toEqual([])
    expect(safeCapturedReviewSlots(doc,{}, {...row,day:movedDay},capture)).toEqual([])
    const changed={...doc,plans:[{...plan,active:false},{...plan,id:'new',active:true}]}
    expect(safeCapturedReviewSlots(changed,{},row,capture)).toEqual([])
  })
  it('keeps direct plan matching ahead of fallback alternative and rejects missing metadata',()=>{
    const {doc,fields}=setup(false), plan=doc.plans[0]
    const main={...move,id:'preset:bench-press'}, alt={...move,id:'preset:dumbbell-bench-press',altId:main.id}
    plan.days[1]={isFreeDay:false,moves:[alt,main]}
    const row={...fields(),id:'new',planIntentVersion:1,planSlotId:null}
    const expected=[planSlotId(plan,1,main)]
    expect(matchingPlanSlotsForRecord(doc,{},row).map(x=>x.slotId)).toEqual(expected)
    expect(safeCapturedReviewSlots(doc,{},row,null)).toEqual([])
    const invalid={id:row.id,day,slots:[planSlotId(plan,1,alt)]}
    expect(safeCapturedReviewSlots(doc,{},row,invalid)).toEqual([])
  })
})

describe('list and map replacement share the explicit intent resolver',()=>{
  it('a free focus cannot change a planned station even in the older mapped profile',()=>{
    const {doc,profile,slot}=setup(false)
    const focus={profileId:profile.id,day,moveId:move.id,equipmentId:'eq-29'}
    expect(mapPlanReplacementAllowed(doc,{},profile,{...focus,planSlotId:null},day)).toBe(false)
    expect(mapPlanReplacementAllowed(doc,{},profile,{...focus,planSlotId:slot},day)).toBe(true)
    expect(mapPlanReplacementAllowed(doc,{},profile,{...focus,planSlotId:slot},movedDay)).toBe(false)
    expect(mapPlanReplacementAllowed(doc,{},profile,focus,day)).toBe(true)
  })
  it('changes actual movement without borrowing original slot; explicit free remains free, unique new action may match',()=>{
    const {doc,slot,profile}=setup(false), plan=doc.plans[0], row={id:'preset:barbell-row',name:'划船',targetSets:3}
    plan.days[1]={isFreeDay:false,moves:[move,row]}
    const target=planSlotId(plan,1,row)
    const pending={day,profileId:profile.id,movementId:move.id,planSlotId:slot}
    const ctx=differentReplacementContext(pending,'eq-31',row.id,day)
    expect(ctx).not.toHaveProperty('planSlotId')
    expect(resolveSetPlanContext(doc,{},ctx,day)).toMatchObject({movementId:row.id,planSlotId:target})
    const free=differentReplacementContext({...pending,planSlotId:null},'eq-31',row.id,day)
    expect(resolveSetPlanContext(doc,{},free,day)).toMatchObject({movementId:row.id,planSlotId:null})
    const provisional=differentReplacementContext({...pending,planSlotId:null,planMatchOnDifferentMove:true},'eq-31',row.id,day)
    expect(resolveSetPlanContext(doc,{},provisional,day)).toMatchObject({planSlotId:target})
    expect(resolveSetPlanContext(doc,{},ctx,movedDay)).not.toHaveProperty('planSlotId')
    expect(resolveSetPlanContext(doc,{}, {...ctx,editId:'old'},day)).not.toHaveProperty('planSlotId')
  })
})
