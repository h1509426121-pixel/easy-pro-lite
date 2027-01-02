import { describe, expect, it } from 'vitest'
import { analyzeMuscleRecovery, analyzeStrengthProgress } from '../src/core/analyticsEngine.js'
import { MUSCLE_GROUPS } from '../src/core/muscleMap.js'
import { applyRemote } from '../src/core/cloudSync.js'
import { emptyDocument } from '../src/core/schema.js'
import { buildHealthBaselines, makeHealthRecord } from "../src/core/healthDataSchema.js"
import { generateTrainingAdvice } from "../src/core/trainingAdvice.js"

const hour = 3600000
const noon = Date.parse('2026-05-10T12:00:00Z')
const day = ms => new Date(ms).toISOString().slice(0, 10)
const work = (id, ago = 0, opts = {}) => ({
  id: String(id), profileId: 'a', setType: 'work', movementId: 'preset:bench-press',
  loadContext: 'standard-free-weight', mode: 'total', weight: 75, reps: 8,
  day: day(noon - ago * hour), performedAt: new Date(noon - ago * hour).toISOString(),
  timeAccuracy: 'exact', timezone: 'UTC', ...opts,
})
const batch = (n, opts, ago = 0) => Array.from({length:n}, (_, i) => work('x'+i, ago, opts))
const analyze = (sets, after=0, extra={}) => analyzeMuscleRecovery(sets, {
  profileId:'a', nowMs:noon + after*hour, today:day(noon + after*hour), ...extra,
})
const get = (report, name='胸大肌') => report.items.find(x => x.muscle === name)
const chest = (sets, after=0) => get(analyze(sets, after))

describe('muscle readiness', () => {
  it('keeps all groups selectable, distributes work and leaves uninvolved muscles unknown', () => {
    const report = analyze(batch(6, {rir:0}))
    expect(report.items.map(x=>x.muscle).sort()).toEqual([...MUSCLE_GROUPS].sort())
    expect(get(report)).toMatchObject({state:'high',direct7d:6,secondary7d:0})
    for (const name of ['肱三头肌','三角肌前束']) {
      expect(get(report,name)).toMatchObject({direct7d:0,secondary7d:6})
      expect(get(report,name).stimulus7d).toBeCloseTo(get(report).stimulus7d / 2, 1)
    }
    expect(get(report,'股四头肌')).toMatchObject({state:'unknown', fatigue:0})
    expect(analyze([]).items.every(m=>m.state==='unknown')).toBe(true)
  })
  it('retains unknown archived types but excludes warmup, uncertain, incomplete, duplicate and unrelated rows', () => {
    const valid = work('one')
    const values = [valid, {...valid}, work(2,0,{setType:'warmup'}),work(3,0,{weight:null}),
      work(4,0,{setType:undefined}),work(5,0,{profileId:'b'}),work(6,0,{note:'估计'}),
      work(7,-2),work(8,0,{movementId:'custom:missing'})]
    const result = analyze(values)
    expect(get(result)).toMatchObject({direct7d:2,observedDirect7d:4,state:'recovering',confidence:'low'})
    expect(get(result).fatigue).toBe(chest([valid,work(4)]).fatigue)
    expect(result.unmappedSets).toBe(1)
    expect(get(result).dataGaps.join()).toContain('无法判断刺激')
    expect(chest(batch(6,{setType:undefined})).fatigue).toBe(chest(batch(6)).fatigue)
  })
  it('uses reported effort, handles missing effort conservatively and marks imprecise dates', () => {
    const heavy = chest(batch(5,{rir:0}))
    const light = chest(batch(5,{rir:4}))
    const neutral = chest(batch(5,{performedAt:null,recordSource:'backfill'}))
    expect(heavy.state).not.toBe(light.state)
    expect(neutral.fatigue).toBeLessThan(heavy.fatigue)
    expect(neutral.confidence).toBe('low')
    expect(neutral.dataGaps.join()).toMatch(/日期/)
    expect(neutral.inferredRirSets).toBe(0)
  })
  it('keeps sleep, illness, pain and self-report separate from modeled local fatigue', () => {
    const sets=batch(3,{rir:2},120)
    const regular=analyze(sets)
    const sleep=analyze(sets,0,{healthSummary:{sleepDeltaMinutes:-120,rhrDeltaBpm:7}})
    expect(sleep.items.map(({advice,trial,...m})=>m)).toEqual(regular.items.map(({advice,trial,...m})=>m))
    expect(get(sleep).trial.text).toContain('先轻量热身')
    expect(sleep.globalCues.length).toBe(2)
    const feedback=analyze(sets,0,{dailyRecovery:[
      {profileId:'b',day:day(noon),soreness:{胸:3}},
      {profileId:'a',day:day(noon),tags:['感冒/生病'],jointPain:[{joint:'膝关节',score:8}]}]})
    expect(get(feedback).state).toBe('ready')
    expect(get(feedback,'股四头肌').localJointPain).toHaveLength(1)
    expect(get(feedback,'股四头肌').fatigue).toBe(0)
    expect(feedback.globalCues.join()).toContain('生病')
  })
})

const history = (weights, opts={}) => weights.map((weight,i) =>
  work('old-'+i, (weights.length-i)*24*4, {weight, rir:2, ...opts}))

describe('prior comparable performances', () => {
  it('separates relatively heavy and light loads while refusing comparisons without a baseline', () => {
    const past = history([75,75,75])
    const lift = weight => batch(5,{weight, rir:2})
    expect(chest([...past,...lift(90)])).toMatchObject({state:'high',performances:[{intensity:'较重'}]})
    expect(chest([...past,...lift(45)])).toMatchObject({state:'recovering',performances:[{intensity:'较轻'}]})
    expect(chest(lift(45)).fatigue).toBe(chest(lift(90)).fatigue)
    expect(chest(lift(45)).performances[0].intensity).toBeNull()
    expect(chest([...history([75,75,75],{profileId:'b'}),...lift(90)])).toEqual(chest(lift(90)))
  })
  it('does not learn recovery speed from two declines, two gains or deliberate light days alone', () => {
    const next = weights => chest([...history(weights),work('new',1,{rir:2})]).lastTraining
    expect(next([75,75,75,75,60]).calibration).toBe(1)
    expect(next([75,75,75,65,60]).calibration).toBe(1)
    expect(next([75,75,75,85,90]).calibration).toBe(1)
    expect(next([75,75,75,90,50]).calibration).toBe(1)
    const mixed = history([75,75,75,75,75]).map((s,i)=>({...s,rir:i<3?3:null}))
    expect(chest([...mixed,work('now')]).lastTraining.calibration).toBe(1)
  })
  it('never infers failure and requires four consistent same-load days with explicit uncapped RIR', () => {
    const past = history([75,75,75,75])
    const score = (rows,reps=9) => chest([...rows,work('new',0,{reps})])
    expect(score(past)).toMatchObject({inferredRirSets:1,missingRirSets:1,confidence:'medium',nearFailure7d:0})
    expect(score(past,10).inferredRirSets).toBe(0)
    expect(score(past.slice(1)).inferredRirSets).toBe(0)
    expect(score(past.map(r=>({...r,rir:4}))).inferredRirSets).toBe(0)
    expect(score(past.map(r=>({...r,rir:null}))).inferredRirSets).toBe(0)
    expect(score(past.map(r=>({...r,day:past[0].day,performedAt:past[0].performedAt}))).inferredRirSets).toBe(0)
    expect(score([...past.slice(1),{...past[0],reps:5}]).inferredRirSets).toBe(0)
  })
  it('keeps stations, snapshots, unit, side and weight conventions distinct', () => {
    const base = {equipmentId:'eq-16',loadContext:'',weightUnit:'kg',loadSnapshot:{loadContextVersion:3}}
    const prior = history([75,75,75,75],base)
    for (const override of [{gymId:'other'},{equipmentId:'eq-17'},{perSide:true},{weightUnit:'lb'},
      {mode:'dumbbell'},{loadSnapshot:{loadContextVersion:4}},{loadSnapshot:{isAssisted:true}}]) {
      const row = work('new',0,{...base,reps:9,...override})
      expect(chest([...prior,row]).inferredRirSets).toBe(0)
      expect(chest([...prior,row]).performances[0].intensity).toBeNull()
    }
    const plate = {mode:'plates',perSide:false,loadSnapshot:{barWeightKg:20,loadVerified:true,isPerSide:true}}
    const lift = (opts,weight=30) => chest([...history([20,20,20],plate), work('new',0,{...opts,weight})])
    expect(lift(plate).performances[0].intensity).toBe('较重')
    expect(lift({...plate,loadSnapshot:{...plate.loadSnapshot,isPerSide:false}}).performances[0].intensity).toBeNull()
    expect(lift({...plate,loadSnapshot:null}).performances[0].intensity).toBeNull()
    expect(lift({mode:'total'}).performances[0].intensity).toBeNull()
  })
  it('counts bodyweight, assistance, timed and distance sets without treating weight, seconds or meters as comparable reps', () => {
    const pull = (mode,weight) => get(analyze(batch(4,{mode,weight, movementId:mode==='body'?'preset:pull-up':'preset:assisted-pull-up',
      equipmentId:'station',rir:2})), '背阔肌')
    expect(pull('body',null)).toMatchObject({direct7d:4,performances:[{intensity:null}]})
    expect(pull('assisted',65).fatigue).toBe(pull('assisted',15).fatigue)
    expect(pull('assisted',15).fatigue).toBeGreaterThan(0)
    for (const [movementId,name] of [['preset:plank','腹直肌'],['preset:farmers-walk','前臂']]) {
      const load = reps => get(analyze(batch(3,{mode:'body',weight:null,movementId,reps})),name)
      expect(load(3).fatigue).toBeGreaterThan(0)
      if(movementId==='preset:plank') expect(load(3).fatigue).toBeLessThan(load(60).fatigue)
      else expect(load(3).fatigue).toBe(load(60).fatigue)
    }
  })
})

describe('replay, time and privacy', () => {
  it('tracks 7, 28 and 90 day stimuli independently, with no future data or stale exercise claims', () => {
    const rows = [0,1,8,35,100].map((d,i)=>work(i,24*d,{rir:2}))
    const m = chest(rows)
    expect(m).toMatchObject({direct7d:2,direct28d:3,direct90d:4,trends:{7:'上升',28:'上升',90:'上升'}})
    expect(m.stimulus7d).toBeLessThan(m.stimulus28d)
    expect(m.stimulus28d).toBeLessThan(m.stimulus90d)
    expect(chest([...rows].reverse())).toEqual(m)
    expect(chest([...rows,work('future',-1)])).toEqual(m)
    expect(chest(rows,24*91)).toMatchObject({state:'unknown',fatigue:0,lastTraining:null})
    expect(chest(batch(2)).trends[90]).toBe('缺对照')
  })
  it('decays through midnight, survives a 90d window change and never increases when the last set is deleted', () => {
    const sets = [...history([80,75,75,65,60]),...batch(6,{rir:0}),work('last',0)]
    let before = analyze(sets)
    for (const hours of [0,1,11.99,12,13,23,24,48,72,120,24*75,24*90]) {
      const normal = analyze(sets,hours)
      const removed = analyze(sets.slice(0,-1),hours)
      for (const m of normal.items) {
        expect(m.fatigue).toBeLessThanOrEqual(get(before,m.muscle).fatigue)
        expect(get(removed,m.muscle).fatigue).toBeLessThanOrEqual(m.fatigue)
      }
      before = normal
    }
    expect(chest(batch(6),22).fatigue).toBeCloseTo(chest(batch(6)).fatigue/2,2)
    expect(chest(batch(6),25)).toMatchObject({direct24h:0,direct48h:6,direct72h:6})
  })
  it('uses the edited date over stale timestamps, retains valid local cross-midnight times and never mutates rows', () => {
    const sets = batch(3,{day:'2026-05-07'})
    const raw = structuredClone(sets)
    expect(chest(sets)).toMatchObject({dateOnlySets:3,confidence:'low',direct24h:0,hoursTimeExact:false})
    expect(sets).toEqual(raw)
    expect(chest(batch(3,{day:'2026-05-10',timezone:'Asia/Shanghai',performedAt:'2026-05-09T16:20:00Z'})))
      .toMatchObject({hoursTimeExact:true,dateOnlySets:0,direct24h:3})
    expect(chest(batch(3,{timeAccuracy:'estimated'}))).toMatchObject({hoursTimeExact:false,estimatedTimeSets:3})
  })
  it('recalculates on a cross-device merge, edit, replay and tombstone, within each profile', () => {
    let doc = {...emptyDocument(),profiles:[{id:'a',name:'A'},{id:'b',name:'B'}]}
    const push = (row,version,deleted=false) => {
      const updated_at = new Date(noon+version*1000).toISOString()
      doc = applyRemote(doc,[{kind:'set',item_id:row.id,payload:deleted?null:{...row,updatedAt:updated_at},updated_at,deleted}]).document
    }
    const a = work('work-a',1,{rir:0}), b = work('work-b',1,{profileId:'b'})
    push(a,1); push(b,1); push(a,1)
    expect(chest(doc.sets)).toMatchObject({direct7d:1,state:'unknown'})
    const before = chest(doc.sets)
    push({...a,rir:3},2)
    expect(chest(doc.sets).fatigue).toBeLessThan(before.fatigue)
    push(a,3,true); push(a,1)
    expect(chest(doc.sets)).toMatchObject({state:'unknown',fatigue:0})
    expect(get(analyze(doc.sets,0,{profileId:'b'}))).toMatchObject({direct7d:1})
    expect(analyze(doc.sets,0,{profileId:''}).items.every(m=>m.fatigue===0)).toBe(true)
  })
  it('excludes malformed rows, respects scoped mapping overrides, and keeps uncertainty visible', () => {
    const rows = [work('x',0,{movementId:null,equipmentId:'eq-16'}),work('y',0,{weight:0}),work('z',0,{reps:0})]
    expect(analyze(rows).incompleteSets).toBe(3)
    const custom = batch(3,{movementId:'custom:own'})
    const report = analyze(custom,0,{overrides:{'custom:own':{primary:['胸大肌'],secondary:['胸大肌','肱三头肌']}}})
    expect(get(report)).toMatchObject({direct7d:3,secondary7d:0})
    expect(analyze(custom).unmappedSets).toBe(3)
    expect(chest([...batch(2),work('a',0,{setType:null})])).toMatchObject({unknownType28d:1,direct7d:3,confidence:'medium'})
    expect(chest([...batch(5,{},168),work('partial',0,{weight:null})]).state).toBe('unknown')
  })
  it('does not mix HRV metrics or devices and does not let global cues color local muscles', () => {
    const records = Array.from({length:20},(_,i)=>makeHealthRecord({profileId:'a',day:day(noon-i*24*hour),
      source:'health_connect',sourceDeviceId:'same',sourceRecordId:String(i),metricType:'RMSSD',kind:'hrv',
      normalizedValue:i<7?30:60,normalizedUnit:'ms'}))
    const read = rows => analyze([],0,{healthSummary:buildHealthBaselines(rows,{profileId:'a',today:day(noon)})})
    expect(read(records).globalCues.join()).toContain('RMSSD')
    expect(read(records).items).toEqual(analyze([]).items)
    expect(read(records.map((r,i)=>i<7?{...r,metricType:'SDNN'}:r)).globalCues).toEqual([])
    expect(read(records.map((r,i)=>i<7?{...r,sourceDeviceId:'other'}:r)).globalCues).toEqual([])
  })
  it('keeps soreness local and does not recommend progression for a painful movement', () => {
    const report=analyze(batch(3,{},120),0,{dailyRecovery:[{profileId:'a',day:day(noon),soreness:{胸大肌:3}}]})
    expect(get(report).pause).toBe(true)
    expect(get(report,'股四头肌').pause).toBe(false)
    const best = {weight:75,rir:2}
    const advice = generateTrainingAdvice({recoveryAnalysis:report,strengthProgress:[{
      sessionCount:3,latestSession:{best},recent3:[{best},{best},{best}],primaryMuscles:['胸大肌'],
    }]})
    expect(advice.items.map(a=>a.type)).not.toContain('尝试小幅增加重量')
  })
  it('does not suggest pushing harder on a low-energy day or after deliberate easy work', () => {
    const progress = (rir,energy) => {
      const recoveryAnalysis = analyze(batch(3,{},120),0,{dailyRecovery:[{profileId:'a',day:day(noon),energy}]})
      expect(get(recoveryAnalysis).state).toBe('ready')
      const best = {weight:75,rir}
      return generateTrainingAdvice({recoveryAnalysis,strengthProgress:[{
        sessionCount:3,latestSession:{best},recent3:[{best},{best},{best}],primaryMuscles:['胸大肌'],
      }]}).items.map(a=>a.type)
    }
    expect(progress(2,4)).toContain('尝试小幅增加重量')
    for (const [rir,energy] of [[4,4],[2,1],[1,1]]) {
      expect(progress(rir,energy).some(t=>t.startsWith('尝试'))).toBe(false)
    }
    const rows = [192,144,96].map((h,i)=>work(i,h,{rir:2,note:i===2?'主动减量周':''}))
    const strengthProgress = analyzeStrengthProgress(rows,{profileId:'a',today:day(noon)})
    expect(strengthProgress[0].sessionCount).toBe(3)
    expect(generateTrainingAdvice({strengthProgress,recoveryAnalysis:analyze(rows)}).items
      .some(a=>a.type.startsWith('尝试'))).toBe(false)
  })
})
