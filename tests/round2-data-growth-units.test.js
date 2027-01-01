import {it,expect} from 'vitest'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {growthSummary} from '../src/core/growth.js'
import GrowthList,{recentGrowth} from '../src/components/GrowthList.jsx'
const today='2027-01-01'
const row=(id,day,weight,weightUnit,extra={})=>({id,day,weight,weightUnit,profileId:'p',movementId:'preset:bench-press',equipmentId:'eq-29',mode:'plates',reps:10,perSide:false,...extra})
const earlier='2026-12-30',later='2026-12-31'
it('keeps the kg calculation and its historical row unchanged',()=>{
 const rows=[row('ka',earlier,40,undefined),row('kb',later,42.5,'kg')]
 expect(recentGrowth(rows,today)).toEqual(growthSummary(rows,{start:'2026-12-03',end:today}))
})
it('does not fabricate a gain from two single-day readings in different units',()=>{
 const rows=[row('ka',earlier,40,'kg'),row('lb',later,50,'lb')]
 expect(recentGrowth(rows,today)).toEqual([])
})
it('keeps legitimate records in each unit with the exact source set, raw delta and unit',()=>{
 const rows=[row('ka',earlier,40,undefined),row('la',earlier,80,'lb'),row('ja',earlier,60,'jin'),row('lb',later,82.5,'lb'),row('kb',later,41,'kg'),row('jb',later,61,'jin')]
 const snapshot=JSON.stringify(rows),progress=recentGrowth(rows,today)
 expect(progress.map(x=>[x.set.id,x.delta,x.unit]).sort()).toEqual([['jb',1,' 斤/侧'],['kb',1,' kg/侧'],['lb',2.5,' lb/侧']])
 expect(progress.every(x=>rows.includes(x.set))).toBe(true)
 expect(JSON.stringify(rows)).toBe(snapshot)
})
it('same-rep gains in separate lb and kg streams have distinguishable rows',()=>{
 const rows=[row('k0',earlier,20,'kg'),row('l0',earlier,20,'lb'),row('k1',later,20,'kg',{reps:12}),row('l1',later,20,'lb',{reps:13})]
 const progress=recentGrowth(rows,today)
 expect(progress.map(p=>[p.set.id,p.delta,p.unit]).sort()).toEqual([['k1',2,' 次'],['l1',3,' 次']])
 const html=renderToStaticMarkup(h(GrowthList,{entries:progress,today,movements:[]}))
 expect(html).toContain('kg');expect(html).toContain('lb')
})
