import {it,expect} from 'vitest'
import {revisedWeeks} from '../src/core/weekRevision.js'
import {emptyDocument,makeScheme} from '../src/core/schema.js'
import {dayPlan} from '../src/core/plans.js'

function pair() {
  const profiles=[{name:'One',id:'a'},{name:'Two',id:'b'}]
  const days=Object.fromEntries(Array.from({length:7},(_,i)=>[i+1,{title:'test',isFreeDay:i!==0,moves:i?[]:[{id:'preset:lat-pulldown',name:'高位下拉',target:'3 组 × 10 次'}]}]))
  const plans=profiles.map(p=>({...makeScheme({name:'old',days:structuredClone(days),profileId:p.id,active:true}),weekStart:'2026-12-21'}))
  const updates=plans.map(p=>({old:p.id,profile:p.profileId,next:'next'+p.profileId,days,prior:Object.values(days).map(d=>d.moves.map(m=>[m.name,m.target]))}))
  return {doc:{...emptyDocument(),profiles,plans,sets:[{day:'2026-12-26',profileId:'b',id:'old-row'}]},resolve:async()=>updates}
}
it('never changes a different pair or early dates',async()=>{
  const {doc,resolve}=pair()
  expect(await revisedWeeks(doc,'2026-12-28')).toBe(doc)
  expect(await revisedWeeks(doc,'2026-12-27',resolve)).toBe(doc)
})
it('keeps both schedules in history and preserves a later user choice',async()=>{
  const {doc,resolve}=pair()
  const next=await revisedWeeks(doc,'2026-12-28',resolve)
  expect(next.plans).toHaveLength(4)
  expect(next.sets).toBe(doc.sets)
  expect(next.plans.filter(p=>p.active)).toHaveLength(2)
  expect(dayPlan(next,'a','2026-12-21').scheme.name).toBe('old')
  expect(dayPlan(next,'a','2026-12-28').scheme.name).toBe('One · 每周四练')
  next.plans.forEach(p=>{p.active=!p.active})
  expect(await revisedWeeks(next,'2026-12-29',resolve)).toBe(next)
})
it('respects edits and applies only the unchanged profile',async()=>{
  const {doc,resolve}=pair()
  doc.plans[0].days[1].moves[0].target='1 组 × 5 次'
  const next=await revisedWeeks(doc,'2026-12-28',resolve)
  expect(next.plans).toHaveLength(3)
  expect(next.plans[0]).toBe(doc.plans[0])
  expect(next.plans[2].profileId).toBe('b')
})