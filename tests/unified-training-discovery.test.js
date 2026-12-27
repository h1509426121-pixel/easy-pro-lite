import {afterEach, expect,it} from 'vitest'
import * as movements from '../src/core/movements.js'
import { markPlannedItems,movementPickerOptions } from '../src/components/movementPicker.js'
import {filterPickerOptions} from '../src/components/PickerSheet.jsx'
import * as plans from '../src/core/plans.js'
const old={profiles:[{id:'he'},{id:'yu'}],movements:[],plans:[],sets:[]}
const friend={profiles:[{id:'f',gymMode:'generic'}],movements:[],plans:[],sets:[]}
const approved=['eq-11','eq-41','eq-12','eq-16','eq-37']
const untouched=()=>({id:'s',source:'blank',days:{1:{isFreeDay:true,moves:[]}}})
afterEach(()=>movements.bindDocumentLegacyMovements({}))
it('shares one logical action picker across map and profile; five legacy raw IDs stay intact',()=>{
 const shapes=[]
 for(const document of [old,friend])for(const gymMode of ['generic','mapped']){
  movements.bindDocumentLegacyMovements(document)
  const rows=movements.trainingMovementOptions([],{document,gymMode})
  expect(rows).toHaveLength(104)
  expect(new Set(rows.map(r=>movements.trainingMovementKey(r.id,document))).size).toBe(104)
  const {items,filters}=movementPickerOptions(rows,{gymMode})
  for (const r of rows) expect(filterPickerOptions(items,{query:r.name,movementList:true}).some(i=>i.value===r.id),r.name).toBe(true)
  shapes.push({logical:items.map(i=>[movements.trainingMovementKey(i.value,document),i.label,i.category]),filters})
  for(const eq of approved){
    const raw='equipment:'+eq, stable=movements.trainingMovementKey(raw,document)
    expect(rows.find(i=>movements.trainingMovementKey(i.id,document)===stable)).toBeTruthy()
    if(document===old)expect(rows.some(r=>r.id===raw)).toBe(true)
    expect(markPlannedItems(items,[{id:stable}]).filter(i=>i.disabled&&movements.trainingMovementKey(i.value,document)===stable)).toHaveLength(1)
  }
  expect(movements.trainingMovementKey('equipment:eq-26',document)).toBe('preset:leg-press')
  if(gymMode==='generic')expect(filterPickerOptions(items,{query:'地图左上',movementList:true})).toEqual([])
 }
 expect(shapes.every(s=>JSON.stringify(s)===JSON.stringify(shapes[0]))).toBe(true)
 expect(movements.canonicalMovementId('equipment:eq-11',old)).toBe('equipment:eq-11')
})
it('new planned set writes legacy slot ID without reassigning another owner, ambiguous slot, or historical row',()=>{
 const day='2026-12-14', raw='equipment:eq-11',logical='preset:machine-shoulder-press',profile=old.profiles[0]
 const scheme={...untouched(),profileId:'he',entryType:'planScheme',active:true,days:{1:{moves:[{id:raw,targetSets:2}]}}}
 const legacy={id:'old',profileId:'he',day,movementId:logical,mode:'total',weight:20,reps:6}
 const doc={...old,plans:[scheme],sets:[legacy]},saved=JSON.stringify(doc)
 const ctx={profileId:profile.id,day,planSlotId:JSON.stringify(['s',1,logical])}
 const fields=plans.planSetIntentFields({document:doc,profile,ctx,day})
 expect(fields).toEqual({planIntentVersion:1,planSlotId:JSON.stringify(['s',1,raw])})
 expect(plans.planSetIntentFields({document:doc,profile,ctx:{...ctx,profileId:'yu'},day})).toEqual({planIntentVersion:1,planSlotId:null})
 expect(plans.dayPlan(doc,'he',day).moves[0].done).toBe(0)
 expect(plans.dayPlan({...doc,sets:[legacy,{...legacy,id:'new',...fields}]},'he',day).moves[0].done).toBe(1)
 expect(JSON.stringify(doc)).toBe(saved)
})
it('recognises an untouched blank plan from explicit setup, not from profile type or a real rest day',()=>{
 expect(plans.needsInitialPlan(untouched(),true)).toBe(true)
 expect(plans.needsInitialPlan(untouched(),false)).toBe(false)
 expect(plans.needsInitialPlan({...untouched(),source:'balanced'},true)).toBe(false)
 expect(plans.needsInitialPlan({...untouched(),days:{1:{moves:[{id:'preset:bench-press'}]}}},true)).toBe(false)
})

it('AI week import and export share selectable logical IDs; no-map inputs cannot attach a station',async()=>{
 const {buildPlanPrompt,parsePlanText,extractJson}=await import('../src/core/planExchange.js')
 for(const document of [old,friend]){
  const options=movements.trainingMovementOptions([],{document})
  const generic={existingMovements:options,gymMode:'generic',document}
  const raws=['equipment:eq-11','preset:machine-shoulder-press']
  for(const id of raws){
   const parsed=parsePlanText(JSON.stringify({moves:[{id,name:'器械推肩',pointId:'eq-11'}]}),generic)
   expect(parsed.error).toBeUndefined()
   expect(parsed.newMoves).toEqual([])
   expect(parsed.days[1].moves[0].id).toBe(movements.canonicalMovementId(id,document))
   expect(parsed.days[1].moves[0].pointId).toBeUndefined()
   const scheme={id:'p',profileId:document.profiles[0].id,days:{1:{moves:[{id,name:'器械推肩',pointId:'eq-11'}]}}}
   const sample=extractJson(buildPlanPrompt({document,scheme,mode:'day',weekday:1,gymMode:'generic',training:true}))
   expect(sample.moves[0].id).toBe(movements.canonicalMovementId(id,document))
   expect(sample.moves[0].pointId).toBeUndefined()
  }
  expect(parsePlanText(JSON.stringify({moves:[{id:'preset:barbell-squat',name:'杠铃深蹲'}]}),generic).newMoves).toEqual([])
  expect(parsePlanText(JSON.stringify({moves:[{name:'宽握高位下拉',id:'equipment:eq-24',pointId:'eq-24'}]}),generic).days[1].moves[0]).not.toHaveProperty('pointId')
  expect(parsePlanText(JSON.stringify({moves:[{name:'器械推肩',id:'equipment:eq-fake'}]}),generic).error).toBeTruthy()
 }
})

it('new draft mode is determined by actual station or standalone exercise, never by the athlete',()=>{
 for(const document of [old,friend]){
  movements.bindDocumentLegacyMovements(document)
  for (const eq of approved){
   const raw='equipment:'+eq, id=movements.trainingMovementKey(raw,document)
   expect(movements.trainingDefaultMode(raw,'')).toBe('total')
   expect(movements.trainingDefaultMode(id,'')).toBe('total')
   expect(movements.trainingDefaultMode(id,eq)).toBe(movements.EQUIPMENT_BY_ID[eq].weightMode||'total')
  }
  for(const eq of ['eq-09','eq-02','eq-24','eq-25','eq-38','eq-18','eq-33b']){
   expect(movements.trainingDefaultMode('equipment:'+eq,'')).toBe(movements.EQUIPMENT_BY_ID[eq].weightMode||'total')
  }
  expect(movements.trainingDefaultMode('preset:dumbbell-bench-press','')).toBe('dumbbell')
 }
})

it('common search suggests existing actions before creating and can recover matches outside the chosen part',async()=>{
 const {createPickerAction}=await import('../src/components/PickerSheet.jsx')
 for(const document of [old,friend]){
  const {items}=movementPickerOptions(movements.trainingMovementOptions([],{document}),{gymMode:'generic'})
  expect(createPickerAction('哑铃卧推',items,{movementList:true})).toEqual({name:'哑铃卧推',kind:'secondary'})
  expect(createPickerAction('哑铃卧推',items,{movementList:true,filter:'腿部'})).toEqual({name:'',kind:'show-all'})
  expect(createPickerAction('专属弹力带练法',items,{movementList:true})).toEqual({name:'专属弹力带练法',kind:'primary'})
  expect(createPickerAction('杠铃卧推',items,{movementList:true})).toEqual({name:'',kind:'none'})
  for(const [query,id] of [['夹胸机','preset:pec-deck-fly'],['下拉机','preset:lat-pulldown'],['蹬腿机','preset:leg-press']]){
   expect(filterPickerOptions(items,{query,movementList:true}).map(row=>movements.trainingMovementKey(row.value,document))).toContain(id)
  }
 }
})
