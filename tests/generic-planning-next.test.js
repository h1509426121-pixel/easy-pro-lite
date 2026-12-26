import { describe, expect, it } from 'vitest'
import * as plans from '../src/core/plans.js'
import { TEMPLATES } from '../src/data/planTemplates.js'
import { newDeviceDocument } from '../src/core/schema.js'

const day='2026-12-14'
const bench={id:'preset:bench-press',name:'卧推',targetSets:3}
const row={id:'preset:seated-cable-row',name:'划船',targetSets:3}
const press='preset:machine-chest-press'
const set=(id,movementId,extra={})=>({id,profileId:'p',day,movementId,weight:10,reps:10,mode:'total',...extra})
function fixture(generic=true) {
  const doc=newDeviceDocument()
  doc.profiles=[{id:'p',name:'访客',...(generic?{gymMode:'generic',planSetupEligible:true}:{})}]
  doc.plans=[{id:'scheme',profileId:'p',entryType:'planScheme',active:true,source:'custom',days:{1:{isFreeDay:false,moves:[bench,row]}}}]
  return doc
}
describe('通用训练计划与真实记录分离',()=>{
  it('通用模板没有固定地点、器械或双人轮换属性，旧模板保持原样',()=>{
    for(const plan of Object.values(TEMPLATES['generic-balanced'].days)) {
      expect(plan.note).not.toMatch(/共同|轮换/)
      for(const move of plan.moves) {
        expect(move.id).not.toMatch(/^equipment:/)
        expect(move.pointId).toBeUndefined()
        expect(move.group).toBeUndefined()
      }
    }
    expect(TEMPLATES.balanced.days[1].moves[0].group).toBe('shared')
    expect(TEMPLATES.joint.days[2].moves[0].pointId).toBe('eq-29')
  })
  it('新用户明确建立计划后取消首次标记，仅当前人改变',()=>{
    const doc=fixture()
    doc.profiles.push({id:'other',name:'另一人',planSetupEligible:true})
    const next=plans.completePlanSetup(doc,'p')
    expect(next.profiles[0].planSetupEligible).toBe(false)
    expect(next.profiles[1]).toBe(doc.profiles[1])
    expect(doc.profiles[0].planSetupEligible).toBe(true)
    expect(plans.completePlanSetup(next,'p')).toBe(next)
  })
  it('临时替代记录按已标注计划槽位计数，未标注自由动作不反向填充且他人、日期不混合',()=>{
    const doc=fixture()
    const slot=plans.planSlotId(doc.plans[0],1,bench)
    const stale=plans.planSlotId({id:'other-plan'},1,bench)
    doc.sets=[set('actual',bench.id),set('sub',press,{planSlotId:slot}),set('free',press),
      set('stale',press,{planSlotId:stale}),
      set('other',press,{planSlotId:slot,profileId:'b'}),
      set('otherday',press,{planSlotId:slot,day:'2026-12-15'})]
    const plan=plans.dayPlan(doc,'p',day)
    expect(plan.moves[0].rows.map(s=>s.id)).toEqual(['actual','sub'])
    expect(plan.moves[0].done).toBe(2)
    expect(plan.moves[1].done).toBe(0)
  })
  it('替换成别的主动作时，明确替代组只计原目标一次，普通组仍计该主动作',()=>{
    const doc=fixture()
    const slot=plans.planSlotId(doc.plans[0],1,bench)
    doc.sets=[set('sub',row.id,{planSlotId:slot}),set('actual',row.id)]
    const plan=plans.dayPlan(doc,'p',day)
    expect(plan.moves.map(m=>m.done)).toEqual([1,1])
    expect(plan.moves[0].rows[0].movementId).toBe(row.id)
  })
  it('空重量、零次、热身保留可回填但不冒充通用计划完成；旧映射计划继续原有计数',()=>{
    for(const generic of [true,false]) {
      const doc=fixture(generic)
      doc.sets=[set('good',bench.id),set('missing',bench.id,{weight:null}),
        set('zero',bench.id,{reps:0}),set('warmup',bench.id,{setType:'warmup'})]
      const item=plans.dayPlan(doc,'p',day).moves[0]
      expect(item.rows.length).toBe(4)
      expect(item.done).toBe(generic?1:4)
    }
  })
  it('上一次训练只复用真实动作顺序，去重、无下一次实际记录、同人同日期',()=>{
    const rows=[set('a',bench.id,{day:'2026-12-13'}),set('repeat',bench.id,{day:'2026-12-13'}),set('b',row.id,{day:'2026-12-13'}),
      set('future',press,{day:'2026-12-15'}),set('other',press,{day:'2026-12-13',profileId:'b'})]
    const result=plans.lastSessionMovements(rows,'p',day)
    expect(result).toEqual([bench.id,row.id])
    expect(rows).toHaveLength(5)
  })
})

it('新客自定义训练计划直接进入训练日编辑，取消前不改原方案',async()=>{
  const {startPlanDraft,planDraftDirty,planDraftMatches}=await import('../src/core/planEditor.js')
  const doc=fixture()
  const scheme={...doc.plans[0],days:{2:{moves:[],isFreeDay:true}}}
  const draft=startPlanDraft(scheme,2,'p',{startTraining:true})
  expect(draft.day.isFreeDay).toBe(false)
  expect(draft.base.isFreeDay).toBe(true)
  expect(planDraftDirty(draft)).toBe(true)
  expect(planDraftMatches(draft,scheme,'p')).toBe(true)
  expect(scheme.days[2].isFreeDay).toBe(true)
  expect(startPlanDraft(scheme,2,'p').day.isFreeDay).toBe(true)
})
it('通用 AI 导入导出不继承其他场馆双人轮换属性',async()=>{
  const {buildPlanPrompt,parsePlanText}=await import('../src/core/planExchange.js')
  const {movementOptions}=await import('../src/core/movements.js')
  const doc=newDeviceDocument()
  const prompt=buildPlanPrompt({document:doc,scheme:doc.plans[0],gymMode:'generic'})
  expect(prompt).not.toContain('"group"')
  const input=JSON.stringify({moves:[{id:'preset:bench-press',name:'平板杠铃卧推',group:'shared'}]})
  const opts=movementOptions([],{gymMode:'generic'})
  expect(parsePlanText(input,{existingMovements:opts,gymMode:'generic'}).days[1].moves[0].group).toBeUndefined()
  expect(parsePlanText(input,{existingMovements:opts}).days[1].moves[0].group).toBe('shared')
})
