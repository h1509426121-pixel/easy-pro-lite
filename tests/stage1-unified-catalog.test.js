import { afterEach, describe, expect, it, vi } from 'vitest'

const confirmed = {
  'eq-11': ['machine-shoulder-press','plates'],
  'eq-41': ['lying-leg-curl','total'],
  'eq-12': ['machine-calf-raise','plates'],
  'eq-16': ['machine-hip-thrust','plates'],
  'eq-37': ['hack-squat','plates'],
}
const distinct = ['eq-09','eq-02','eq-24','eq-25','eq-38','eq-18','eq-33b']
const activate = async enabled => {
  vi.resetModules()
  vi.stubEnv('VITE_EASY_FRIEND_TRIAL_STAGE1', enabled ? 'true' : 'false')
  return import('../src/core/movements.js')
}
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules() })

describe('stage 1 unified catalog is test-build-only', () => {
  it('keeps normal catalog and raw legacy aliases unchanged', async () => {
    const m = await activate(false)
    expect(m.movementOptions()).toHaveLength(97)
    expect(m.movementOptions([], { gymMode:'generic' })).toHaveLength(97)
    for (const eq of Object.keys(confirmed)) expect(m.canonicalMovementId('equipment:'+eq)).toBe('equipment:'+eq)
    expect(m.canonicalMovementId('equipment:eq-26')).toBe('preset:leg-press')
  })
  it('exposes the same 104 distinct actions, the same labels and search options with or without a map', async () => {
    const m = await activate(true)
    const { movementPickerOptions } = await import('../src/components/movementPicker.js')
    const { filterPickerOptions } = await import('../src/components/PickerSheet.jsx')
    const choices = ['mapped','generic',undefined].map(gymMode => m.movementOptions([], {gymMode}))
    expect(choices[0]).toHaveLength(104)
    expect(new Set(choices[0].map(x=>x.id)).size).toBe(104)
    expect(choices[1]).toEqual(choices[0])
    expect(choices[2]).toEqual(choices[0])
    const options = ['mapped','generic',undefined].map((gymMode,i)=>movementPickerOptions(choices[i], {gymMode}))
    expect(options[1]).toEqual(options[0])
    expect(options[2]).toEqual(options[0])
    // Audit every visible/archived action by its exact label, not only a few
    // examples. The new user's search must find all 104 without needing a map.
    for (const item of choices[0]) {
      const rows=filterPickerOptions(options[0].items,{query:item.name,filter:'',movementList:true})
      expect(rows.some(row=>row.value===item.id),item.name).toBe(true)
    }
    for (const [eq,[slug]] of Object.entries(confirmed)) {
      const name = m.EQUIPMENT_BY_ID[eq].actionName
      const rows = filterPickerOptions(options[0].items,{query:name,filter:'',movementList:true})
      expect(rows.map(x=>x.value)).toContain('preset:'+slug)
      expect(rows.map(x=>x.value)).not.toContain('equipment:'+eq)
    }
    for (const eq of distinct) expect(options[0].items.find(x=>x.value==='equipment:'+eq)?.category,eq).toBeTruthy()
  })
  it('merges only confirmed pairs and preserves all 25 pre-existing aliases and raw IDs', async () => {
    const before = await activate(false)
    const prior = before.EQUIPMENT.map(eq=>['equipment:'+eq.id,before.equipmentAlias('equipment:'+eq.id)]).filter(([,alias])=>alias)
    expect(prior).toHaveLength(25)
    const m = await activate(true)
    for (const [raw,canonical] of prior) expect(m.equipmentAlias(raw)).toBe(canonical)
    for (const [eq,[slug,mode]] of Object.entries(confirmed)) {
      const raw = 'equipment:'+eq, canonical = 'preset:'+slug
      const set = Object.freeze({ movementId:raw, equipmentId:eq, mode, weight:15, reps:10 })
      expect(m.canonicalMovementId(set.movementId)).toBe(canonical)
      expect(m.equipmentMoves(eq)).toEqual([canonical])
      expect(m.movementForEquipment(eq)).toBe(canonical)
      expect(m.defaultMode(raw,eq)).toBe(mode)
      expect(m.defaultMode(canonical,eq)).toBe(mode)
      expect(m.defaultMode(canonical)).toBe('total')
      expect(set).toEqual({movementId:raw,equipmentId:eq,mode,weight:15,reps:10})
    }
    expect(m.equipmentOnlyMovements().map(x=>x.id).sort()).toEqual(distinct.map(eq=>'equipment:'+eq).sort())
    for (const eq of distinct) {
      expect(m.canonicalMovementId('equipment:'+eq)).toBe('equipment:'+eq)
      expect(m.movementForEquipment(eq)).toBe('equipment:'+eq)
      expect(m.defaultMode('equipment:'+eq)).toBe(m.EQUIPMENT_BY_ID[eq].weightMode || 'total')
    }
  })
  it('counts plan actions canonically but references each separate machine and weight mode without conversion', async () => {
    await activate(true)
    const { uniqueDayMoves, ownerForMovement } = await import('../src/core/plans.js')
    const { setReference } = await import('../src/core/setReference.js')
    for (const [eq,[slug,mode]] of Object.entries(confirmed)) {
      const raw = 'equipment:'+eq, canonical = 'preset:'+slug
      const move = {id:canonical,target:3}
      expect(uniqueDayMoves([move,{id:raw,target:3}])).toEqual([move])
      expect(ownerForMovement([move],raw)).toBe(move)
      const base = { profileId:'a', day:'2026-12-25', movementId:raw, equipmentId:eq, mode, weight:15, reps:10 }
      const rows = [
        {...base,id:'source'},
        {...base,id:'other-station',equipmentId:'eq-99',weight:85},
        {...base,id:'generic',equipmentId:'',loadContext:'machine:别的器械',weight:75},
        {...base,id:'other-mode',mode:mode==='plates'?'total':'plates',weight:95}
      ]
      const ctx = {...base, movementId:canonical, day:'2026-12-27'}
      expect(setReference(rows,ctx).rows.map(x=>x.id)).toEqual(['source'])
      expect(setReference(rows,ctx).aligned.weight).toBe(15)
    }
  })
})

describe('stage 1 compatibility across planned actions and mapped replacements', () => {
  it('retains each approved action recommendation and existing substitute relationships', async () => {
    const before = await activate(false)
    const { substitutes: oldSubstitutes } = await import('../src/core/equipment.js')
    const { recommendationFor: oldRec } = await import('../src/data/movementRecommendations.js')
    const old = Object.fromEntries(Object.keys(confirmed).map(eq=>['equipment:'+eq, {
      pattern:oldSubstitutes('equipment:'+eq), rec:oldRec('equipment:'+eq),
    }]))
    const m = await activate(true)
    const { substitutes } = await import('../src/core/equipment.js')
    const { recommendationFor } = await import('../src/data/movementRecommendations.js')
    for (const [eq,[slug]] of Object.entries(confirmed)) {
      const raw='equipment:'+eq, id='preset:'+slug
      expect(substitutes(id)).toEqual(old[raw].pattern.map(m.canonicalMovementId))
      expect(recommendationFor(raw)).toEqual(old[raw].rec)
      expect(recommendationFor(id)).toEqual(old[raw].rec)
    }
  })
  it('round-trips each independent action ID in gym-free exported/imported plans, never attaches machine placement', async () => {
    const m=await activate(true)
    const { buildPlanPrompt, extractJson, parsePlanText }=await import('../src/core/planExchange.js')
    const moves=distinct.map(eq=>({id:'equipment:'+eq,name:m.movementName('equipment:'+eq),target:'3 组',pointId:eq}))
    const scheme={id:'test',profileId:'p',entryType:'planScheme',active:true,days:{1:{moves}}}
    const options=m.movementOptions([], {gymMode:'generic'})
    const doc={profiles:[{id:'p',gymMode:'generic'}],sets:[],plans:[scheme],movements:[]}
    const sample=extractJson(buildPlanPrompt({document:doc,scheme,mode:'day',weekday:1,gymMode:'generic'}))
    expect(sample.moves.map(x=>x.id)).toEqual(moves.map(x=>x.id))
    expect(sample.moves.every(x=>!x.pointId)).toBe(true)
    const parsed=parsePlanText(JSON.stringify({moves}),{existingMovements:options,gymMode:'generic'})
    expect(parsed.error).toBeUndefined()
    expect(parsed.days[1].moves.map(x=>x.id)).toEqual(moves.map(x=>x.id))
    expect(parsed.days[1].moves.every(x=>!x.pointId && !x.isNew)).toBe(true)
    expect(parsePlanText(JSON.stringify({moves:[{name:'不存在',id:'equipment:eq-fake'}]}),{existingMovements:options,gymMode:'generic'}).error).toBeTruthy()
    for (const [eq,[slug]] of Object.entries(confirmed)) {
      const raw='equipment:'+eq
      const imported=parsePlanText(JSON.stringify({moves:[{name:m.movementName(raw),id:raw,pointId:eq}]}),{existingMovements:options,gymMode:'generic'})
      expect(imported.error).toBeUndefined()
      expect(imported.days[1].moves[0]).toMatchObject({id:'preset:'+slug,isNew:false})
      expect(imported.days[1].moves[0].pointId).toBeUndefined()
    }
  })
  it('a captured old raw plan slot matches a canonical slot only within the same scheme, day and owner', async () => {
    const m=await activate(true)
    const { dayPlan, planSetIntentFields }=await import('../src/core/plans.js')
    const profile={id:'p',gymMode:'generic'}
    const day='2026-12-14'
    for (const [eq,[slug,mode]] of Object.entries(confirmed)) {
      const canonical='preset:'+slug, raw='equipment:'+eq
      const move={id:canonical,targetSets:3,name:m.movementName(raw)}
      const scheme={id:'scheme',profileId:'p',entryType:'planScheme',active:true,days:{1:{moves:[move]}}}
      const oldSlot=JSON.stringify(['scheme',1,raw])
      const newSlot=JSON.stringify(['scheme',1,canonical])
      const wrongScheme=JSON.stringify(['other',1,raw]), wrongDay=JSON.stringify(['scheme',2,raw])
      const base={profileId:'p',day,movementId:raw,equipmentId:eq,mode,weight:10,reps:10}
      const sets=[
        {...base,id:'old',planSlotId:oldSlot},
        {...base,id:'new',planSlotId:newSlot},
        {...base,id:'otherScheme',planSlotId:wrongScheme},
        {...base,id:'otherDay',planSlotId:wrongDay},
        {...base,id:'otherOwner',profileId:'q',planSlotId:oldSlot},
        {...base,id:'wrongAction',planSlotId:JSON.stringify(['scheme',1,'preset:machine-curl'])},
        {...base,id:'unassigned',planSlotId:null},
        {...base,id:'malformed',planSlotId:'[]'},
      ].map(Object.freeze)
      const document={profiles:[profile],plans:[scheme],sets}
      expect(dayPlan(document,'p',day).moves[0].rows.map(x=>x.id)).toEqual(['old','new'])
      expect(dayPlan(document,'p',day).moves[0].done).toBe(2)
      expect(planSetIntentFields({document,profile,ctx:{profileId:'p',day,planSlotId:oldSlot},day})).toEqual({planIntentVersion:1,planSlotId:oldSlot})
      expect(planSetIntentFields({document,profile,ctx:{profileId:'p',day,planSlotId:wrongScheme},day})).toEqual({planIntentVersion:1,planSlotId:null})
      const legacyScheme={...scheme,days:{1:{moves:[{...move,id:raw}]}}}
      const reversed={...document,plans:[legacyScheme]}
      expect(dayPlan(reversed,'p',day).moves[0].rows.map(x=>x.id)).toEqual(['old','new'])
      expect(planSetIntentFields({document:reversed,profile,ctx:{profileId:'p',day,planSlotId:newSlot},day})).toEqual({planIntentVersion:1,planSlotId:newSlot})
      expect(sets[0].movementId).toBe(raw)
      expect(sets[0].planSlotId).toBe(oldSlot)
    }
  })
})
