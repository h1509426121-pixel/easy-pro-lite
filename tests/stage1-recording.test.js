import { describe, it, expect } from 'vitest'
import { setReference, quickRepeatDraft, ordinalOnDay, orderedSetOrdinals, preferredMode } from '../src/core/setReference.js'
import { weightModeUnit } from '../src/core/loadContext.js'
const day='2026-12-27', movementId='preset:machine-chest-press'
const ctx={profileId:'p1', movementId, equipmentId:'', day, generic:true, stage1:true, mode:'total', perSide:false, loadContext:'machine:A'}
const row=(id, extra={})=>({...ctx,id, planSlotId:null, weight:40,reps:10, movementName:'器械推胸',...extra})
const data=sets=>({sets, profiles:[{id:'p1',gymMode:'generic'}]})
describe('friend trial recording',()=>{
 it('display ordinal counts one movement but historical references never mix loads',()=>{
   const rows=[row('a',{day:'2026-12-25',weight:42}),row('b',{day:'2026-12-25',weight:44}),row('c',{day:'2026-12-25',loadContext:'machine:B',weight:99}), row('d',{loadContext:'machine:B'}), row('e')]
   const ref=setReference(rows,ctx)
   expect(ref.ordinal).toBe(3);expect(ref.referenceOrdinal).toBe(2);expect(ref.aligned.id).toBe('b');expect(ref.rows).toHaveLength(2)
   expect(setReference(rows,{...ctx,stage1:false}).ordinal).toBe(2)
   expect(ordinalOnDay(rows,rows.at(-1),{stage1:true})).toBe(2)
   expect(ordinalOnDay(rows,rows.at(-1))).toBe(1)
   expect(orderedSetOrdinals(rows,{stage1:true}).at(-1).ordinal).toBe(2)
 })
 it('unknown machine cannot inherit prior day; explicit repeat copies latest complete same-day row only',()=>{
   const q={...ctx,loadContext:''}
   const a=row('a',{loadContext:'',day:'2026-12-25'}), b=row('b',{loadContext:'',weight:52})
   expect(setReference([a,b],q).aligned).toBeNull()
   expect(quickRepeatDraft(data([a]),q)).toBeNull()
   expect(quickRepeatDraft(data([a,b]),q)).toEqual(expect.objectContaining({weight:52,reps:10,profileId:'p1',day,planSlotId:null,note:''}))
   expect(quickRepeatDraft(data([a,b,row('c',{loadContext:'',reps:null})]),q)).toBeNull()
 })
 it('quick repeat does not cross owner, date, plan slot, equipment or supplied load mode',()=>{
   expect(quickRepeatDraft(data([row('a',{profileId:'p2'}),row('b',{equipmentId:'eq-08'}),row('c',{planSlotId:'other'}),row('d',{mode:'plates'}),row('e',{loadContext:'machine:B'})]),ctx)).toBeNull()
   expect(quickRepeatDraft(data([row('a')]),ctx)).not.toHaveProperty('id')
 })
 it('remembers changed counting mode only on a known identical station',()=>{
   const prior=row('prior',{day:'2026-12-25',mode:'plates'})
   expect(preferredMode([prior],{...ctx,mode:undefined})).toBe('plates')
   expect(preferredMode([prior],{...ctx,mode:undefined,loadContext:'machine:B'})).toBe('')
   expect(preferredMode([prior],{...ctx,mode:undefined,loadContext:''})).toBe('')
   const free={...ctx,movementId:'preset:bench-press',mode:'plates',loadContext:'standard-free-weight'}
   expect(preferredMode([row('free',free)],{...free,mode:undefined,contextMode:'total'})).toBe('plates')
 })
 it('explicit weight units reflect actual meaning',()=>{
   expect(['total','plates','dumbbell','assisted','body','bar'].map(weightModeUnit)).toEqual(['kg 总重','kg 每侧','kg 每只','kg 助力','',''])
 })
})
