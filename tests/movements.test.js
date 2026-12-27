import { describe, expect, it } from 'vitest'

import {
  canonicalMovementId,
  defaultMode,
  describeSet,
  describeSetWeight,
  equipmentAlias,
  equipmentMoves,
  PRESETS, equipmentOnlyMovements,
  isPerSide,
  isTimed,
  movementForEquipment,
  movementName,
  movementOptions,
} from '../src/core/movements.js'
import { alternatives, categoryOf, equipmentBodyParts, mapBodyCategories, filterEquipment, hintsFor, lastRecordOn, resolveEquipmentForMove } from '../src/core/equipment.js'
import { emptyDocument, makeSet, withSet } from '../src/core/schema.js'

describe('动作别名归一化', () => {
  it('唯一对应预设动作的器械归一化为 preset:*', () => {
    expect(equipmentAlias('equipment:eq-08')).toBe('preset:chest-supported-row')
    expect(equipmentAlias('equipment:eq-29')).toBe('preset:bench-press')
    expect(equipmentAlias('equipment:eq-03b')).toBe('preset:seated-cable-row')
    expect(equipmentAlias('equipment:eq-26')).toBe('preset:leg-press')
    expect(canonicalMovementId('equipment:eq-08')).toBe('preset:chest-supported-row')
  })

  it('没有对应预设的器械动作保持 equipment:eq-XX', () => {
    for (const id of ['eq-16', 'eq-11', 'eq-12', 'eq-37']) {
      expect(equipmentAlias(`equipment:${id}`)).toBe('')
      expect(canonicalMovementId(`equipment:${id}`)).toBe(`equipment:${id}`)
    }
  })

  it('多动作器械不做别名，避免猜错动作', () => {
    expect(equipmentAlias('equipment:eq-05')).toBe('')
    expect(equipmentAlias('equipment:eq-03')).toBe('')
    expect(equipmentAlias('equipment:eq-15')).toBe('')
    expect(equipmentMoves('eq-05')).toEqual(['preset:pec-deck-fly', 'preset:machine-reverse-fly'])
    expect(equipmentMoves('eq-15')).toEqual(['preset:seated-leg-curl', 'preset:leg-extension'])
  })

  it('倒蹬与坐姿腿屈伸可正确解析到对应器械', () => {
    expect(resolveEquipmentForMove([], { profileId: 'he', move: { id: 'preset:leg-press', name: '倒蹬' } })).toBe('eq-26')
    expect(resolveEquipmentForMove([], { profileId: 'he', move: { id: 'preset:leg-extension', name: '坐姿腿屈伸' } })).toBe('eq-15')
  })

  it('preset 与 custom 原样返回', () => {
    expect(canonicalMovementId('preset:lat-pulldown')).toBe('preset:lat-pulldown')
    expect(canonicalMovementId('custom:abc')).toBe('custom:abc')
    expect(canonicalMovementId(undefined)).toBeUndefined()
  })
})

describe('从器械进入记组', () => {
  it('单动作器械直接得到预设动作', () => {
    expect(movementForEquipment('eq-29')).toBe('preset:bench-press')
    expect(movementForEquipment('eq-16')).toBe('equipment:eq-16')
    expect(movementForEquipment('eq-05', 'preset:machine-reverse-fly')).toBe('preset:machine-reverse-fly')
  })

  it('动作名与默认计重方式', () => {
    expect(movementName('preset:bench-press')).toBe('平板杠铃卧推')
    expect(movementName('equipment:eq-16')).toBe('器械臀桥')
    expect(movementName('custom:x', [{ id: 'custom:x', name: '单臂器械划船' }])).toBe('单臂器械划船')
    expect(defaultMode('preset:dumbbell-curl', 'eq-31')).toBe('dumbbell')
    expect(defaultMode('preset:smith-squat', 'eq-30a')).toBe('plates')
    expect(defaultMode('equipment:eq-12', 'eq-12')).toBe('plates')
    expect(defaultMode('preset:bench-press', 'eq-29')).toBe('plates')
  })

  it('计时与单侧标记', () => {
    expect(isTimed('preset:plank')).toBe(true)
    expect(isTimed('preset:bench-press')).toBe(false)
    expect(isPerSide('preset:dumbbell-row')).toBe(true)
  })

  it('动作选择器含预设、器械自身动作与自定义动作', () => {
    const options = movementOptions([{ id: 'custom:x', name: '单臂器械划船' }])
    expect(options).toHaveLength(PRESETS.length + equipmentOnlyMovements().length + 1)
    expect(options.some((o) => o.id === 'equipment:eq-16')).toBe(true)
    expect(options.some((o) => o.id === 'equipment:eq-r01')).toBe(false)  })
})

describe('一组记录的展示文本', () => {
  const base = { movementId: 'preset:bench-press', perSide: false }
  it('按计重方式给出可读文本', () => {
    expect(describeSet({ ...base, mode: 'total', weight: 40, reps: 12 })).toBe('40 kg × 12 次')
    expect(describeSet({ ...base, mode: 'plates', weight: 20, reps: 12 })).toBe('20 kg/侧 × 12 次')
    expect(describeSet({ ...base, mode: 'dumbbell', weight: 10, reps: 12 })).toBe('10 kg/只 × 12 次')
    expect(describeSet({ ...base, mode: 'assisted', weight: 15, reps: 12 })).toBe('助力 15 kg × 12 次')
    expect(describeSet({ ...base, mode: 'bar', weight: null, reps: 12 })).toBe('空杆 × 12 次')
    expect(describeSet({ ...base, movementId: 'preset:plank', mode: 'body', weight: null, reps: 45 })).toBe('自重 × 45 秒')
    expect(describeSet({ ...base, movementId: 'preset:dumbbell-row', mode: 'dumbbell', weight: 12, reps: 10, perSide: true })).toBe('12 kg/只 × 每侧 10 次')
    expect(describeSet({ ...base, mode: 'total', weight: null, reps: null })).toBe('重量未填 × 次数未填')
  })
  it('代记使用明确总重且上次重量保留原计重方式，不改变旧记录展示', () => {
    expect(describeSet({ ...base, mode: 'total', weight: 40, reps: 12 }, { explicitTotal: true })).toBe('40 kg 总重 × 12 次')
    expect(describeSetWeight({ mode: 'plates', weight: 20 }, { explicitTotal: true })).toBe('20 kg/侧')
    expect(describeSetWeight({ mode: 'dumbbell', weight: 10 }, { explicitTotal: true })).toBe('10 kg/只')
    expect(describeSetWeight({ mode: 'assisted', weight: 15 }, { explicitTotal: true })).toBe('助力 15 kg')
    expect(describeSetWeight({ mode: 'bar', weight: null }, { explicitTotal: true })).toBe('空杆')
    expect(describeSetWeight({ mode: 'body', weight: null }, { explicitTotal: true })).toBe('自重')
    expect(describeSet({ movementId: 'preset:farmers-walk', mode: 'dumbbell', weight: 12, reps: 30 })).toBe('12 kg/只 × 30 米')
    expect(describeSet({ movementId: 'preset:plank', mode: 'body', weight: null, reps: null })).toBe('自重 × 时长未填')
  })
})

describe('器械检索与替代', () => {
  it('部位归类覆盖全部器械', () => {
    const counts = new Map()
    for (const item of filterEquipment()) counts.set(categoryOf(item), (counts.get(categoryOf(item)) || 0) + 1)
    expect(counts.get('待核')).toBeUndefined()
    expect([...counts.values()].reduce((a, b) => a + b, 0)).toBe(50)
  })

  it('筛选与搜索', () => {
    expect(filterEquipment({ category: '胸' }).every((item) => categoryOf(item) === '胸')).toBe(true)
    expect(filterEquipment({ query: '下拉' }).length).toBeGreaterThan(3)
    expect(filterEquipment({ query: 'A01' }).map((i) => i.id)).toEqual(['eq-09'])
    expect(filterEquipment({ category: '胸', query: '不存在的器械' })).toEqual([])
  })

  it('地图只暴露真实训练部位，综合及自由重量器械按实际支持动作匹配，收纳仍可搜索', () => {
    expect(mapBodyCategories().map((entry) => entry.key)).toEqual(['胸', '背', '肩', '臂', '腹', '臀', '腿'])
    const all = filterEquipment({ bodyFilter: true })
    expect(all).toHaveLength(50)
    const combined = all.find((item) => item.name === '综合训练器')
    const cable = all.find((item) => item.name === '独立龙门架')
    const storage = all.find((item) => categoryOf(item) === '收纳')
    expect(equipmentBodyParts(combined)).toEqual(['胸', '背', '肩', '臂', '腹', '臀'])
    expect(equipmentBodyParts(cable)).toEqual(['胸', '背', '肩', '臂', '腹', '臀'])
    expect(equipmentBodyParts(storage)).toEqual([])
    expect(filterEquipment({ bodyFilter: true, category: '肩' })).toContain(combined)
    expect(filterEquipment({ bodyFilter: true, category: '臂' })).toContain(cable)
    expect(filterEquipment({ bodyFilter: true, category: '胸' })).toContain(all.find((item) => item.id === 'eq-31'))
    expect(filterEquipment({ bodyFilter: true, query: '绳索侧平举' })).toContain(cable)
    expect(filterEquipment({ bodyFilter: true, query: storage.displayCode })).toContain(storage)
    for (const entry of mapBodyCategories()) expect(filterEquipment({ bodyFilter: true, category: entry.key })).toHaveLength(entry.count)
  })

  it('动作要点可取到', () => {
    const eq29 = filterEquipment({ query: 'F01' })[0]
    expect(hintsFor(eq29).lines.length).toBe(3)
    expect(hintsFor(eq29).category).toBe('胸')
  })

  it('📍 目标：个人常用器械 > 计划指定 > 动作自带 > 支持该动作的器械', () => {
    let doc = emptyDocument()
    doc = withSet(doc, makeSet({ profileId: 'p1', day: '2026-12-10', movementId: 'preset:lat-pulldown', movementName: '高位下拉', equipmentId: 'eq-22', mode: 'total', weight: 30, reps: 12 }))
    // 有个人历史记录：优先回到实际练过的那台，模板写死的 pointId 不再抢回来
    expect(resolveEquipmentForMove(doc.sets, { profileId: 'p1', move: { id: 'preset:lat-pulldown' } })).toBe('eq-22')
    expect(resolveEquipmentForMove(doc.sets, { profileId: 'p1', move: { id: 'preset:lat-pulldown', pointId: 'eq-03a-2' } })).toBe('eq-22')
    // 从没练过：模板 pointId 兜底推荐
    expect(resolveEquipmentForMove([], { profileId: 'p1', move: { id: 'preset:lat-pulldown', pointId: 'eq-03a-2' } })).toBe('eq-03a-2')
    // 别人的记录不算数
    expect(resolveEquipmentForMove(doc.sets, { profileId: 'p2', move: { id: 'preset:lat-pulldown', pointId: 'eq-03a-2' } })).toBe('eq-03a-2')
    expect(resolveEquipmentForMove(doc.sets, { profileId: 'p1', move: { id: 'equipment:eq-16' } })).toBe('eq-16')
    expect(resolveEquipmentForMove([], { profileId: 'p1', move: { id: 'preset:bench-press' } })).toBe('eq-29')
  })

  it('替代器械按同动作 > 同部位 > 同肌群排序，并带上次记录', () => {
    let doc = emptyDocument()
    doc = withSet(doc, makeSet({ profileId: 'p1', day: '2026-12-10', movementId: 'preset:chest-supported-row', movementName: '胸托划船', equipmentId: 'eq-42', mode: 'total', weight: 35, reps: 12 }))
    const list = alternatives(doc.sets, { profileId: 'p1', movementId: 'preset:chest-supported-row', equipmentId: 'eq-08', mode: 'total' })
    expect(list.length).toBeGreaterThan(2)
    expect(list[0].reason).toBe('同动作')
    expect(list[0].item.id).toBe('eq-42')
    expect(list[0].last.weight).toBe(35)
    expect(list.some((c) => c.item.id === 'eq-08')).toBe(false)
    expect(list.some((c) => categoryOf(c.item) === '收纳')).toBe(false)
    expect(list.some((c) => c.item.id === 'eq-r01')).toBe(false)
  })

  it('上次记录严格匹配动作与计重方式，不退回其他动作', () => {
    let doc = emptyDocument()
    doc = withSet(doc, makeSet({ profileId: 'p1', day: '2026-12-01', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight: 40, reps: 12 }))
    doc = withSet(doc, makeSet({ profileId: 'p1', day: '2026-12-08', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'plates', weight: 20, reps: 12 }))
    const strict = lastRecordOn(doc.sets, { profileId: 'p1', equipmentId: 'eq-29', movementId: 'preset:bench-press', mode: 'total' })
    expect(strict.weight).toBe(40)
    const fallback = lastRecordOn(doc.sets, { profileId: 'p1', equipmentId: 'eq-29', movementId: 'preset:lat-pulldown', mode: 'total' })
    expect(fallback).toBeNull()
    expect(lastRecordOn(doc.sets, { profileId: 'p1', equipmentId: '' })).toBeNull()
  })
})
