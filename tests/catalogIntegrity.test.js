import { describe, expect, it } from 'vitest'
import { EQUIPMENT, PRESETS, PRESET_BY_ID, equipmentMoves, movementOptions, canonicalMovementId, defaultMode, bindLegacyMovements, describeSet } from '../src/core/movements.js'
import { alternatives, patterns, filterEquipment, hintsForMove, resolveEquipmentForMove } from '../src/core/equipment.js'
import { activeScheme, activateScheme, dayPlan } from '../src/core/plans.js'
import { movementPickerOptions } from '../src/components/movementPicker.js'
import { movementAliases } from '../src/core/movementAliases.js'

describe('目录与旧记录', () => {
  it('编号、别名、动作和站位一致', () => {
    const keys = new Map()
    for (const p of PRESETS) {
      for (const name of [p.name, ...movementAliases(p.id)]) {
        expect(keys.get(name) || p.id).toBe(p.id)
        keys.set(name,p.id)
      }
      if (p.muscles) expect(hintsForMove(p.id)?.lines.length).toBeGreaterThan(0)
    }
    expect(new Set(PRESETS.map(p=>p.id)).size).toBe(PRESETS.length)
    for (const station of EQUIPMENT) {
      const ids = equipmentMoves(station.id)
      expect(new Set(ids).size).toBe(ids.length)
      for (const slug of station.suggestedMoves || []) expect(PRESET_BY_ID['preset:'+slug]).toBeTruthy()
      if (station.parentId) expect(equipmentMoves(station.parentId)).toEqual(expect.arrayContaining(ids))
    }
    for (const id of patterns.flat()) expect(movementOptions().some(m=>m.id===id),id).toBe(true)
    expect(canonicalMovementId('equipment:eq-33a')).toBe('preset:dumbbell-bench-press')
  })
  it('同名自定义举腿显示一次，保留不同人的组数和旧记录', () => {
    const movements = [{id:'custom:old',name:'悬垂举腿'}]
    bindLegacyMovements(movements)
    try {
      const id='preset:hanging-leg-raise'
      expect(movementOptions(movements).filter(m=>m.name==='悬垂举腿')).toHaveLength(1)
      expect(defaultMode('custom:old')).toBe('body')
      expect(resolveEquipmentForMove([],{profileId:'a',move:{id}})).toBe('eq-03d')
      const sets = ['a','b'].flatMap((profileId,i)=>(i?[5,5,3]:[7,6,4]).map(reps=>({profileId,reps,mode:'body',weight:null,day:'2026-12-18',movementId:'custom:old',equipmentId:'eq-03d'})))
      const plans=['a','b'].map(profileId=>({entryType:'planScheme',profileId,active:true,days:{5:{moves:[{id,target:'3 组'}]}}}))
      for(const profile of ['a','b']){
        const m=dayPlan({plans,sets},profile,'2026-12-18').moves[0]
        expect(m.done).toBe(3)
        expect(m.rows.map(r=>r.reps)).toEqual(profile==='a'?[7,6,4]:[5,5,3])
      }
      expect(sets.every(s=>s.movementId==='custom:old')).toBe(true)
    } finally {bindLegacyMovements([])}
  })
  it('地图搜索、部位、替代和计量',()=>{
    for(const query of ['悬锤举腿','抬腿','练下腹'])expect(filterEquipment({query,category:'腹',bodyFilter:true}).some(i=>i.id==='eq-03d')).toBe(true)
    expect(movementPickerOptions(movementOptions()).items.find(i=>i.label==='悬垂举腿').category).toBe('腹部')
    const ids=alternatives([],{profileId:'a',equipmentId:'eq-03d',movementId:'preset:cable-lateral-raise'}).map(x=>x.item.id)
    expect(ids).toContain('eq-20')
    expect(ids).not.toContain('eq-11')
    expect(describeSet({movementId:'preset:farmers-walk',mode:'dumbbell',weight:10,reps:30})).toContain('30 米')
  })
  it('指定开始日期的计划之后持续生效，旧方案保留，可主动切换',()=>{
    const people=['a','b']
    const dates=['2026-12-20','2026-12-21','2026-12-27','2026-12-28','2027-01-04','2027-12-31']
    const doc={sets:[],plans:people.flatMap(profileId=>{
      const base={entryType:'planScheme',profileId,id:'old-'+profileId,active:false,days:{}}
      return [base,{...base,id:'new-'+profileId,active:true,previousSchemeId:base.id,weekStart:'2026-12-21'}]
    })}
    for(const person of people){
      expect(dates.map(date=>dayPlan(doc,person,date).scheme.id)).toEqual(['old-'+person,...dates.slice(1).map(()=> 'new-'+person)])
      expect(activeScheme(doc,person,'2026-12-28').id).toBe('new-'+person)
    }
    const switched=activateScheme(doc,'old-a')
    expect(dayPlan(switched,'a','2027-01-04').scheme.id).toBe('old-a')
    expect(dayPlan(switched,'b','2027-01-04').scheme.id).toBe('new-b')
    expect(doc.plans).toHaveLength(4)
  })
})
