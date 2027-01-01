import { afterEach, describe, expect,it,vi } from 'vitest'
const mapped={profiles:[{id:'he',name:'何'},{id:'yu',name:'玉'}],movements:[],plans:[],sets:[]}
const generic={profiles:[{id:'new',name:'朋友',gymMode:'generic'}],movements:[],plans:[],sets:[]}
const mixed={...mapped,profiles:[...mapped.profiles,...generic.profiles]}
const confirmed={'eq-11':['machine-shoulder-press','plates'],'eq-41':['lying-leg-curl','total'],'eq-12':['machine-calf-raise','plates'],'eq-16':['machine-hip-thrust','plates'],'eq-37':['hack-squat','plates']}
const setup=async({release=true,trial=false}={})=>{
 vi.resetModules();vi.stubEnv('VITE_EASY_FRIEND_RELEASE',release?'true':'false');vi.stubEnv('VITE_EASY_FRIEND_TRIAL_STAGE1',trial?'true':'false')
 return import('../src/core/movements.js')
}
afterEach(()=>{vi.unstubAllEnvs();vi.resetModules()})
describe('release catalog scope',()=>{
 it('switching old → independent → old/mixed accounts activates precisely 105 only when proven generic',async()=>{
  const m=await setup()
  const {movementPickerOptions}=await import('../src/components/movementPicker.js')
  const {substitutes}=await import('../src/core/equipment.js')
  const {recommendationFor}=await import('../src/data/movementRecommendations.js')
  const before=m.EQUIPMENT.map(row=>[row.id,m.equipmentAlias('equipment:'+row.id)]).filter(([,alias])=>alias)
  expect(before.length).toBe(25)
  for(const doc of [mapped,generic,mixed,generic,mapped,{profiles:[]}]) {
   m.bindDocumentLegacyMovements(doc)
   const modern=doc===generic
   const options=m.movementOptions([],{gymMode:modern?'generic':'mapped'})
   expect(options.length).toBe(modern?106:99)
   for(const [eq,[slug,mode]] of Object.entries(confirmed)){
    const raw='equipment:'+eq,canonical='preset:'+slug
    expect(m.canonicalMovementId(raw)).toBe(modern?canonical:raw)
    expect(m.movementForEquipment(eq)).toBe(modern?canonical:raw)
    expect(m.defaultMode(raw,eq)).toBe(mode)
    expect(recommendationFor(raw)).not.toBeNull()
   }
   expect(before.every(([eq,alias])=>m.equipmentAlias('equipment:'+eq)===alias)).toBe(true)
   expect(substitutes('equipment:eq-11')).toContain(modern?'preset:machine-shoulder-press':'equipment:eq-11')
   if(modern){
    expect(m.movementOptions([], {gymMode:'mapped'})).toEqual(options)
    expect(movementPickerOptions(options,{gymMode:'mapped'})).toEqual(movementPickerOptions(options,{gymMode:'generic'}))
    expect(recommendationFor('preset:machine-shoulder-press')).toEqual(recommendationFor('equipment:eq-11'))
   }
  }
 })
 it('official mapped counts unchanged; exact independent alias counts and historical weight contexts stay separate',async()=>{
  const m=await setup()
  const {dayPlan}=await import('../src/core/plans.js')
  const {setReference}=await import('../src/core/setReference.js')
  const raw='equipment:eq-11', canonical='preset:machine-shoulder-press', day='2026-12-14'
  const doc=(base,id)=>({...base,plans:[{id:'s',profileId:id,entryType:'planScheme',active:true,days:{1:{moves:[{id:canonical,targetSets:3}]}}}],sets:[
   {id:'one',movementId:raw,profileId:id,equipmentId:'eq-11',mode:'plates',weight:20,reps:10,day},
   {id:'two',movementId:canonical,profileId:id,equipmentId:'eq-11',mode:'plates',weight:22,reps:10,day}
  ]})
  const old=doc(mapped,'he'),fresh=doc(generic,'new')
  const rawBefore=JSON.stringify(fresh)
  m.bindDocumentLegacyMovements(old)
  expect(dayPlan(old,'he',day).moves[0].done).toBe(1)
  // Explicit document evaluation must not accidentally use the previous owner scope.
  expect(dayPlan(fresh,'new',day).moves[0].done).toBe(2)
  m.bindDocumentLegacyMovements(fresh)
  expect(dayPlan(old,'he',day).moves[0].done).toBe(1)
  expect(dayPlan(fresh,'new',day).moves[0].done).toBe(2)
  const prior={...fresh.sets[0],day:'2026-12-13'}
  const rows=[prior,{...prior,id:'other-mode',mode:'total',weight:100},{...prior,id:'other-machine',equipmentId:'eq-12',weight:100},{...prior,id:'other-person',profileId:'he',weight:100}]
  expect(setReference(rows,{profileId:'new',movementId:canonical,equipmentId:'eq-11',mode:'plates',day}).aligned).toEqual(prior)
  expect(JSON.stringify(fresh)).toBe(rawBefore)
  m.bindDocumentLegacyMovements(old)
  expect(setReference(rows,{profileId:'new',movementId:canonical,equipmentId:'eq-11',mode:'plates',day}).aligned).toBeNull()
 })
 it('existing builds and trial build keep their established flag behavior',async()=>{
  const off=await setup({release:false});off.bindDocumentLegacyMovements(generic);expect(off.movementOptions([],{gymMode:'generic'})).toHaveLength(99)
  const trial=await setup({release:false,trial:true});trial.bindDocumentLegacyMovements(mapped);expect(trial.movementOptions()).toHaveLength(106)
 })
})

describe('release import, personal map validation and partner picker scope',()=>{
 it('does not use previous account scope for plan exports/imports and map aliases during bootstrap',async()=>{
  const m=await setup()
  const {buildPlanPrompt,extractJson,parsePlanText}=await import('../src/core/planExchange.js')
  const {validatePersonalGymMap}=await import('../src/core/personalGymMap.js')
  const move={id:'equipment:eq-11',name:'器械推肩',target:'3 组'}
  const scheme={id:'s',profileId:'new',days:{1:{moves:[move]}}}
  m.bindDocumentLegacyMovements(mapped)
  const sample=extractJson(buildPlanPrompt({document:generic,scheme,weekday:1,mode:'day',gymMode:'generic'}))
  expect(sample.moves[0].id).toBe('preset:machine-shoulder-press')
  const input=JSON.stringify({moves:[move]})
  expect(parsePlanText(input,{existingMovements:m.movementOptions([],{gymMode:'generic',document:generic}),gymMode:'generic',document:generic}).days[1].moves[0].id).toBe('preset:machine-shoulder-press')
  const tile={id:'gym-station:one',movementId:move.id,mode:'plates',label:'测试器械',loadContext:'machine:测试器械',x:0,y:0}
  const duplicate={...tile,id:'gym-station:two',movementId:'preset:machine-shoulder-press',x:1}
  expect(validatePersonalGymMap({version:1,stations:[tile,duplicate]})).toBe(false)
  m.bindDocumentLegacyMovements(generic)
  expect(validatePersonalGymMap({version:1,stations:[tile,duplicate]})).toBe(false)
  expect(parsePlanText(input,{existingMovements:m.movementOptions([],{gymMode:'generic',document:mapped}),gymMode:'generic',document:mapped}).error).toContain('不应绑定固定器械')
 })
 it('partner public catalog refreshes across scopes but does not infer private custom movements',async()=>{
  const m=await setup()
  const {standalonePartnerMovement,partnerRecordPayload}=await import('../src/components/PartnerRecordSheet.jsx')
  m.bindDocumentLegacyMovements(mapped)
  expect(standalonePartnerMovement('equipment:eq-09')).toBeNull()
  m.bindDocumentLegacyMovements({...generic,movements:[{id:'custom:private',name:'不共享'}]})
  expect(standalonePartnerMovement('equipment:eq-09')).toMatchObject({mode:'body',equipmentId:''})
  expect(standalonePartnerMovement('custom:private')).toBeNull()
  const move=standalonePartnerMovement('preset:machine-shoulder-press')
  expect(partnerRecordPayload({...move,day:'2026-12-14',weight:'20',reps:'10'},'2026-12-14').movementId).toBe(move.movementId)
  m.bindDocumentLegacyMovements(mapped)
  expect(standalonePartnerMovement('equipment:eq-09')).toBeNull()
 })
})
