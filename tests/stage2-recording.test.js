import { describe,it,expect } from 'vitest'
import { prefillFor } from '../src/components/SetSheet.jsx'
import { completeMeasurementError } from '../src/core/dataProgress.js'
import { activeTrialRepeatDraft } from '../src/core/setReference.js'
const day='2026-12-27'
const context={profileId:'p',movementId:'preset:hack-squat',day,equipmentId:''}
const r=(id,extra={})=>({...context,id,mode:'plates',perSide:false,weight:20,reps:10,planSlotId:null,...extra})
const doc=sets=>({sets,profiles:[{id:'p',gymMode:'generic'}]})
describe('active-session continuation defaults',()=>{
 it('continues actual mode, weight, reps and machine label; not a prior same-day or prior-day record',()=>{
   const rows=[r('outside',{weight:90,mode:'total'}),r('previous',{day:'2026-12-26',weight:80}),r('first'),r('last',{weight:25,reps:9,loadContext:'machine:红色'})]
   const active={day,ids:['previous','first','last'],startedAt:Date.now()}
   const result=activeTrialRepeatDraft(doc(rows),context,active)
   expect(result).toMatchObject({mode:'plates',weight:25,reps:9,loadContext:'machine:红色',equipmentId:''})
   expect(activeTrialRepeatDraft(doc(rows),context,null)).toBeNull()
   expect(activeTrialRepeatDraft(doc(rows),context,{...active,day:'2026-12-26'})).toBeNull()
   expect(activeTrialRepeatDraft(doc(rows),{...context,day:'2026-12-26'},active)).toBeNull()
 })
 it('unknown machine can continue only from explicit active ids; keeps actual counting mode',()=>{
   const rows=[r('untagged'),r('outside',{mode:'total',weight:90})]
   expect(activeTrialRepeatDraft(doc(rows),context,{day,ids:['untagged'],startedAt:Date.now()})).toMatchObject({weight:20,reps:10,mode:'plates'})
   expect(activeTrialRepeatDraft(doc(rows),context,{day,ids:[]})).toBeNull()
 })
 it('explicit machine, physical equipment, counting mode, owner and plan slot prevent mismatched copy',()=>{
   const row=r('a',{loadContext:'machine:A'}),active={day,ids:['a'],startedAt:Date.now()}
   for(const fields of [{loadContext:'machine:B',mode:'plates'},{equipmentId:'eq-12'},{mode:'total'},{profileId:'other'},{planSlotId:'other'}]) {
     expect(activeTrialRepeatDraft(doc([row]),{...context,...fields},active)).toBeNull()
   }
   expect(activeTrialRepeatDraft(doc([r('a',{reps:null})]),context,active)).toBeNull()
 })
})

describe('required real training measurements',()=>{
 it('requires positive complete quantities and non-negative weighted loads',()=>{
   for (const bad of [{mode:'plates',weight:null,reps:10},{mode:'total',weight:20,reps:null},{mode:'body',weight:null,reps:0},{mode:'total',weight:null,reps:0},{mode:'assisted',weight:-1,reps:8},{mode:'dumbbell',weight:Infinity,reps:8},{mode:'total',weight:20,reps:1.5}])
     expect(completeMeasurementError(bad)).not.toBe('')
   for (const valid of [{mode:'plates',weight:0,reps:10},{mode:'total',weight:20,reps:10},{mode:'body',weight:null,reps:45},{mode:'bar',weight:null,reps:12},{mode:'assisted',weight:30,reps:8},{mode:'dumbbell',weight:4,reps:100}])
     expect(completeMeasurementError(valid)).toBe('')
 })
})

it('does not turn an unconfirmed or estimated active entry into a new verified weight',()=>{
  const rows=[r('ok'),r('unsure',{note:'重量待确认'})]
  expect(activeTrialRepeatDraft(doc(rows),context,{day,ids:['ok','unsure'],startedAt:Date.now()})).toBeNull()
  expect(prefillFor({aligned:rows[1],today:[]},false)).toEqual({weight:'',reps:''})
  expect(prefillFor({aligned:null,today:rows},false)).toEqual({weight:'',reps:''})
})
