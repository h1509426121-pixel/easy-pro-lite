import { it, expect } from 'vitest'
import { EQUIPMENT, movementOptions } from '../src/core/movements.js'
import { filterEquipment, equipmentSupports, resolveEquipmentForMove, lastRecordOn, equipmentLabel } from '../src/core/equipment.js'
import { physicalEquipmentChoices } from '../src/core/movementPresentation.js'
import { matchMovement, parsePlanText, buildImport } from '../src/core/planExchange.js'
import { movementSeries, growthDelta } from '../src/core/growth.js'
import { emptyDocument, validateDocument } from '../src/core/schema.js'
const options=movementOptions()
const row={profileId:'p',movementId:'preset:lat-pulldown',mode:'total',reps:10,weight:30,day:'2026-12-17',equipmentId:'eq-03a-1',id:'a'}
it('AI 导入优先识别真实别名，不将倒蹬误识别成悬垂举腿',()=>{
 expect(matchMovement('腿举',options)?.id).toBe('preset:leg-press')
 expect(matchMovement('锤式哑铃弯举',options)?.id).toBe('preset:hammer-curl')
 expect(matchMovement('平板杠铃推胸',options)?.id).toBe('preset:bench-press')
 expect(matchMovement('弯举',options)).toBeNull()
})
it('综合训练器只返回四个真实站，不作为训练目标',()=>{
 const matches=physicalEquipmentChoices(filterEquipment({query:'综合训练器',trainingOnly:true}),'综合训练器')
 expect(matches.map(e=>e.id).sort()).toEqual(['eq-03a-1','eq-03a-2','eq-03b','eq-03d'])
 expect(equipmentSupports('eq-03','preset:lat-pulldown')).toBe(false)
 expect(resolveEquipmentForMove([{...row,equipmentId:'eq-03'}],{profileId:'p',move:{id:row.movementId,pointId:'eq-03a-2'}})).toBe('eq-03a-2')
})
it('两台相同名称的器械在选择时可区分',()=>{
 for(const ids of [['eq-08','eq-42','eq-13'],['eq-03a-1','eq-03a-2'],['eq-22','eq-01'],['eq-30a','eq-30b']]){
  expect(new Set(ids.map(id=>equipmentLabel(EQUIPMENT.find(e=>e.id===id)))).size).toBe(ids.length)
 }
})
it('参考记录不跨动作、计重方式及所选日期',()=>{
 expect(lastRecordOn([row],{profileId:'p',equipmentId:row.equipmentId,movementId:'preset:pull-up'})).toBeNull()
 expect(lastRecordOn([row],{profileId:'p',equipmentId:row.equipmentId,movementId:row.movementId,mode:'plates'})).toBeNull()
 expect(lastRecordOn([row],{profileId:'p',equipmentId:row.equipmentId,movementId:row.movementId,day:'2026-12-16'})).toBeNull()
})
it('趋势不混合不同机器或不同单侧计数',()=>{
 const entries=[row,{...row,id:'b',day:'2026-12-18',equipmentId:'eq-03a-2',weight:50},{...row,id:'c',day:'2026-12-19',perSide:true,weight:60}]
 expect(movementSeries(entries,{profileId:'p',movementId:row.movementId,mode:'total',equipmentId:row.equipmentId,perSide:false}).map(x=>x.value)).toEqual([30])
})
it('非计时自重动作可以产生次数纪录',()=>{
 const first={...row,mode:'body',movementId:'preset:hanging-leg-raise',equipmentId:'eq-03d',weight:null,reps:5}
 const next={...first,id:'b',day:'2026-12-18',reps:7}
 expect(growthDelta(next,[first])).toMatchObject({type:'reps',delta:2})
})
it('保留 AI 导入里已验证的器械、备选动作和目标组数',()=>{
 const parsed=parsePlanText(JSON.stringify({moves:[{name:'平板杠铃卧推',target:'3 组 × 8 次',targetSets:4,pointId:'eq-29',altId:'preset:machine-chest-press'}]}),{existingMovements:options})
 const next=buildImport({document:emptyDocument(),profileId:'p',parsed})
 expect(next.days[1].moves[0]).toMatchObject({id:'preset:bench-press',targetSets:4,target:'4 组 × 8 次',pointId:'eq-29',altId:'preset:machine-chest-press'})
})
it('备份拒绝数组内无效记录，避免恢复后崩溃',()=>{
 expect(validateDocument({...emptyDocument(),sets:[null]})).not.toBe('')
})
import { mapCardAdjustment } from '../src/pages/MapPage.jsx'
import { withTargetSets } from '../src/pages/WeekPlanView.jsx'
import { startSetFromMap } from '../src/App.jsx'
it('在可见的器械上开卡不挪地图；仅在遮挡时让位',()=>{
 const view={scale:1,x:0,y:0}
 expect(mapCardAdjustment(view,{x:30,y:30,width:30,height:60},{width:390,height:300})).toEqual(view)
 expect(mapCardAdjustment(view,{x:30,y:330,width:30,height:60},{width:390,height:300}).y).toBe(-98)
})
it('清空目标组数后不再从旧文字读回原组数',()=>{
 expect(withTargetSets({targetSets:3,target:'3 组 × 10 次'},0)).toEqual({targetSets:undefined,target:'10 次'})
})
import { openSession } from '../src/state/session.js'
import { STORE_KEY } from '../src/core/store.js'
it('旧方案名称和归档状态迁移即使不改变条数也持久化，不回退到旧方案',()=>{
 const base={entryType:'planScheme',profileId:'p',days:{}}
 const saved={...emptyDocument(),profiles:[{id:'p',name:'何'}],plans:[{...base,id:'a',name:'何 · 力量',active:false},{...base,id:'b',name:'何 · 肩胸强化',active:true,weekStart:'2026-12-21',previousSchemeId:'a'}]}
 const memory=new Map([[STORE_KEY,JSON.stringify(saved)]])
 const storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)}
 openSession(storage)
 expect(JSON.parse(memory.get(STORE_KEY)).plans.map(p=>[p.name,Boolean(p.archived)])).toEqual([['何 · 力量',true],['全身训练',false]])
})
