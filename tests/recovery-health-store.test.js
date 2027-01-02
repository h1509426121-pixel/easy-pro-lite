import {afterEach,describe,it,expect,vi} from 'vitest'
import {loadProfileHealthBundle,putHealthBatch,listHealthRecords,resetMemoryHealthStore,saveDailyRecovery,listDailyRecovery,deleteHealthImportSource} from '../src/core/healthStore.js'
afterEach(()=>{vi.unstubAllGlobals();resetMemoryHealthStore()})
describe('round 4: real storage outcomes',()=>{
 it('does not silently fall back to memory when IndexedDB open fails',async()=>{
   vi.stubGlobal('indexedDB',{open(){throw new Error('disk denied')}})
   await expect(loadProfileHealthBundle('a')).rejects.toThrow('disk denied')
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
