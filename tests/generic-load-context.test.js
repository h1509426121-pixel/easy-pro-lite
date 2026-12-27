import { describe, expect, it } from 'vitest'
import { growthDelta, growthEligible, growthKey, movementSeries } from '../src/core/growth.js'
import { setReference, fallbackReference, preferredMode } from '../src/core/setReference.js'
import { makeSet, patchSet, exportBackup, importBackup, newDeviceDocument, withSet } from '../src/core/schema.js'
import { alignedGain } from '../src/core/trainingFeedback.js'
import { prefillFor } from '../src/components/SetSheet.jsx'

const base = { profileId:'p1', movementId:'preset:dumbbell-bench-press', equipmentId:'', mode:'dumbbell', perSide:false, weight:20, reps:10, note:'' }
const set=(id,day,extra={})=>({...base, id, day, ...extra})
const ctx=(extra={})=>({...base,day:'2026-12-26',generic:true,...extra})
const free='standard-free-weight'
const machine='machine:红色推胸'
const unknown=ctx({movementId:'preset:machine-chest-press',mode:'total'})

describe('通用记录：负荷口径明确且不推测未知旧组',()=>{
  it('明确自由重量可计算进步，但旧无标识和不同器械不得混入',()=>{
    const a=set('a','2026-12-20',{loadContext:free})
    const b=set('b','2026-12-26',{loadContext:free,weight:22.5})
    expect(growthEligible(a)).toBe(true)
    expect(growthEligible({...a,loadContext:undefined})).toBe(false)
    expect(growthEligible({...a,movementId:'preset:machine-chest-press',mode:'total'})).toBe(false)
    expect(growthDelta(b,[a,{...a,id:'other',loadContext:'machine:另一台',weight:50}]).delta).toBe(2.5)
    expect(alignedGain({...b,reps:11},{aligned:a,exact:true})).toBe('+2.5 kg/只')
  })
  it('机型无标识时不借另一台已知或未知器械的重量，过去和同日记录不假定同机',()=>{
    const rows=[set('a','2026-12-20',{...unknown,day:'2026-12-20',generic:undefined,weight:55}),set('b','2026-12-26',{...unknown,generic:undefined,weight:70})]
    const ref=setReference(rows,unknown)
    expect(ref.ordinal).toBe(2)
    expect(ref.aligned).toBeNull()
    expect(prefillFor(ref,false).weight).toBe('')
    expect(fallbackReference(rows,unknown)).toBeNull()
    expect(preferredMode(rows,unknown)).toBe('')
  })
  it('明确自选机器标签才能对齐，隔离另一台机器/未标识旧记录/其他人',()=>{
    const baseMachine={movementId:unknown.movementId,mode:'total',loadContext:machine}
    const a=set('a','2026-12-20',baseMachine)
    const b=set('b','2026-12-25',{...baseMachine,loadContext:'machine:另一台',weight:99})
    const old=set('old','2026-12-25',{...baseMachine,loadContext:undefined,weight:50})
    const other=set('other','2026-12-25',{...baseMachine,profileId:'p2',weight:50})
    const c=set('c','2026-12-26',{...baseMachine,weight:25})
    expect(setReference([a,b,old,other],ctx(baseMachine)).aligned?.id).toBe('a')
    expect(growthDelta(c,[a,b,old,other])?.delta).toBe(5)
    expect(growthKey(a)).not.toBe(growthKey(b))
    expect(movementSeries([a,b,old,c],{profileId:'p1',movementId:a.movementId,mode:'total',equipmentId:'',loadContext:machine}).map(x=>x.setId)).toEqual(['a','c'])
  })
  it('新字段选填并经现有备份往返、编辑保留，不标历史组仍没有字段',()=>{
    const d=newDeviceDocument(),p=d.profiles[0].id
    const a=makeSet({...base,profileId:p,day:'2026-12-20'}),b=makeSet({...base,profileId:p,day:'2026-12-26',loadContext:free,planSlotId:'["a",1,"b"]'})
    expect(a).not.toHaveProperty('loadContext')
    expect(b.loadContext).toBe(free)
    expect(b.planSlotId).toBe('["a",1,"b"]')
    const modified=patchSet(withSet(withSet(d,a),b),b.id,{weight:22})
    const restored=importBackup(exportBackup(modified))
    expect(restored.sets.find(x=>x.id===b.id)).toMatchObject({loadContext:free,planSlotId:b.planSlotId,weight:22})
    expect(restored.sets.find(x=>x.id===a.id)).not.toHaveProperty('loadContext')
  })
})

it('动作历史给出每个可比口径的最近记录，不依赖刷新纪录', async()=>{
  const { movementHistoryGroups } = await import('../src/core/growth.js')
  const a=set('a','2026-12-20',{loadContext:free}),b=set('b','2026-12-25',{loadContext:free,weight:10})
  const m=set('m','2026-12-23',{loadContext:'machine:甲',mode:'total',movementId:'preset:machine-chest-press'})
  const other=set('other','2026-12-26',{profileId:'p2',loadContext:free})
  const unknown=set('unknown','2026-12-24',{loadContext:undefined,mode:'total',movementId:'preset:machine-chest-press'})
  const groups=movementHistoryGroups([a,b,m,other,unknown],'p1','2026-12-26')
  expect(groups.map(x=>x.id)).toEqual(['b','unknown','m'])
})

it.each(['待补','待核','待确认','估计','回忆','回忆为'])('explicit uncertainty %s is never a repeat, comparison, verified progress or a new record', async note=>{
  const { quickRepeatDraft, compareToAligned }=await import('../src/core/setReference.js')
  const { growthSummary }=await import('../src/core/growth.js')
  const fields={...base,loadContext:free}
  const prior=set('prior','2026-12-20',fields)
  const recent=set('recent','2026-12-26',{...fields,weight:25,note})
  expect(growthEligible(recent)).toBe(false)
  expect(growthDelta(recent,[prior])).toBeNull()
  expect(growthSummary([prior,recent],{start:prior.day,end:recent.day})).toEqual([])
  expect(alignedGain(recent,{aligned:prior,exact:true})).toBe('')
  expect(alignedGain({...recent,note:''},{aligned:{...prior,note},exact:true})).toBe('')
  expect(quickRepeatDraft({profiles:[{id:'p1'}],sets:[recent]},recent)).toBeNull()
  expect(compareToAligned({...prior,note},recent)).toBeNull()
  expect(compareToAligned(prior,recent)).toBeNull()
  expect(prefillFor({aligned:recent,today:[]},false)).toEqual({weight:'',reps:'12'})
  expect(movementSeries([prior,recent],{...fields}).at(-1)).toMatchObject({setId:recent.id,uncertain:true,value:25})
})

it('uncertain chart points stay visible but cannot create a trend segment or replace a verified same-day point', async()=>{
  const {createElement:h}=await import('react')
  const {renderToStaticMarkup}=await import('react-dom/server')
  const {default:LineChart}=await import('../src/components/LineChart.jsx')
  const rows=[set('valid','2026-12-18',{loadContext:free}),set('estimate','2026-12-18',{weight:999,note:'估计',loadContext:free}),
    set('doubt','2026-12-19',{weight:30,note:'回忆',loadContext:free}),set('last','2026-12-20',{weight:25,loadContext:free})]
  const points=movementSeries(rows,{...base,loadContext:free})
  expect(points.map(p=>p.setId)).toEqual(['valid','doubt','last'])
  const markup=renderToStaticMarkup(h(LineChart,{points:points.map(p=>({...p,label:p.day})),unit:' kg'}))
  expect(markup).toContain('chart-dot is-unmarked')
  expect(markup).not.toContain('class="chart-line"')
  expect(renderToStaticMarkup(h(LineChart,{points:points.slice(0,2).map(p=>({...p,label:p.day})),unit:' kg'}))).toContain('待确认')
})
