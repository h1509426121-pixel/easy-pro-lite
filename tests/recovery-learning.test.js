import { describe, expect, it } from 'vitest'
import { analyzeMuscleRecovery } from '../src/core/analyticsEngine.js'

const HOUR = 3600000
const start = Date.parse('2026-01-02T14:00:00Z')
const day = ms => new Date(ms).toISOString().slice(0,10)
function program({visits=14, short=44, long=96, shortReps=7, alter=()=>({}), owner='a'}={}) {
  let t = start
  const rows = []
  for (let visit=0; visit<visits; visit++) {
    if (visit) t += (visit%2 ? long : short) * HOUR
    for (let i=0; i<5; i++) {
      const ms=t+i*120000
      rows.push({id:owner+'-'+visit+'-'+i,profileId:owner,day:day(ms),movementId:'preset:bench-press',
        loadContext:'standard-free-weight',mode:'total',setType:'work',weight:75,
        performedAt:new Date(ms).toISOString(),timeAccuracy:'estimated',recordSource:'live',timezone:'UTC',
        reps:visit && visit%2===0 ? shortReps : 10,...alter(visit,i)})
    }
  }
  return {rows,end:t+8*60000}
}
function muscle({rows,end},name='胸大肌',extra={}) {
  return analyzeMuscleRecovery(rows,{nowMs:end,today:day(end),profileId:'a',...extra})
    .items.find(i=>i.muscle===name)
}

describe('time-ordered recovery calibration',()=>{
  it('compares next-session performance at different intervals and validates in two later periods without requiring RIR',()=>{
    const m=muscle(program())
    expect(m.personalization).toMatchObject({applied:true,direction:'longer',samples:12,validationDays:6})
    expect(m.personalization.validationErrors).toBeLessThan(m.personalization.baselineErrors)
    expect(m.lastTraining.calibration).toBeGreaterThan(1)
    expect(m.lastSession).toMatchObject({direct:5,secondary:0})
    expect(m.evidence.join()).not.toContain('半衰期')
    expect(muscle(program(),'肱三头肌').personalization.applied).toBe(false)
    expect(muscle(program(),'肱三头肌').lastSession).toMatchObject({direct:0,secondary:5})
    const fast=muscle(program({short:35,shortReps:10}))
    expect(fast.personalization).toMatchObject({applied:true,direction:'shorter'})
    expect(fast.lastTraining.calibration).toBeLessThan(1)
  })
  it('remains neutral with too few sessions, similar intervals, or a failed validation block',()=>{
    for (const options of [{visits:13},{short:96},{short:44,shortReps:10},
      {alter:v=>v===8?{reps:10}:{}},{alter:v=>v>=10?{reps:10}:{}}]) {
      expect(muscle(program(options)).lastTraining.calibration).toBe(1)
    }
  })
  it('withdraws an adjustment when a later block no longer supports it',()=>{
    const p=program({visits:16,alter:v=>v===14 ? {reps:10} : {}})
    expect(muscle({...p,rows:p.rows.slice(0,-5)}).personalization.applied).toBe(true)
    expect(muscle(p).personalization.applied).toBe(false)
  })
  it('keeps unrelated pain local and excludes affected intervals for this person',()=>{
    const p=program()
    const withFeedback = changes=>muscle(p,'胸大肌',{dailyRecovery:[
      {profileId:'a',day:p.rows[40].day,...changes},
    ]}).personalization.applied
    expect(withFeedback({jointPain:[{joint:'膝关节',score:7}],soreness:{腿:3}})).toBe(true)
    expect(withFeedback({jointPain:[{joint:'肩关节',score:7}]})).toBe(false)
    expect(withFeedback({soreness:{胸:3}})).toBe(false)
    expect(withFeedback({soreness:{胸大肌:3}})).toBe(false)
    expect(withFeedback({tags:['感冒/生病']})).toBe(false)
    expect(withFeedback({profileId:'b',tags:['感冒/生病']})).toBe(true)
  })
  it('cannot change an earlier session using an incomplete set from later on the same day',()=>{
    const p=program()
    for (const row of p.rows) {
      const ms=Date.parse(row.performedAt)+(row.id.startsWith('a-13-') ? -73 : 10)*HOUR
      Object.assign(row,{day:day(ms),performedAt:new Date(ms).toISOString()})
    }
    p.end-=63*HOUR
    expect(p.rows.at(-1).day).toBe(p.rows.at(-6).day)
    const control=muscle(p)
    expect(control.lastTraining.calibration).toBe(1)
    p.rows.push({...p.rows.at(-1),id:'late',weight:null,performedAt:new Date(p.end-HOUR).toISOString()})
    expect(muscle(p).fatigue).toBe(control.fatigue)
    expect(muscle(p).personalization).toEqual(control.personalization)
    const before=muscle(p)
    p.rows.push({...p.rows.at(-1),id:'future',movementId:null,performedAt:new Date(p.end+HOUR/2).toISOString()})
    expect(muscle(p)).toEqual(before)
  })
  it.each([24,72,168])('does not treat lighter workouts after %i hours as evidence for slower recovery',gap=>{
    const p=program({visits:6,short:gap,long:gap,alter:v=> v===3 || v===4 ? {weight:60} : {reps:10}})
    const light=muscle({...p,rows:p.rows.slice(0,-5)})
    expect(light.performances[0].trend).toContain('减量')
    expect(light.localDecliningMovements).toEqual([])
    expect(light.lastTraining.calibration).toBe(1)
    expect(muscle(p).lastTraining.calibration).toBe(1)
  })
  it('excludes deliberate deloads, changed stations and effort, missing clock times, ambiguous conditions and changed volume',()=>{
    for (const change of [{weight:60},{equipmentId:'elsewhere'},{note:'主动减量周'},{rir:4},{rir:1},
      {timeAccuracy:'unknown',performedAt:null},{mode:'plates'}]) {
      const {personalization}=muscle(program({alter:v=>v>0 && v%2===0 ? change : {}}))
      expect(personalization.applied).toBe(false)
    }
    const tagged=program({alter:v=>v>0 && v%2===0 ? {setType:null} : {}})
    expect(muscle(tagged).personalization).toEqual(muscle(program()).personalization)
    const p=program()
    p.rows=p.rows.filter(r=> Number(r.id.split('-')[1])%2 || r.id.endsWith('-0'))
    expect(muscle(p).personalization.applied).toBe(false)
    const deload=muscle(program({alter:v=>v===13?{weight:55,note:'主动减量'}:{}}))
    expect(deload.lastTraining.calibration).toBe(1)
    expect(deload.personalization.reason).toMatch(/减量|负荷|重量/)
    expect(deload.localDecliningMovements).toEqual([])
  })
  it('does not train on the current session, future observations, another person, or duplicate IDs',()=>{
    const p=program()
    const later=program({visits:21})
    const observed=muscle(p)
    expect(muscle({...p,rows:[...p.rows,...later.rows,...program({owner:'b'}).rows].reverse()})).toEqual(observed)
    expect(muscle(program({alter:v=>v===13 ? {reps:8} : {}})).personalization).toEqual(observed.personalization)
    const first=muscle({...p,rows:p.rows.slice(0,-4)})
    expect(first.personalization).toEqual(observed.personalization)
    expect(muscle({...p,rows:p.rows.slice(0,-5)}).personalization.applied).toBe(false)
    for(const hours of [6,24,72,144,2160]) {
      const now={...p,end:p.end+hours*HOUR}
      expect(muscle(now).fatigue).toBeLessThanOrEqual(observed.fatigue)
      expect(muscle({...now,rows:p.rows.slice(0,-1)}).fatigue).toBeLessThanOrEqual(muscle(now).fatigue)
    }
  })
  it('counts only estimated work in the last local session across midnight, keeping recorded warmup',()=>{
    const p=program({visits:2})
    const times=[0,1,2,3,4].map(i=>Date.parse('2026-01-10T23:54:00Z')+i*180000)
    p.rows.slice(-5).forEach((r,i)=>Object.assign(r,{performedAt:new Date(times[i]).toISOString(),day:day(times[i])}))
    p.rows.at(-1).setType='warmup'
    p.end=times.at(-1)
    expect(muscle(p).lastSession).toMatchObject({direct:4,secondary:0})
    expect(muscle(p).warmup28d).toBe(1)
  })
})
