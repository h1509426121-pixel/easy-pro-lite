import {afterEach,describe,it,expect,vi} from 'vitest'
import {loadProfileHealthBundle,loadProfileRecoveryBundle,putHealthBatch,listHealthRecords,resetMemoryHealthStore,saveDailyRecovery,listDailyRecovery,deleteHealthImportSource} from '../src/core/healthStore.js'
afterEach(()=>{vi.unstubAllGlobals();resetMemoryHealthStore()})
describe('round 4: real storage outcomes',()=>{
 it('does not silently fall back to memory when IndexedDB open fails',async()=>{
   vi.stubGlobal('indexedDB',{open(){throw new Error('disk denied')}})
   await expect(loadProfileHealthBundle('a')).rejects.toThrow('disk denied')
   await expect(loadProfileRecoveryBundle('a','2026-12-29')).rejects.toThrow('disk denied')
   await expect(putHealthBatch('a',[{id:'a1',profileId:'a'}])).rejects.toThrow('disk denied')
   await expect(saveDailyRecovery('a','2026-12-29',{localDiscomfort:{胸大肌:true}})).rejects.toThrow('disk denied')
 })
 it('does not report durable writes when a browser lacks IndexedDB',async()=>{
   vi.stubGlobal('document',{})
   vi.stubGlobal('indexedDB',undefined)
   await expect(putHealthBatch('a',[{id:'a1',profileId:'a'}])).rejects.toThrow()
 })
 it('a failed repeated file rollback cannot overwrite or remove previous imported records',async()=>{
   const first={id:'a1',profileId:'a',sourceId:'original',day:'2026-12-29',normalizedValue:70}
   await putHealthBatch('a',[first])
   const attempt=[{...first,sourceId:'attempt',normalizedValue:77},{...first,id:'a2',sourceId:'attempt'}]
   expect(await putHealthBatch('a',attempt,{preserveExisting:true})).toMatchObject({written:1,duplicate:1})
   await deleteHealthImportSource('a','attempt')
   expect(await listHealthRecords('a')).toEqual([first])
   expect(await listHealthRecords('b')).toEqual([])
 })
 it('keeps optional local discomfort private and reversible without overwriting the other feedback',async()=>{
   await saveDailyRecovery('a','2026-12-29',{tags:['感冒/生病'],energy:2})
   await saveDailyRecovery('a','2026-12-29',{localDiscomfort:{胸大肌:true}})
   expect((await listDailyRecovery('a'))[0]).toMatchObject({tags:['感冒/生病'],energy:2,localDiscomfort:{胸大肌:true}})
   await saveDailyRecovery('a','2026-12-29',{localDiscomfort:{}})
   expect((await listDailyRecovery('a'))[0]).toMatchObject({tags:['感冒/生病'],localDiscomfort:{}})
   expect(await listDailyRecovery('b')).toEqual([])
 })
})

it('concurrent updates to the same daily feedback do not erase illness or earlier measurements',async()=>{
 const day='2026-12-29'
 await Promise.all([
  saveDailyRecovery('a',day,{tags:['感冒/生病']}),
  saveDailyRecovery('a',day,{energy:2})
 ])
 expect((await listDailyRecovery('a'))[0]).toMatchObject({tags:['感冒/生病'],energy:2})
})

it('recovery reads only recent cue records, without changing full backup/export or cross-profile isolation',async()=>{
 const today='2026-12-29', rows=[
  {id:'sleep-in',profileId:'a',kind:'sleep',day:'2026-11-25'},
  {id:'sleep-old',profileId:'a',kind:'sleep',day:'2026-11-24'},
  {id:'hrv',profileId:'a',kind:'hrv',day:today},
  {id:'rhr',profileId:'a',kind:'resting_heart_rate',day:today},
  {id:'future',profileId:'a',kind:'sleep',day:'2026-12-30'},
  {id:'hr',profileId:'a',kind:'heart_rate',day:today},
  {id:'steps',profileId:'a',kind:'steps',day:today},
  {id:'other',profileId:'b',kind:'sleep',day:today},
 ]
 await putHealthBatch('a',rows)
 await putHealthBatch('b',rows)
 await saveDailyRecovery('a',today,{tags:['感冒/生病']})
 const bundle=await loadProfileRecoveryBundle('a',today)
 expect(bundle.records.map(r=>r.id).sort()).toEqual(['hrv','rhr','sleep-in'])
 expect(bundle.recovery[0].tags).toEqual(['感冒/生病'])
 expect((await loadProfileRecoveryBundle('b',today)).records.map(r=>r.id)).toEqual(['other'])
 expect((await loadProfileHealthBundle('a')).records).toHaveLength(7)
})

it('focused recovery loading preserves exact health cues with multiple HRV types, duplicate sources and old samples',async()=>{
 const today='2026-12-29',profileId='a',sets=[]
 const rows=[]
 for(let i=0;i<50;i++){
   const day=new Date(Date.UTC(2026,11,29-i)).toISOString().slice(0,10)
   for(const [kind,metricType,normalizedValue] of [
     ['sleep','',i<7?300:480],['resting_heart_rate','',i<7?78:68],
     ['hrv','RMSSD',i<7?40:60],['hrv','SDNN',73],['steps','',6000],
   ]) rows.push({id:kind+metricType+day,profileId,kind,metricType,day,normalizedValue,
      dataSource:'mi_fitness_csv',source:'mi_fitness_csv',sourceDeviceId:'watch',
      granularity:'daily',qualityFlags:[]})
 }
 await putHealthBatch(profileId,rows)
 const options={profileId,today,days:28}
 const {buildHealthBaselines}=await import('../src/core/healthDataSchema.js')
 const {analyzeMuscleRecovery}=await import('../src/core/analyticsEngine.js')
 const cueReport=records=>{
    const baseline=buildHealthBaselines(records,options)
    return analyzeMuscleRecovery(sets,{profileId,today,nowMs:Date.parse(today+'T12:00:00Z'),healthSummary:{
      hrvByType:baseline.hrvByType,sleepDeltaMinutes:baseline.sleepDeltaMinutes,rhrDeltaBpm:baseline.restingHeartRate.delta7VsBaseline,
    }})
 }
 const full=cueReport((await loadProfileHealthBundle(profileId)).records)
 const focused=cueReport((await loadProfileRecoveryBundle(profileId,today)).records)
 expect(full.globalCues.length).toBeGreaterThan(0)
 expect(focused).toEqual(full)
})

it('body and action analysis read only needed kinds with exact result and profile isolation',async()=>{
 const profileId='a',today='2026-12-29'
 const records=[
  {id:'1',profileId,kind:'weight',day:'2026-12-28',normalizedValue:72,qualityFlags:[]},
  {id:'2',profileId,kind:'body_comp',day:today,normalizedValue:73,meta:{bodyFatRate:19},qualityFlags:[]},
  {id:'3',profileId,kind:'heart_rate',day:today,normalizedValue:65,qualityFlags:[]},
  {id:'4',profileId,kind:'sleep',day:today,normalizedValue:480,qualityFlags:[]},
  {id:'5',profileId:'b',kind:'weight',day:today,normalizedValue:99,qualityFlags:[]},
 ]
 await putHealthBatch('a',records);await putHealthBatch('b',records)
 const {loadProfileAnalysisBundle,hasProfileHistoricalInputs}=await import('../src/core/healthStore.js')
 expect(await hasProfileHistoricalInputs('a')).toBe(true)
 expect(await hasProfileHistoricalInputs('c')).toBe(false)
 const {analyzeBodyTrends}=await import('../src/core/analyticsEngine.js')
 const all=await loadProfileHealthBundle(profileId)
 const body=await loadProfileAnalysisBundle(profileId,'body')
 const strength=await loadProfileAnalysisBundle(profileId,'strength')
 expect(body.records.map(r=>r.id)).toEqual(['1','2'])
 expect(strength.records.map(r=>r.id)).toEqual(['1','2','4'])
 expect((await loadProfileAnalysisBundle('b','body')).records.map(r=>r.id)).toEqual(['5'])
 expect(analyzeBodyTrends([],{profileId,today,healthRecords:body.records})).toEqual(analyzeBodyTrends([],{profileId,today,healthRecords:all.records}))
 expect((await loadProfileAnalysisBundle('a','history')).records).toEqual(all.records)
})
