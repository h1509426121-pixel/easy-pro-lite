import {describe, expect, it, vi} from 'vitest'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {saveDocument} from '../src/core/store.js'
import {StoreProvider} from '../src/state/StoreContext.jsx'
import DataSheets from '../src/components/DataSheets.jsx'
import {buildImport, buildPlanPrompt, extractJson, parsePlanText} from '../src/core/planExchange.js'
import {movementOptions} from '../src/core/movements.js'
import {newDeviceDocument} from '../src/core/schema.js'
import {growthSummary, movementSeries} from '../src/core/growth.js'
import {dayOfWeek} from '../src/core/plans.js'

const doc = newDeviceDocument()
const custom = {id:'custom:separate-bench',name:'平板杠铃卧推'}
const bench = 'preset:bench-press'
const document = {...doc,movements:[...doc.movements,custom]}
const options = movementOptions(document.movements)
const parse = value => parsePlanText(JSON.stringify(value), {existingMovements:options})
describe('计划经 AI 导出、预览、导入仍是同一个动作',()=>{
  it('同名自定义动作与预设各自保留历史 ID',()=>{
    const scheme = {...doc.plans[0],days:{1:{isFreeDay:false,moves:[{id:bench,name:custom.name},{...custom}]}}}
    const raw = extractJson(buildPlanPrompt({document,scheme,mode:'day'}))
    const parsed = parse(raw)
    expect(parsed.error).toBeUndefined()
    expect(buildImport({document,profileId:scheme.profileId,parsed}).days[1].moves.map(m=>m.id)).toEqual([bench,custom.id])
  })
  it('没有 ID 的同名动作不能默认选择第一项',()=>{
    expect(parse({moves:[custom.name]}).error).toContain('同名')
  })
  it('旧器械 ID 和明确别名归一到同一预设',()=>{
    const ret=parse({moves:[{id:'equipment:eq-29', name:'杠铃卧推'}]})
    expect(ret.days[1].moves[0].id).toBe(bench)
  })
  it('提供了不一致的 ID 和名称不能静默改动作',()=>{
    expect(parse({moves:[{id:custom.id,name:'哑铃锤式弯举'}]}).error).toBeTruthy()
  })
  it('明确选择已有 ID 但本机找不到时不擅自新建',()=>{
    expect(parse({moves:[{id:'custom:missing-here',name:'另一台机器的动作'}]}).error).toBeTruthy()
  })
  it.each([{days:{1:{title:'上肢',exercises:['深蹲']}}},{title:'训练',isFreeDay:false},{moves:[{name:{label:'深蹲'}}]}])('拒绝缺字段，不把非休息日写成空训练或 [object Object]',raw=>{
    expect(parse(raw).error).toBeTruthy()
  })
  it('有效的部分周计划仍可导入；缺失天按原有语义休息',()=>{
    const parsed=parse({days:{1:{moves:[{id:bench,name:'杠铃卧推'}]},3:{isFreeDay:true}}})
    expect(parsed.error).toBeUndefined()
    const result=buildImport({document,profileId:doc.plans[0].profileId,parsed})
    expect(dayOfWeek(result.scheme,2).isFreeDay).toBe(true)
    expect(dayOfWeek(result.scheme,3).isFreeDay).toBe(true)
  })
})
describe('进步卡与展开后的趋势同一个截止日',()=>{
  const row=(day,reps,extra={})=>({id:day+'-'+reps,day,profileId:'p',movementId:bench,mode:'total',weight:20,equipmentId:'eq-29',reps,...extra})
  const rows=[row('2026-12-25',10),row('2026-12-24',8),row('2026-12-26',30),row('2026-12-25',45,{weight:5}),row('2026-12-25',50,{setType:'warmup'})]
  it('比较趋势不含未来数据；普通历史仍完整',()=>{
    const end='2026-12-25'
    const entry=growthSummary(rows,{start:end,end}).find(x=>x.type==='reps')
    const opt={profileId:'p',movementId:bench,mode:'total',metric:'reps',equipmentId:'eq-29',perSide:false,basis:entry.basis,eligibleOnly:true}
    expect(entry.to).toBe(10)
    expect(movementSeries(rows,{...opt,end}).map(x=>x.value)).toEqual([8,10])
    expect(movementSeries(rows,opt).at(-1).value).toBe(30)
  })
})

it('展开真实进步弹层时最后的 SVG 标签是今天的 10 次，而不是未来的 30 次',()=>{
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date(2026,11,25,12))
    const document=newDeviceDocument(), profileId=document.profiles[0].id
    const make=(day,reps)=>({id:'test:'+day,day,reps,profileId,movementId:bench,mode:'total',weight:20,equipmentId:'eq-29'})
    document.sets=[make('2026-12-24',8),make('2026-12-25',10),make('2026-12-26',30)]
    const chart=growthSummary(document.sets,{start:'2026-12-25',end:'2026-12-25'}).find(x=>x.type==='reps')
    const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v))}
    saveDocument(storage,document)
    const layers={isOpen:key=>key==='chart',open:()=>{},close:()=>{}}
    const markup=renderToStaticMarkup(h(StoreProvider,{storage},h(DataSheets,{layers,chart})))
    expect(markup).toContain('10 次')
    expect(markup).not.toContain('30 次')
  } finally {vi.useRealTimers()}
})

it('内置计划所有日原样复制回去，包括已有动作的旧显示名',()=>{
  for(const scheme of doc.plans) {
    const parsed=parse(extractJson(buildPlanPrompt({document,scheme,mode:'week'})))
    expect(parsed.error).toBeUndefined()
    expect(parsed.newMoves).toEqual([])
  }
})
