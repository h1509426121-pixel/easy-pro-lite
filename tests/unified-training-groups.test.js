import { describe,it,expect } from 'vitest'
import { analyzeMuscleRecovery, analyzeTrainingLoad, analyzeStrengthProgress, classifySetQuality } from '../src/core/analyticsEngine.js'
import { isCountablePlanSet } from '../src/core/plans.js'
import { effectiveTrainingSummary } from '../src/core/dataProgress.js'
import { setMetaSuffix } from '../src/core/trainingMetricsMeta.js'
const now=Date.parse('2027-01-01T21:00:00+08:00'),today='2027-01-01',profileId='a'
const set=(id,type,extra={})=>({id:String(id),profileId,day:'2026-12-27',movementId:'preset:bench-press',mode:'total',weight:40,reps:10,loadContext:'standard-free-weight',setType:type,...extra})
const mixed=[set(1,'warmup'),set(2,'work'),set(3,undefined),set(4,'unknown')]
const opts={profileId,today,nowMs:now}
const chest=sets=>analyzeMuscleRecovery(sets,opts).items.find(r=>r.muscle==='胸大肌')
describe('normal training groups regardless of archived type',()=>{
 it('counts every valid set once in plan, data summary and training load',()=>{
  const rows=[...mixed,set(5,'warmup',{reps:0}),set(6,'work',{profileId:'b'})]
  expect(mixed.every(isCountablePlanSet)).toBe(true)
  expect(effectiveTrainingSummary({sets:rows,sports:[]},profileId,today).total.sets).toBe(4)
  expect(analyzeTrainingLoad(rows,opts).setsLast7d).toBe(4)
  expect(setMetaSuffix(mixed[0])).toBe('')
 })
 it('excludes only explicitly marked warmups in recovery without modifying raw type',()=>{
  const originals=structuredClone(mixed)
  const m=chest(mixed)
  expect(m).toMatchObject({state:'ready',direct7d:3,direct90d:3,observedDirect7d:4})
  expect(m.lastSession.day).toBe('2026-12-27')
  expect(m.stimulus7d).toBe(chest(mixed.slice(1)).stimulus7d)
  expect(m.stimulus7d).toBeLessThan(chest(mixed.map(s=>({...s,setType:'work'}))).stimulus7d)
  expect(mixed).toEqual(originals)
  expect(mixed.map(classifySetQuality)).toEqual(['confirmed_warmup','confirmed_work','unknown_type','unknown_type'])
 })
 it('uses measured activity except marked warmups for recent fatigue and preserves missing/other user exclusions',()=>{
  const rows=mixed.map(s=>({...s,day:today,performedAt:new Date(now-3600000).toISOString(),timezone:'Asia/Shanghai',timeAccuracy:'exact'}))
  const m=chest([...rows,set(5,'warmup',{day:today,weight:null}),set(6,'work',{profileId:'b',day:today})])
  expect(m.direct7d).toBe(3)
  expect(m.state).not.toBe('ready')
  expect(chest([]).state).toBe('unknown')
  expect(chest([set(1,undefined,{day:today})]).state).toBe('unknown')
 })
 it('keeps all comparable valid recorded loads, never relabels archived records',()=>{
  const [stream]=analyzeStrengthProgress(mixed,opts)
  expect(stream.setCount).toBe(3)
  expect(mixed[0].setType).toBe('warmup')
 })
})

it('uses exact known recorded custom action names for muscle mapping only, not ambiguous names',()=>{
 const leg=[set('a',undefined,{movementId:'custom:legacy-leg',movementName:'悬垂举腿',equipmentId:'eq-03d',mode:'body',weight:null}),set('b','work',{movementId:'custom:legacy-leg',movementName:'悬垂举腿',equipmentId:'eq-03d',mode:'body',weight:null})]
 const result=analyzeMuscleRecovery(leg,opts)
 expect(result.items.find(m=>m.muscle==='腹直肌')).toMatchObject({direct7d:2,state:'unknown',confidence:'low'})
 expect(result.unmappedSets).toBe(0)
 expect(leg[0].movementId).toBe('custom:legacy-leg')
 expect(analyzeMuscleRecovery([set('c',undefined,{movementId:'custom:unclear',movementName:'坐姿髋内收／外展'})],opts).unmappedSets).toBe(1)
})

it('reports all complete records even when uncertain loads cannot enter the estimate',()=>{
 const rows=[...mixed,set('uncertain','warmup',{note:'待确认重量'}),set('pending',undefined,{weight:null})]
 expect(effectiveTrainingSummary({sets:rows,sports:[]},profileId,today).total.sets).toBe(5)
 const load=analyzeTrainingLoad(rows,opts)
 expect(load).toMatchObject({recordedSetsLast7d:5,setsLast7d:4})
 expect(chest(rows)).toMatchObject({observedDirect7d:5,direct7d:3})
})
