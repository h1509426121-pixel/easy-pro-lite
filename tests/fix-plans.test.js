import { describe, expect, it } from 'vitest'
import * as exchange from '../src/core/planExchange.js'
import { dayPlan } from '../src/core/plans.js'
import { newDeviceDocument } from '../src/core/schema.js'
import { movementOptions } from '../src/core/movements.js'

const doc = newDeviceDocument(), scheme = doc.plans[0], profileId = scheme.profileId
const options = movementOptions(doc.movements)
const parse = (obj) => exchange.parsePlanText(JSON.stringify(obj), { existingMovements: options })
const monday = { moves: ['平板杠铃卧推'] }
describe('import must not silently discard days or movements', () => {
  it.each(['星期天','周天','星期日','周日'])('imports %s as Sunday', key => {
    const result = parse({days: {'周一': monday, [key]: {isFreeDay: true}}})
    expect(result.days[7]?.isFreeDay).toBe(true)
  })
  it.each(['休息一会儿','X','8'])('rejects unrecognized weekday %s', key => {
    expect(parse({days:{'周二':monday,[key]:monday}}).error).toContain(key)
  })
  it('rejects malformed day content rather than overwriting it as empty',()=>{
    expect(parse({days:{'周一':null}}).error).toBeTruthy()
    expect(parse({days:{'周一':{moves:{}}}}).error).toBeTruthy()
    expect(parse({moves:[{name:'平板杠铃卧推'},{}]}).error).toBeTruthy()
  })
  it('requires a valid target weekday also in single-day mode',()=>{
    expect(exchange.parsePlanText('{"moves":[]}',{weekday:8}).error).toBeTruthy()
  })
  it('rejects aliases overwriting the same weekday', () => {
    expect(parse({days:{1:monday,'星期一':{isFreeDay:true}}}).error).toContain('重复')
  })
  it('retains different grips, same preview/commit row count and targets', () => {
    const names = ['平板杠铃卧推（宽握）','平板杠铃卧推（窄握）']
    const parsed = parse({moves:names.map((name,i)=>({name,targetSets: i+2}))})
    const result = exchange.buildImport({document:doc,profileId,parsed})
    expect(result.days[1].moves.map(m=>[m.name,m.targetSets])).toEqual(names.map((name,i)=>[name,i+2]))
    expect(parsed.days[1].moves.length).toBe(result.days[1].moves.length)
    expect(new Set(result.days[1].moves.map(m=>m.id)).size).toBe(2)
  })
  it.each([['平板杠铃卧推','杠铃卧推'],['自定绕场负重走','自定绕场负重走']])('rejects repeated day identity before preview: %s / %s', (first,second)=>{
    expect(parse({moves:[first, second]}).error).toContain('重复')
  })
})
describe('day import is atomic and targets the original profile and scheme', () => {
  const parsed = parse({moves:['全新测试动作甲']})
  it.each(['missing','archived','other-profile'])('no orphan custom moves and no success when target is %s', reason=>{
    const document = {...doc,plans:doc.plans.map(p=>p.id!==scheme.id?p:{...p,...(reason==='archived'?{archived:true}:reason==='missing'?{id:'gone'}:{profileId:'other'})})}
    const result = exchange.applyDayImport({document,profileId,schemeId:scheme.id,parsed})
    expect(result.error).toBeTruthy()
    expect(result.document).toBe(document)
    expect(result.created).toEqual([])
  })
  it('does not overwrite a concurrent edit to the target day',()=>{
    const document = {...doc,plans: doc.plans.map(p=>p.id!==scheme.id?p:{...p,days:{...p.days,1:{...p.days[1],note:'别人刚保存的新备注'}}})}
    const result = exchange.applyDayImport({document,profileId,schemeId:scheme.id,parsed,expectedDay:scheme.days[1]})
    expect(result.error).toBeTruthy()
    expect(result.document).toBe(document)
    expect(result.created).toEqual([])
  })
  it('persists a valid target day and its new movement together',()=>{
    const result = exchange.applyDayImport({document:doc,profileId,schemeId:scheme.id,parsed})
    expect(result.error).toBeUndefined()
    expect(result.document.plans.find(p=>p.id===scheme.id).days[1].moves[0].id).toBe(result.created[0].id)
  })
})
describe('date-based schedule history', () => {
  const make = (id, extra={})=>({...scheme,id,active:false,...extra})
  const plans = [make('a',{archived:true}),make('b',{weekStart:'2026-02-01',previousSchemeId:'a',archived:true}),make('c',{weekStart:'2026-03-01',previousSchemeId:'b',active:true})]
  it.each([['2026-01-31','a'],['2026-02-01','b'],['2026-02-28','b'],['2026-03-01','c']])('selects historical plan for %s', (date,id)=>{
    expect(dayPlan({...doc,plans},profileId,date).scheme.id).toBe(id)
  })
  it('rejects cycles and cross-profile predecessors without looping',()=>{
    const bad = [make('a',{active:true,weekStart:'2026-03-01',previousSchemeId:'b'}),make('b',{weekStart:'2026-02-01',previousSchemeId:'a'})]
    expect(dayPlan({...doc,plans:bad},profileId,'2026-01-01').scheme.id).toBe('b')
    expect(dayPlan({...doc,plans:[bad[0],{...bad[1],profileId:'other'}]},profileId,'2026-01-01').scheme.id).toBe('a')
  })
})
