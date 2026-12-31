import { describe, expect, it } from 'vitest'
import { EQUIPMENT_BY_ID, canonicalMovementId, defaultMode, equipmentMoves, movementForEquipment, movementOptions, movementName, trainingMovementOptions } from '../src/core/movements.js'
import { exactMovementForEquipment, movementFamilies } from '../src/core/movementPresentation.js'
import { filterEquipment, hintsFor, hintsForMove, targetMusclesText, locationText } from '../src/core/equipment.js'
import { portraitBounds, stationLines } from '../src/data/portraitMap.js'
import { recommendationFor, recommendationText } from '../src/data/movementRecommendations.js'

describe('eq-35 correction and independent cable exercise', () => {
  it('uses the corrected map station without reclassifying the legacy movement ID', () => {
    const station = EQUIPMENT_BY_ID['eq-35']
    expect(station.name).toBe('挂片上斜推胸机')
    expect(station.actionName).toBe('挂片上斜推胸')
    expect(station.primaryMuscles).toEqual(['胸大肌'])
    expect(station.muscleNote).toBe('胸大肌上束')
    expect(station.bounds).toEqual({ x: 1135, y: 625, width: 110, height: 130 })
    expect(portraitBounds('eq-35')).toEqual({ x: 268, y: 317, width: 21.5, height: 92 })
    expect(stationLines('eq-35')).toEqual(['上斜', '推胸'])
    expect(targetMusclesText(station)).toBe('胸大肌上束')
    expect(hintsFor(station)).toEqual({
      category: '胸',
      lines: [
        '座椅高度：调至把手对齐胸口中部（约乳头线偏上），避免座椅过低导致肩前束代偿。',
        '发力姿态：双脚踩实地面，沉肩贴紧靠背，微挺胸但不要大幅度起桥。',
        '动作轨迹：大臂与躯干呈 45°–60° 夹角，向上推起的同时顺着器械弧线向中间内收挤压上胸；下放放慢控制，回落至底部不停顿借力、不砸限位。',
      ],
    })
    for (const q of ['上斜', '推胸', '挂片', '挂片上斜推胸机', 'Newtech', 'Plate Loaded Incline']) {
      expect(filterEquipment({ query: q }).map(e => e.id)).toContain('eq-35')
    }
    expect(equipmentMoves('eq-35')).toEqual(['preset:machine-chest-press'])
    expect(movementForEquipment('eq-35')).toBe('preset:machine-chest-press')
    expect(defaultMode('preset:machine-chest-press','eq-35')).toBe('plates')
    expect(defaultMode('preset:pec-deck-fly','eq-35')).toBe('plates')
    expect(canonicalMovementId('equipment:eq-35')).toBe('preset:pec-deck-fly')
    expect(movementName('equipment:eq-35')).toBe('挂片夹胸机')
  })
  it('offers two independent exercises on eq-03d, with exact identities and no fabricated recommendation', () => {
    const ids = equipmentMoves('eq-03d')
    expect(ids).toContain('preset:cable-crunch')
    expect(ids).toContain('preset:rope-crunch')
    expect(ids.indexOf('preset:rope-crunch')).toBe(ids.indexOf('preset:cable-crunch')+1)
    expect(exactMovementForEquipment('eq-03d','绳索卷腹')).toBe('preset:rope-crunch')
    expect(exactMovementForEquipment('eq-03d','跪姿绳索卷腹')).toBe('preset:cable-crunch')
    expect(movementOptions().filter(m=>m.name==='绳索卷腹')).toEqual([{id:'preset:rope-crunch',name:'绳索卷腹'}])
    expect(trainingMovementOptions().some(m=>m.id==='preset:rope-crunch')).toBe(true)
    const display = ids.filter(id=>['preset:rope-crunch','preset:cable-crunch'].includes(id)).map(value=>({value,label:movementName(value)}))
    expect(movementFamilies(display)).toHaveLength(2)
    expect(hintsForMove('preset:rope-crunch')).toMatchObject({category:'腹',lines:expect.arrayContaining([expect.any(String)])})
    expect(targetMusclesText(EQUIPMENT_BY_ID['eq-03d'],'preset:rope-crunch')).toBe('腹直肌')
    expect(locationText(EQUIPMENT_BY_ID['eq-03d'])).toBe('地图上方中间，带引体杆')
    expect(defaultMode('preset:rope-crunch','eq-03d')).toBe('total')
    expect(recommendationFor('preset:rope-crunch')).toBeNull()
    expect(recommendationText('preset:rope-crunch')).toBe('暂无推荐次数')
    expect(canonicalMovementId('preset:cable-crunch')).toBe('preset:cable-crunch')
  })
})
