import { describe, expect, it } from 'vitest'
import { EQUIPMENT_BY_ID, canonicalMovementId, defaultMode, equipmentMoves, movementForEquipment, movementOptions, movementName, trainingMovementOptions } from '../src/core/movements.js'
import { exactMovementForEquipment, movementFamilies } from '../src/core/movementPresentation.js'
import { hintsForMove, targetMusclesText, locationText } from '../src/core/equipment.js'
import { recommendationFor, recommendationText } from '../src/data/movementRecommendations.js'

describe('eq-35 correction and independent cable exercise', () => {
  it('uses the corrected map station without reclassifying the legacy movement ID', () => {
    const station = EQUIPMENT_BY_ID['eq-35']
    expect(station.name).toBe('挂片上斜推胸机')
    expect(station.primaryMuscles).toEqual(['胸大肌'])
    expect(station.muscleNote).toBe('胸大肌锁骨部')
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
