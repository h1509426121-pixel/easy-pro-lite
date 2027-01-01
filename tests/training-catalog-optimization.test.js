import { afterEach, describe, expect, it, vi } from 'vitest'
import { PRESET_BY_ID, trainingMovementOptions, canonicalMovementId, trainingMovementKey, trainingDefaultMode, isPerSide, isTimed, isDistance, movementName, describeSet } from '../src/core/movements.js'
import { movementPickerOptions, recentMovementItems, markPlannedItems } from '../src/components/movementPicker.js'
import { filterPickerOptions, createCandidate, createPickerAction } from '../src/components/PickerSheet.jsx'
import { hintsForMove } from '../src/core/equipment.js'
import { recommendationText } from '../src/data/movementRecommendations.js'
import { movementFamilies } from '../src/core/movementPresentation.js'

const existing = [
 ['barbell-decline-press','下斜杠铃卧推','胸部','total',false],
 ['back-extension','罗马椅挺身','背部','body',false],
 ['dumbbell-front-raise','哑铃前平举','肩部','dumbbell',false],
 ['barbell-close-grip-press','窄距杠铃卧推','手臂','total',false],
 ['barbell-skull-crusher','仰卧杠铃臂屈伸','手臂','total',false],
 ['sit-up','仰卧起坐','腹部','body',false],
 ['russian-twist','俄罗斯转体','腹部','body',true],
 ['ab-wheel','健腹轮','腹部','body',false],
 ['smith-hip-thrust','史密斯臀推','臀部','plates',false],
 ['sumo-deadlift','相扑硬拉','腿部','total',false],
 ['dumbbell-squat','哑铃深蹲','腿部','dumbbell',false],
 ['seated-calf-raise','坐姿提踵','腿部','total',false],
]
const friend={profiles:[{id:'f',gymMode:'generic'}],movements:[],sets:[],plans:[]}
const pair={profiles:[{id:'he'},{id:'yu'}],movements:[],sets:[],plans:[]}
const items=(document=friend,gymMode='generic',custom=[])=>movementPickerOptions(trainingMovementOptions(custom,{document}),{gymMode}).items
const search=(query, rows=items(),filter='')=>filterPickerOptions(rows,{query,filter,movementList:true})
const logical=rows=>rows.map(row=>trainingMovementKey(row.value))

describe('training catalogue candidate expansion and search',()=>{
 it('adds missing actions with stable distinct IDs, matching units, muscles, guidance and recommendations',()=>{
  const rows=items()
  expect(rows).toHaveLength(118)
  expect(new Set(logical(rows)).size).toBe(118)
  for (const [slug,name,category,mode,side] of existing){
   const id='preset:'+slug
   const definition=PRESET_BY_ID[id]
   expect(definition,id).toMatchObject({name,mode,muscles:expect.any(String),aliases:expect.any(Array)})
   expect(definition.muscles.length).toBeGreaterThan(0)
   expect(hintsForMove(id)?.lines.length).toBeGreaterThan(0)
   expect(recommendationText(id)).not.toBe('暂无推荐次数')
   expect(canonicalMovementId(id)).toBe(id)
   expect(trainingDefaultMode(id)).toBe(mode)
   expect(isPerSide(id)).toBe(side)
   expect(isTimed(id)).toBe(false)
   expect(isDistance(id)).toBe(false)
   expect(rows.find(row=>row.value===id)?.category).toBe(category)
   expect(logical(search(name,rows))[0]).toBe(id)
   expect(movementName(id)).toBe(name)
  }
  for(const id of ['preset:goblet-squat','preset:deadlift','preset:machine-calf-raise','preset:crunch','preset:barbell-incline-press']) expect(canonicalMovementId(id)).toBe(id)
 })
 it('covers all requested ordinary words without duplicates, preserving true synonyms and ambiguous variants',()=>{
  const cases={
   '哑铃推举':'dumbbell-shoulder-press','哑铃肩推':'dumbbell-shoulder-press','传统硬拉':'deadlift','保加利亚蹲':'dumbbell-bulgarian-split-squat','保加利亚深蹲':'dumbbell-bulgarian-split-squat','臀外展':'hip-abduction','臀内收':'hip-adduction','龙门架飞鸟':'cable-fly','蝴蝶机反向飞鸟':'machine-reverse-fly','蝴蝶机反向夹胸':'machine-reverse-fly','俯身飞鸟':'db-reverse','三头绳索下压':'triceps-pushdown','农夫走':'farmers-walk','腿举':'leg-press','腿推':'leg-press','腿伸展':'leg-extension','坐姿划船':'seated-cable-row','山羊挺身':'back-extension',
  }
  for(const [document,mode] of [[friend,'generic'],[pair,'mapped'],[pair,'generic']]){
   const rows=items(document,mode)
   for(const [query,slug] of Object.entries(cases)){
    expect(logical(search(query,rows))[0],query).toBe('preset:'+slug)
   }
   for(const [query,slug] of Object.entries(cases).filter(([q])=>q!=='坐姿划船')) expect(createCandidate(query,rows),query).toBe('')
   expect(logical(search('腿举',rows))).toEqual(['preset:leg-press'])
   expect(logical(search('RDL',rows))).toEqual(expect.arrayContaining(['preset:barbell-romanian-deadlift','preset:dumbbell-romanian-deadlift','preset:smith-romanian-deadlift']))
   expect(logical(search('三头',rows))).toEqual(expect.arrayContaining(['preset:triceps-pushdown','preset:barbell-close-grip-press','preset:barbell-skull-crusher']))
   expect(search('三头',rows).every(row=>row.category==='手臂')).toBe(true)
   expect(logical(search('卧推',rows))).toEqual(expect.arrayContaining(['preset:bench-press','preset:barbell-decline-press','preset:barbell-incline-press','preset:dumbbell-bench-press']))
   expect(logical(search('T杠划船',rows))).toContain('equipment:eq-25')
  }
 })
 it('ranks exact standard then exact synonym, then name/related hits then recent ties then weak equipment terms',()=>{
  const rows=[
   {value:'preset:a',label:'哑铃推举',trainingChoice:true},
   {value:'preset:b',label:'坐姿哑铃推肩',aliases:['哑铃推举'],trainingChoice:true},
   {value:'preset:c',label:'哑铃推举变式',trainingChoice:true},
   {value:'preset:d',label:'哑铃推举辅助',badge:'近期使用',trainingChoice:true},
   {value:'preset:e',label:'其他动作',searchTerms:['哑铃推举'],badge:'近期使用',trainingChoice:true},
  ]
  expect(search('哑铃推举',rows.reverse()).map(r=>r.value)).toEqual(['preset:a','preset:b','preset:d','preset:c','preset:e'])
 })
 it('does not hide prior custom identities with same new standard name or change stored ID',()=>{
  const custom={id:'custom:x',name:'下斜杠铃卧推'}
  const rows=items(friend,'generic',[custom])
  const found=search(custom.name,rows)
  expect(found.map(row=>row.value)).toContain(custom.id)
  expect(found.find(row=>row.value===custom.id).sub).toBe('自定义动作')
  expect(canonicalMovementId(custom.id)).toBe(custom.id)
  expect(createPickerAction('山羊挺身',rows,{movementList:true})).toEqual({name:'',kind:'none'})
 })
 it('recent exercises lead within parts; common basics and folded variants remain reachable',()=>{
  const rows=items()
  const legs=search('',rows,'腿部')
  expect(logical(legs.slice(0,4))).toContain('preset:barbell-squat')
  const recent=recentMovementItems(rows,[{id:'set',profileId:'f',day:'2026-12-26',movementId:'preset:sumo-deadlift'}],'f','2026-12-27')
  expect(logical(search('',recent,'腿部'))[0]).toBe('preset:sumo-deadlift')
  const groups=movementFamilies(markPlannedItems(rows,[{id:'preset:barbell-decline-press'}]))
  const group=groups.find(g=>g.entries.some(i=>i.value==='preset:barbell-decline-press'))
  expect(group.entries.length).toBeGreaterThan(1)
  expect(group.entries.find(i=>i.value==='preset:barbell-decline-press').disabled).toBe(true)
 })
})

it('station search may use a separate context key without losing its movement-aware rank',()=>{
 const rows=[
  {value:'station-a',movementId:'preset:seated-calf-raise',label:'坐姿提踵机',trainingChoice:true,searchTerms:['小腿三头肌']},
  {value:'station-b',movementId:'preset:barbell-skull-crusher',label:'杠铃架',trainingChoice:true},
  {value:'station-c',movementId:'preset:leg-press',label:'倒蹬机A',trainingChoice:true},
 ]
 expect(search('三头',rows).map(x=>x.value)).toEqual(['station-b'])
 expect(search('腿举',rows).map(x=>x.value)).toEqual(['station-c'])
})

it('ambiguous terms recommend relevant variants without claiming that they are equivalent identities',()=>{
 const rows=items()
 const expected={
  '绳索臂屈伸':['preset:triceps-pushdown','preset:rope-extension'],
  '双手哑铃深蹲':['preset:dumbbell-squat','preset:goblet-squat'],
  '下斜卧推':['preset:barbell-decline-press'],
  '仰卧臂屈伸':['preset:barbell-skull-crusher'],
  '坐姿转体':['preset:russian-twist'],
  'RDL':['preset:barbell-romanian-deadlift','preset:dumbbell-romanian-deadlift','preset:smith-romanian-deadlift'],
 }
 for(const [query,ids] of Object.entries(expected)){
  expect(logical(search(query,rows)),query).toEqual(expect.arrayContaining(ids))
  expect(createPickerAction(query,rows,{movementList:true}),query).toEqual({name:query,kind:'secondary'})
 }
 for(const [query,id] of [['三头绳索下压','preset:triceps-pushdown'],['双哑铃深蹲','preset:dumbbell-squat'],['杠铃下斜卧推','preset:barbell-decline-press']]){
  expect(logical(search(query,rows))[0]).toBe(id)
  expect(createPickerAction(query,rows,{movementList:true})).toEqual({name:'',kind:'none'})
 }
})
