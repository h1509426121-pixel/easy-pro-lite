import {describe,it,expect} from 'vitest'
import {analyzeMuscleRecovery,analyzeStrengthProgress} from '../src/core/analyticsEngine.js'
import {growthEligible,growthSummary} from '../src/core/growth.js'
import {hasUncertainLoadNote} from '../src/core/loadContext.js'
const H=3600000, now=Date.parse('2026-12-29T13:00:00+08:00')
const dayAt=ms=>new Date(ms+8*H).toISOString().slice(0,10)
const row=(id,ago=2,extra={})=>({id:String(id),profileId:'a',movementId:'preset:bench-press',loadContext:'standard-free-weight',mode:'total',weight:60,reps:10,rir:1,setType:'work',day:dayAt(now-ago*H),performedAt:new Date(now-ago*H).toISOString(),timeAccuracy:'exact',timezone:'Asia/Shanghai',...extra})
const batch=(n,ago=2,extra={})=>Array.from({length:n},(_,i)=>row(i,ago,extra))
const opts=({nowMs=now,...rest}={})=>({profileId:'a',today:dayAt(nowMs),nowMs,...rest})
const analysis=(sets,more)=>analyzeMuscleRecovery(sets,opts(more))
const muscle=(sets,name='胸大肌',more)=>analysis(sets,more).items.find(m=>m.muscle===name)
describe('round 1: source evidence',()=>{
 it('retains all warmups in history but never estimates fatigue or progression from them',()=>{
   const sets=batch(10,1,{setType:'warmup'}), raw=structuredClone(sets)
   expect(muscle(sets)).toMatchObject({state:'unknown',fatigue:0,observedDirect7d:10,direct7d:0,confidence:'low'})
   expect(analyzeStrengthProgress(sets,opts())).toEqual([])
   expect(growthEligible(sets[0])).toBe(false)
   expect(sets).toEqual(raw)
 })
 it('does not promise readiness from two old indirect records',()=>{
   const sets=batch(2,60*24,{movementId:'preset:push-up',mode:'body',weight:null,loadContext:''})
   expect(muscle(sets,'腹直肌').state).toBe('unknown')
 })
 it('only recognizes uncertainty tied to measurement; structured missing measurement remains excluded',()=>{
   expect(hasUncertainLoadNote(row('a',2,{note:'估计昨天只睡了 5 小时'}))).toBe(false)
   expect(hasUncertainLoadNote(row('sleep-and-training',2,{note:'估计昨晚睡少了所以重量降了'}))).toBe(false)
   expect(hasUncertainLoadNote(row('b',2,{note:'这次重量估计是60 kg'}))).toBe(true)
   expect(hasUncertainLoadNote(row('c',2,{note:'待确认重量'}))).toBe(true)
   const rows=batch(3,1,{note:'估计昨天只睡了 5 小时'})
   expect(muscle(rows).direct7d).toBe(3)
   expect(muscle([...rows,row('null',1,{weight:null})]).unresolved7d).toBe(1)
 })
 it('duration stimulation rises with seconds but is capped and never becomes a rep-based strength comparison',()=>{
   const plank=s=>batch(2,1,{movementId:'preset:plank',mode:'body',weight:null,reps:s,loadContext:'',rir:null})
   expect(muscle(plank(120),'腹直肌').fatigue).toBeGreaterThan(muscle(plank(10),'腹直肌').fatigue)
   expect(muscle(plank(1000),'腹直肌').fatigue).toBe(muscle(plank(10000),'腹直肌').fatigue)
   expect(analyzeStrengthProgress(plank(120),opts())).toEqual([])
 })
 it('does not learn timing from an estimated saved timestamp',()=>{
   const sets=batch(3,5,{timeAccuracy:'estimated'})
   expect(muscle(sets).estimatedTimeSets).toBe(3)
   expect(muscle(sets).personalization.applied).toBe(false)
 })
})

describe('round 2: one conservative trial decision',()=>{
 it('uses the same decay to project a later trial and transitions to now without new training',()=>{
   const sets=batch(9,1)
   const before=muscle(sets)
   expect(before.trial.kind).toBe('later')
   expect(before.trial.text).toMatch(/热身试一试/)
   expect(before.state).not.toBe('ready')
   const later=muscle(sets,'胸大肌',{nowMs:now+5*24*H})
   expect(later.trial).toMatchObject({kind:'now',text:'今天可以轻量试一试'})
   expect(later.state).toBe('ready')
 })
 it('does not show a future time or a green for sparse old auxiliary records',()=>{
   expect(muscle(batch(2,60*24,{movementId:'preset:push-up',mode:'body',weight:null,loadContext:''}),'腹直肌').trial.kind).toBe('unknown')
 })
 it('uses conservative bounds for date-only rows and withholds a single time if the bounds disagree',()=>{
   const sets=batch(8,1,{performedAt:null,recordSource:'backfill',timeAccuracy:'unknown'})
   const m=muscle(sets)
   expect(m.trial).toBeDefined()
   expect(m.state).not.toBe('ready')
   expect(m.trial.kind).not.toBe('now')
   expect(m.trial.text).not.toMatch(/\d{1,2}:\d{2}|百分比/)
 })
 it('local discomfort overrides insufficient data, systemic illness overrides positive trial advice',()=>{
   const pain=muscle([],'胸大肌',{dailyRecovery:[{profileId:'a',day:dayAt(now),soreness:{胸大肌:3}}]})
   expect(pain).toMatchObject({state:'high',trial:{kind:'pause'}})
   const ill=muscle(batch(5,120),'胸大肌',{dailyRecovery:[{profileId:'a',day:dayAt(now),tags:['感冒/生病']}]})
   expect(ill.trial.kind).toBe('ill')
   expect(ill.trial.text).not.toContain('可以')
 })
 it('subtracts deleted or edited records and uses only the latest duplicate',()=>{
   const sets=batch(9,1)
   const before=muscle(sets)
   const after=muscle(sets.slice(0,3))
   expect(after.fatigue).toBeLessThan(before.fatigue)
   expect(after.trial.latestMs).toBeLessThan(before.trial.latestMs)
   const duplicate={...sets[0],updatedAt:new Date(now).toISOString(),deleted:true}
   expect(muscle([...sets,duplicate]).fatigue).toBeLessThan(before.fatigue)
 })
})

describe('round 5: independent combinations',()=>{
 it('same calendar day early and late differ; uncertain full-day estimate spans both',()=>{
   const morning=batch(5,12), afternoon=batch(5,1), onlyDate=afternoon.map(s=>({...s,performedAt:null,timeAccuracy:'unknown',recordSource:'backfill'}))
   const early=muscle(morning), late=muscle(afternoon), date=muscle(onlyDate)
   expect(early.fatigue).toBeLessThan(late.fatigue)
   expect(date.forecast.lower).toBeLessThan(early.fatigue)
   expect(date.forecast.upper).toBeGreaterThan(late.fatigue)
   expect(date.trial.kind==='now'&&date.state!=='ready').toBe(false)
 })
 it('removing a warmup does not perturb fatigue, but removing an actual record does; old types retained',()=>{
   const sets=batch(5,22), warm=row('warm',1,{setType:'warmup',rir:0}), archived=row('archive',9,{setType:undefined})
   const withArchive=muscle([...sets,archived])
   const combined=muscle([...sets,archived,warm])
   expect(combined.fatigue).toBe(withArchive.fatigue)
   expect(combined.observedDirect7d).toBe(withArchive.observedDirect7d+1)
   expect(combined.unknownType28d).toBe(1)
   expect(combined.direct7d).toBe(withArchive.direct7d)
   expect(muscle(sets).fatigue).toBeLessThan(combined.fatigue)
 })
})

it('body-weight estimates in ordinary notes do not erase completed strength work',()=>{
 const sets=batch(3,2,{note:'今天体重估计75kg'})
 expect(hasUncertainLoadNote(sets[0])).toBe(false)
 expect(muscle(sets).direct7d).toBe(3)
 expect(hasUncertainLoadNote(row('real-load',2,{note:'本组重量估计75kg'}))).toBe(true)
})
