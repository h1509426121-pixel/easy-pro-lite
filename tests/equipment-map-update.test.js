import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { movementPickerOptions } from '../src/components/movementPicker.js'
import { alternatives, categoryOf, equipmentLabel, equipmentSupports, filterEquipment, hintsFor, lastRecordOn, resolveEquipmentForMove, targetMusclesText } from '../src/core/equipment.js'
import { growthKey } from '../src/core/growth.js'
import { EQUIPMENT, EQUIPMENT_BY_ID, canonicalMovementId, defaultMode, movementForEquipment, movementOptions } from '../src/core/movements.js'
import { matchMovement } from '../src/core/planExchange.js'
import { makeSet } from '../src/core/schema.js'
import { recommendationText } from '../src/data/movementRecommendations.js'
import { PORTRAIT_STATIONS, portraitBounds, stationLines } from '../src/data/portraitMap.js'

const row = EQUIPMENT_BY_ID['eq-42']
const fly = EQUIPMENT_BY_ID['eq-44']
const rowMove = 'preset:chest-supported-row'
const flyMove = 'preset:lower-chest-fly'
const overlap = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
const svg = readFileSync(new URL('../src/assets/floorplan.svg', import.meta.url), 'utf8')

describe('A 区器械调整：保留原训练身份，新增独立下胸飞鸟', () => {
  it('器械 ID 与编号均不重复，竖版地图对每台器械都有坐标', () => {
    expect(new Set(EQUIPMENT.map(e => e.id)).size).toBe(EQUIPMENT.length)
    expect(new Set(EQUIPMENT.map(e => e.displayCode)).size).toBe(EQUIPMENT.length)
    expect(Object.keys(PORTRAIT_STATIONS).sort()).toEqual(EQUIPMENT.map(e => e.id).sort())
    expect(row.displayCode).toBe('A08')
    expect(row.legacyCodes).toEqual(['42'])
    expect(fly.displayCode).toBe('A11')
    expect(canonicalMovementId('equipment:eq-42')).toBe(rowMove)
    expect(canonicalMovementId('equipment:eq-44')).toBe(flyMove)
  })

  it('竖屏下胸飞鸟占据原位置，划船在推肩右边，且新位置不叠其他器械', () => {
    expect(portraitBounds(fly.id)).toEqual({ x: 42, y: 178, width: 31, height: 108 })
    expect(stationLines(fly.id)).toEqual(['下胸', '飞鸟'])
    const shoulder = portraitBounds('eq-11')
    const moved = portraitBounds(row.id)
    expect(moved.y).toBe(shoulder.y)
    expect(moved.x).toBeGreaterThan(shoulder.x + shoulder.width)
    for (const id of [row.id, fly.id]) {
      for (const other of EQUIPMENT.filter(e => e.id !== id)) {
        expect(overlap(portraitBounds(id), portraitBounds(other.id)), id + ' / ' + other.id).toBe(false)
      }
    }
  })

  it('原始平面图与可点击坐标一致，新增与移动的位置无重叠', () => {
    expect(fly.bounds).toEqual({ x: 257.5, y: 450, width: 105, height: 115 })
    expect(row.bounds.y).toBe(EQUIPMENT_BY_ID['eq-11'].bounds.y)
    expect(row.bounds.x).toBeGreaterThan(EQUIPMENT_BY_ID['eq-11'].bounds.x + EQUIPMENT_BY_ID['eq-11'].bounds.width)
    for (const item of [row, fly]) {
      const block = svg.split('<g id="' + item.id + '"')[1].split('</g>')[0]
      expect(block).toContain('data-code="' + item.displayCode + '"')
      const match = block.match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/)
      expect(match.slice(1).map(Number)).toEqual([item.bounds.x, item.bounds.y, item.bounds.width, item.bounds.height])
      expect(svg.split('<g id="' + item.id + '"')).toHaveLength(2)
      for (const other of EQUIPMENT.filter(e => e.id !== item.id && e.bounds)) {
        expect(overlap(item.bounds, other.bounds), item.id + ' / ' + other.id).toBe(false)
      }
    }
  })

  it('搜索、分类、动作详情及推荐都指向正确器械', () => {
    for (const query of ['下胸', '下胸夹胸', 'FWHM014', 'lower chest fly']) {
      expect(filterEquipment({ query }).map(e => e.id)).toContain(fly.id)
    }
    expect(categoryOf(fly)).toBe('胸')
    expect(categoryOf(row)).toBe('背')
    expect(filterEquipment({ category: '背' }).map(e => e.id)).not.toContain(fly.id)
    expect(filterEquipment({ category: '胸' }).map(e => e.id)).not.toContain(row.id)
    expect(equipmentLabel(row)).toContain('推肩机右侧')
    expect(hintsFor(fly).lines).toHaveLength(3)
    expect(targetMusclesText(fly)).toContain('胸大肌（偏下部）')
    expect(movementForEquipment(fly.id)).toBe(flyMove)
    expect(defaultMode(flyMove, fly.id)).toBe('total')
    expect(recommendationText(flyMove)).toBe('10–15 次')
    expect(equipmentSupports(row.id, flyMove)).toBe(false)
    expect(equipmentSupports(fly.id, rowMove)).toBe(false)
  })

  it('新动作可加入周计划、自由训练及导入，继续沿用原动作的地图定位', () => {
    const options = movementOptions([])
    expect(options.filter(o => o.id === flyMove)).toEqual([{ id: flyMove, name: fly.actionName }])
    expect(movementPickerOptions(options).items.find(o => o.value === flyMove)).toMatchObject({ category: '胸部' })
    expect(matchMovement('下胸飞鸟', options)?.id).toBe(flyMove)
    expect(resolveEquipmentForMove([], { profileId: 'p1', move: { id: flyMove } })).toBe(fly.id)
    expect(resolveEquipmentForMove([], { profileId: 'p1', move: { id: rowMove, pointId: row.id } })).toBe(row.id)
  })

  it('原划船训练记录仍归属于原器械，不为新飞鸟填充历史重量及进步记录', () => {
    const legacy = makeSet({ profileId: 'p1', day: '2026-12-10', movementId: 'equipment:eq-42', movementName: '胸托划船', equipmentId: row.id, mode: 'total', weight: 35, reps: 12 })
    const next = makeSet({ profileId: 'p1', day: '2026-12-19', movementId: flyMove, movementName: fly.actionName, equipmentId: fly.id, mode: 'total', weight: 10, reps: 12 })
    expect(lastRecordOn([legacy], { profileId: 'p1', equipmentId: row.id, movementId: rowMove })).toBe(legacy)
    expect(lastRecordOn([legacy], { profileId: 'p1', equipmentId: fly.id, movementId: flyMove })).toBeNull()
    expect(resolveEquipmentForMove([legacy], { profileId: 'p1', move: { id: rowMove } })).toBe(row.id)
    expect(resolveEquipmentForMove([legacy], { profileId: 'p1', move: { id: flyMove } })).toBe(fly.id)
    expect(growthKey(legacy)).not.toBe(growthKey(next))
    const alternativesForRow = alternatives([legacy], { profileId: 'p1', equipmentId: 'eq-08', movementId: rowMove, mode: 'total' })
    expect(alternativesForRow.find(c => c.item.id === row.id)).toMatchObject({ reason: '同动作', last: legacy })
    expect(alternativesForRow.some(c => c.item.id === fly.id)).toBe(false)
    const alternativesForChest = alternatives([], { profileId: 'p1', equipmentId: 'eq-05', movementId: 'preset:pec-deck-fly' })
    expect(alternativesForChest.find(c => c.item.id === fly.id)?.reason).toBe('同部位')
  })
})
