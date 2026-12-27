import { describe,it,expect } from 'vitest'
import { pendingSaveLabel, prefillFor } from '../src/components/SetSheet.jsx'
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

describe('plain incomplete-record save labels',()=>{
 it('promises to fill only the measurement actually missing',()=>{
   expect(pendingSaveLabel({mode:'plates',weight:null,reps:10})).toBe('先存次数，重量后补')
   expect(pendingSaveLabel({mode:'total',weight:20,reps:null})).toBe('先存重量，次数后补')
   expect(pendingSaveLabel({mode:'body',weight:null,reps:0})).toBe('保存记录，次数后补')
   expect(pendingSaveLabel({mode:'total',weight:null,reps:0})).toBe('保存记录，稍后补全')
   expect(pendingSaveLabel({mode:'total',weight:null,reps:30,timed:true})).toBe('先存时长，重量后补')
   expect(pendingSaveLabel({mode:'total',weight:null,reps:100,distance:true})).toBe('先存距离，重量后补')
 })
})

it('does not turn an unconfirmed or estimated active entry into a new verified weight',()=>{
  const rows=[r('ok'),r('unsure',{note:'重量待确认'})]
  expect(activeTrialRepeatDraft(doc(rows),context,{day,ids:['ok','unsure'],startedAt:Date.now()})).toBeNull()
  expect(prefillFor({aligned:rows[1],today:[]},false)).toEqual({weight:'',reps:'12'})
  expect(prefillFor({aligned:null,today:rows},false)).toEqual({weight:'',reps:'12'})
})
