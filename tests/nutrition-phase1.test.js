import { describe,it,expect,beforeEach } from 'vitest'
import {getLogicalDate,resolveDayType} from '../src/core/nutritionDate.js'
import {newNutritionLog,materializeNutrition,validateNutritionPatch,applyNutritionOperation,scopeKey} from '../src/core/nutritionSchema.js'
import {createNutritionStore} from '../src/core/nutritionStore.js'
import {exportNutritionBackup,parseNutritionBackup} from '../src/core/nutritionBackup.js'
import {createNutritionSync} from '../src/core/nutritionSync.js'
const day='2027-01-02', a={profileId:'he',ownerId:'owner-a'}, b={profileId:'yu',ownerId:'owner-b'}, guest={profileId:'he'}
const op=(id,patch={},waterDelta=0)=>({id,date:day,patch,waterDelta,updatedAt:100+Number(id.replace(/\D/g,''))})
describe('nutrition logical dates',()=>{
 it('rolls at local 04:00 including new year',()=>{
 expect(getLogicalDate(new Date(2027,0,1,3,59))).toBe('2026-12-31')
 expect(getLogicalDate(new Date(2027,0,1,4))).toBe('2027-01-01')
 expect(getLogicalDate(new Date(2027,0,3,1,30))).toBe(day)
 })
 it('actual complete training overrides empty plan without overwriting manual selection',()=>{
 const doc={profiles:[{id:'he'}],plans:[],sets:[{profileId:'he',day,mode:'body',reps:10,weight:null}],sports:[]}
 expect(resolveDayType(doc,{},'he',day)).toBe('training')
 expect(materializeNutrition(day,{dayType:'rest',dayTypeManualOverride:true},'training').dayType).toBe('rest')
 expect(materializeNutrition(day,{},'training').dayType).toBe('training')
 })
})
describe('nutrition store',()=>{
 let store
 beforeEach(()=>{store=createNutritionStore({memory:true})})
 it('only whitelists real fields and values',()=>{
 expect(()=>validateNutritionPatch({'meals.breakfast':'invalid'})).toThrow()
 expect(()=>validateNutritionPatch({profileId:'yu'})).toThrow()
 expect(()=>validateNutritionPatch({'supplements.wheyScoops':3})).toThrow()
 expect(()=>validateNutritionPatch({waterMl:-500})).toThrow()
 expect(newNutritionLog(day).waterMl).toBe(0)
 })
 it('keeps same-date profiles and guest identity separate',async()=>{
 await store.edit(a,op('1',{'meals.breakfast':'standard'}))
 expect((await store.read(a,day)).fields['meals.breakfast']).toBe('standard')
 expect((await store.read(b,day)).fields).toEqual({})
 expect((await store.read(guest,day)).fields).toEqual({})
 expect(scopeKey(guest)).not.toBe(scopeKey(a))
 })
 it('unrelated patches and repeated water operations are atomic and idempotent',async()=>{
 await Promise.all([store.edit(a,op('1',{'meals.breakfast':'standard'})),store.edit(a,op('2',{'supplements.creatine':true})),store.edit(a,op('3',{},500)),store.edit(a,op('4',{},500))])
 await store.edit(a,op('3',{},500))
 const r=(await store.read(a,day)).fields
 expect(r).toMatchObject({'meals.breakfast':'standard','supplements.creatine':true,waterMl:1000})
 await store.edit(a,op('5',{},-500))
 expect((await store.read(a,day)).fields.waterMl).toBe(500)
 })
 it('recording magnesium never marks thawing done',async()=>{
 await store.edit(guest,op('1',{'supplements.magnesium':true}))
 expect(materializeNutrition(day,(await store.read(guest,day)).fields).thawedNextMeat).toBe(false)
 })
 it('backup verifies scope and merge does not overwrite existing days',async()=>{
 await store.edit(a,op('1',{'meals.breakfast':'standard'}))
 const text=await exportNutritionBackup(store,a)
 const parsed=await parseNutritionBackup(text,a)
 await expect(parseNutritionBackup(text,b)).rejects.toThrow()
 await expect(parseNutritionBackup(text.replace('standard','skipped'),a)).rejects.toThrow()
 await store.edit(a,op('2',{'meals.breakfast':'light_carb'}))
 const result=await store.restoreMissing(a,parsed.rows)
 expect(result).toBe(0)
 expect((await store.read(a,day)).fields['meals.breakfast']).toBe('light_carb')
 })
 it('pull and pending edits converge without losing unrelated fields',async()=>{
 await store.edit(a,op('1',{'supplements.creatine':true},500))
 await store.acceptRemote(a,[{date:day,fields:{'meals.breakfast':'standard',waterMl:500},revision:'1',updatedAt:200}], '1')
 expect((await store.read(a,day)).fields).toMatchObject({'meals.breakfast':'standard','supplements.creatine':true,waterMl:1000})
 await store.acceptRemote(a,[{date:day,fields:{'meals.breakfast':'standard','supplements.creatine':true,waterMl:1000},revision:'2',updatedAt:300}], '2',['1'])
 expect((await store.read(a,day)).fields.waterMl).toBe(1000)
 expect(await store.pending(a)).toEqual([])
 })
 it('sync only with consent, retries same op and ignores stale identities',async()=>{
 await store.edit(a,op('1',{'meals.breakfast':'standard'}))
 let pushes=0,active=true,failed=true,fields={},revision=0
 const api={localIdentity:()=>a.ownerId,pullNutrition:async()=>({owner_id:a.ownerId,profile_id:a.profileId,next:String(revision),rows:revision?[{date:day,fields,revision:String(revision),updatedAt:300}]:[]}),pushNutrition:async operation=>{pushes++;if(failed){failed=false;throw Error('network')}fields=applyNutritionOperation(fields,operation);revision++;return {owner_id:a.ownerId,profile_id:a.profileId,operation_id:operation.id,row:{date:day,fields,revision:String(revision),updatedAt:300}}}}
 const sync=createNutritionSync({store,scope:a,api,isActive:()=>active})
 expect(await sync.run()).toBe('disabled');expect(pushes).toBe(0)
 await store.setEnabled(a,true)
 await expect(sync.run()).rejects.toThrow('network')
 expect((await store.pending(a))[0].id).toBe('1')
 expect(await sync.run()).toBe('synced');expect(pushes).toBe(2)
 active=false;expect(await sync.run()).toBe('disabled')
 })
})
it('refuses duplicate operation IDs with modified contents and invalid restore timestamps',async()=>{
 const store=createNutritionStore({memory:true})
 await store.edit(guest,op('9',{},500))
 await expect(store.edit(guest,op('9',{},1000))).rejects.toThrow()
 expect((await store.read(guest,day)).fields.waterMl).toBe(500)
 await expect(store.restoreMissing(guest,[{date:'2027-01-03',fields:{waterMl:500},updatedAt:-1}])).rejects.toThrow()
})
