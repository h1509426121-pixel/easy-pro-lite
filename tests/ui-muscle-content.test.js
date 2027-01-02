import { describe, it, expect } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import MuscleReadiness from '../src/components/MuscleReadiness.jsx'
import { analyzeMuscleRecovery } from '../src/core/analyticsEngine.js'

const today = '2027-01-01'
const base = { profileId:'fixture', day:today, movementId:'preset:bench-press', mode:'total', weight:40, reps:8, equipmentId:'eq-08' }
const report = sets => analyzeMuscleRecovery(sets, {profileId:'fixture', today, nowMs:Date.parse(today+'T23:00:00Z')})
const render = sets => renderToStaticMarkup(h(MuscleReadiness,{ report:report(sets), today }))

describe('肌群与恢复：精简但不掩盖真实缺口', () => {
  it('无异常时没有零值警告，详细算法不再直接陈列在恢复与数据中', () => {
    const html = render([])
    expect(html).not.toContain('部分记录未参与评估')
    expect(html).not.toContain('系统比较同动作、同器械、负荷相近时')
    expect(html).toContain('按训练量、强度和间隔估算')
    expect(html).toContain('不替代医疗诊断')
    expect(html).toContain('估算方法')
  })
  it('未映射与信息不全分别显示实际且不重复的数量', () => {
    const sets = [{...base,id:'incomplete',reps:null}, {...base,id:'uncertain',note:'待确认'}, {...base,id:'unmapped',movementId:'custom:fixture-move',movementName:'自定义动作',equipmentId:''}]
    expect(report(sets).incompleteSets).toBe(2)
    expect(report(sets).unmappedSets).toBe(1)
    const html = render(sets)
    expect(html).toContain('近28天2组缺项或待确认，未计入评估。')
    expect(html).toContain('近28天1组动作未关联肌群，未计入评估。')
    expect(html).not.toContain('部分记录未参与评估')
  })
})

import { streamForRecordedSet } from '../src/components/RecoveryAnalysisPanels.jsx'
import { analyzeStrengthProgress } from '../src/core/analyticsEngine.js'

it('迁移后的动作最佳表现只匹配同动作、器械、计重、侧数和原始重量单位', () => {
  const records=[
    {...base, id:'a', weight:40, weightUnit:'kg'},
    {...base, id:'b', weight:90, weightUnit:'lb'},
    {...base, id:'c', weight:200, weightUnit:'kg',equipmentId:'eq-17'},
    {...base, id:'d', weight:20, weightUnit:'kg',perSide:true},
  ]
  const streams=analyzeStrengthProgress(records,{profileId:'fixture',today})
  expect(streamForRecordedSet(streams,records[0]).allTimeBest.weight).toBe(40)
  expect(streamForRecordedSet(streams,records[1]).allTimeBest.weight).toBe(90)
  expect(streamForRecordedSet(streams,records[2]).allTimeBest.weight).toBe(200)
  expect(streamForRecordedSet(streams,records[3]).allTimeBest.weight).toBe(20)
  expect(streamForRecordedSet(streams,{...records[0],equipmentId:'unmatched'})).toBeNull()
})

it('多处局部不适时概览不只提示一个部位', () => {
  const recovery=analyzeMuscleRecovery([], {
    profileId:'fixture',today,nowMs:Date.parse(today+'T23:00:00Z'),
    dailyRecovery:[{profileId:'fixture',day:today,jointPain:[{joint:'肩关节',score:7},{joint:'膝关节',score:7}]}],
  })
  const paused=recovery.items.filter(item=>item.pause)
  expect(paused.length).toBeGreaterThan(2)
  const html=renderToStaticMarkup(h(MuscleReadiness,{report:recovery,today}))
  expect(html).toContain(paused.slice(0,2).map(item=>item.muscle).join('、')+'等部位不适，暂避相关高强度动作')
})

it('图上暂停标志与肌群列表一致，缺少有效组并不取消局部不适提示', () => {
  const recovery=analyzeMuscleRecovery([], {
    profileId:'fixture',today,
    dailyRecovery:[{profileId:'fixture',day:today,jointPain:[{joint:'肩关节',score:7}]}],
  })
  const chest=recovery.items.find(i=>i.muscle==='胸大肌')
  expect(chest.state).toBe('high')
  expect(chest.pause).toBe(true)
  const html=renderToStaticMarkup(h(MuscleReadiness,{report:recovery,today}))
  expect(html).toContain('aria-label="胸大肌，暂避高强度"')
  expect(html).toContain('<title>胸大肌，暂避高强度</title>')
})

it('没有近期肌群时只提示一次记录不足，仍可展开全部肌群', () => {
  const html=render([])
  expect(html).toContain('数据不足，暂无法判断')
  expect(html).toContain('全部肌群')
  expect(html).not.toContain('可参考的记录还不够')
})

it('shows a summary of several recovering areas and uses a single cautious action label',()=>{
 const sets=Array.from({length:10},(_,i)=>({...base,id:'bench-'+i,performedAt:today+'T09:00:00Z',timezone:'UTC',timeAccuracy:'exact'}))
 const html=render(sets)
 expect(html).not.toContain('可按计划尝试')
 expect(html).toMatch(/建议减量|需留意/)
})

it('offers a lightweight private discomfort entry without requiring regular set logging metadata',()=>{
 const html=renderToStaticMarkup(h(MuscleReadiness,{report:report([]),today,onDiscomfort:()=>{}}))
 expect(html).toContain('今天不舒服')
 expect(html).not.toContain('恢复百分比')
})

import {recoveryTrendGroups,recoveryTrendRows,recoveryMovementLabels} from '../src/components/recordPresentation.js'
it('recovery list and drilldown keep different gym and frozen load conditions separate',()=>{
 const specs=(bar,v)=>({equipmentCategory:'barbell',barWeightKg:bar,isPerSide:true,loadVerified:true,loadContextVersion:v})
 const records=[
  {...base,id:'original',gymId:'gym-one',mode:'plates',weight:10,loadSnapshot:specs(10,1)},
  {...base,id:'changed',gymId:'gym-one',mode:'plates',weight:40,loadSnapshot:specs(20,2)},
  {...base,id:'other-gym',gymId:'gym-two',mode:'plates',weight:20,loadSnapshot:specs(10,1)},
  {...base,id:'old',gymId:'gym-one',mode:'plates',weight:15},
  {...base,id:'deleted',gymId:'gym-one',mode:'plates',weight:999,loadSnapshot:specs(10,1),deleted:true}
 ]
 const entries=recoveryTrendGroups(records,'fixture',today)
 expect(entries).toHaveLength(4)
 expect(new Set(recoveryMovementLabels(entries,[]).map(x=>x.context)).size).toBe(4)
 for (const entry of entries) expect(recoveryTrendRows(records,entry).map(x=>x.id)).toEqual([entry.id])
})
