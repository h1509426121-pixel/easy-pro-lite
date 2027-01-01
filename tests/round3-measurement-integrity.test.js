import { describe,it,expect,vi } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { growthDelta,growthSummary,growthKey,movementSeries } from '../src/core/growth.js'
import { alignedGain } from '../src/core/trainingFeedback.js'
import { quickRepeatDraft,compareToAligned } from '../src/core/setReference.js'
import { StoreProvider } from '../src/state/StoreContext.jsx'
import { saveDocument } from '../src/core/store.js'
import { newDeviceDocument } from '../src/core/schema.js'
import DataSheets from '../src/components/DataSheets.jsx'

const movementId='preset:bench-press', day='2026-12-25'
const row=(id,d,weight,reps=10,extra={})=>({id,day:d,profileId:'p',movementId,equipmentId:'eq-29',mode:'plates',weight,reps,perSide:false,...extra})
const yesterday='2026-12-24'
const earlier='2026-12-23'
const tomorrow='2026-12-26'
const args={profileId:'p',movementId,mode:'plates',equipmentId:'eq-29'}
describe('actual measurement integrity',()=>{
 it('core growth and instant feedback never compare raw kg with lb or jin',()=>{
  const old=row('old',yesterday,40,10,{weightUnit:'kg'})
  const next=row('new',day,50,10,{weightUnit:'lb'})
  expect(growthKey(old)).not.toBe(growthKey(next))
  expect(growthDelta(next,[old])).toBeNull()
  expect(growthSummary([old,next],{start:earlier,end:day})).toEqual([])
  expect(alignedGain(next,{aligned:old,exact:true})).toBe('')
 })
 it('same unit lb and jin generate true changes and display their own units, including legacy kg',()=>{
  const rows=[row('k0',earlier,40),row('k1',day,41,10,{weightUnit:'kg'}),
    row('l0',earlier,80,10,{weightUnit:'lb'}),row('l1',day,82.5,10,{weightUnit:'lb'}),
    row('j0',earlier,60,10,{weightUnit:'jin'}),row('j1',day,61,10,{weightUnit:'jin'})]
  const before=JSON.stringify(rows)
  expect(growthSummary(rows,{start:earlier,end:day}).map(x=>[x.set.id,x.delta,x.unit]).sort()).toEqual([['j1',1,' 斤/侧'],['k1',1,' kg/侧'],['l1',2.5,' lb/侧']])
  expect(alignedGain(rows[3],{aligned:rows[2],exact:true})).toBe('+2.5 lb/侧')
  expect(JSON.stringify(rows)).toBe(before)
 })
 it('a legitimate new kg record is not suppressed by an older lb record',()=>{
  const kg=row('kg',earlier,40,10,{weightUnit:'kg'}),lb=row('lb',yesterday,100,10,{weightUnit:'lb'}),next=row('now',day,42,10,{weightUnit:'kg'})
  expect(growthDelta(next,[kg,lb])).toMatchObject({delta:2,unit:' kg/侧',from:40,to:42})
 })
 it('one-tap repeat never copies raw pounds into a new kilogram record',()=>{
  const kg=row('kg',day,42,10),lb=row('lb',day,112.75,10,{weightUnit:'lb'})
  const doc={profiles:[{id:'p'}],sets:[kg,lb]}
  expect(quickRepeatDraft(doc,{...args,day})).toBeNull()
  expect(compareToAligned(lb,{weight:50,reps:10,weightUnit:'kg'})).toBeNull()
  expect(compareToAligned(lb,{weight:115,reps:10,weightUnit:'lb'})).toEqual({weight:2.25,reps:0})
  expect(quickRepeatDraft({...doc,sets:[kg]},{...args,day})).toMatchObject({weight:42,reps:10})
 })
 it('incomplete records cannot replace a verified daily maximum; retained isolated as uncertain',()=>{
  const rows=[row('valid',yesterday,41,10),row('incomplete',yesterday,999,null),row('later-missing',day,80,null)]
  const points=movementSeries(rows,{...args,end:day})
  expect(points.map(x=>x.setId)).toEqual(['valid','later-missing'])
  expect(points[1]).toMatchObject({uncertain:true,value:80})
 })
 it('impossible or future records do not participate in derived comparisons',()=>{
  const rows=[row('old',earlier,40),row('bad','2026-11-31',900),row('next',tomorrow,999),row('now',day,42)]
  expect(growthSummary(rows,{start:earlier,end:day}).map(x=>x.set.id)).toEqual(['now'])
  expect(movementSeries(rows,{...args,end:day}).map(x=>x.setId)).toEqual(['old','now'])
 })
 it('ordinary visible trend is through today and uncertain outliers remain available outside the verified axis',()=>{
  vi.useFakeTimers()
  try{
   vi.setSystemTime(new Date(2026,11,25,12))
   const doc=newDeviceDocument(),profileId=doc.profiles[0].id
   const rows=[row('old',earlier,40),row('pending',yesterday,777,10,{note:'估计'}),row('today',day,42),row('future',tomorrow,999)]
   doc.sets=rows.map(s=>({...s,profileId}))
   const before=JSON.stringify(doc.sets)
   const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)}
   saveDocument(storage,doc)
   const markup=renderToStaticMarkup(h(StoreProvider,{storage},h(DataSheets,{layers:{isOpen:key=>key==='chart'},chart:{set:doc.sets[2]}})))
   const svg=markup.match(/<svg[^>]*class="chart"[^>]*>.*?<\/svg>/s)?.[0]
   expect(svg).toBeTruthy()
   expect(svg).not.toContain('999')
   expect(svg).not.toContain('777')
   expect(markup).toContain('777')
   expect(markup).toContain('待核对记录')
   expect(JSON.stringify(doc.sets)).toBe(before)
  }finally{vi.useRealTimers()}
 })
})
