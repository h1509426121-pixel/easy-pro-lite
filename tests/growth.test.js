import { describe, expect, it } from 'vitest'

import { growthDelta, growthEligible, growthKey, growthSummary, movementSeries } from '../src/core/growth.js'

const base = { profileId: 'p1', movementId: 'preset:bench-press', equipmentId: 'eq-29', mode: 'total', perSide: false, note: '' }
const set = (id, day, weight, reps, extra = {}) => ({ id, day, weight, reps, ...base, ...extra })

describe('同条件进步判定', () => {
  it('必须标了器械、重量与次数有效、备注不含待确认', () => {
    expect(growthEligible(set('a', '2026-12-01', 40, 12))).toBe(true)
    expect(growthEligible(set('b', '2026-12-01', 40, 12, { equipmentId: '' }))).toBe(false)
    expect(growthEligible(set('c', '2026-12-01', 40, 12, { note: '计重口径和次数待确认' }))).toBe(false)
    expect(growthEligible(set('d', '2026-12-01', 40, 12, { note: '估计约 5 kg' }))).toBe(false)
    expect(growthEligible(set('e', '2026-12-01', null, 12))).toBe(false)
    expect(growthEligible(set('f', '2026-12-01', 40, null))).toBe(false)
    expect(growthEligible(set('g', '2026-12-01', 40, 12, { setType: 'warmup' }))).toBe(false)
    expect(growthEligible(set('h', '2026-12-01', 40, 12, { mode: 'bar' }))).toBe(false)
    expect(growthEligible(set('empty-bar', '2026-12-01', null, 12, { mode: 'bar' }))).toBe(true)
    expect(growthEligible(set('bodyweight', '2026-12-01', null, 12, { mode: 'body' }))).toBe(true)
    expect(growthEligible(set('i', '2026-12-01', null, 45, { mode: 'body', movementId: 'preset:plank' }), { timed: true })).toBe(true)
  })

  it('对比键含人、归一化动作、器械、计重方式与 perSide', () => {
    const a = set('a', '2026-12-01', 40, 12)
    expect(growthKey(a)).toBe(growthKey(set('b', '2026-12-02', 45, 10)))
    expect(growthKey(a)).not.toBe(growthKey({ ...a, equipmentId: 'eq-28' }))
    expect(growthKey(a)).not.toBe(growthKey({ ...a, mode: 'plates' }))
    expect(growthKey(a)).not.toBe(growthKey({ ...a, perSide: true }))
    expect(growthKey({ ...a, movementId: 'equipment:eq-08', equipmentId: 'eq-08' })).not.toBe(growthKey(a))
  })
})

describe('近期进步汇总', () => {
  it('同次数重量上涨', () => {
    const rows = [set('a', '2026-12-01', 40, 12), set('b', '2026-12-08', 42.5, 12)]
    const [result] = growthSummary(rows, { start: '2026-12-08', end: '2026-12-08' })
    expect(result.type).toBe('weight')
    expect(result.from).toBe(40)
    expect(result.to).toBe(42.5)
    expect(result.delta).toBe(2.5)
    expect(result.message).toBe('新纪录 · 同次数重量 +2.5 kg')
    expect(result.set.id).toBe('b')
  })

  it('同重量次数提升', () => {
    const rows = [set('a', '2026-12-01', 40, 10), set('b', '2026-12-08', 40, 12)]
    const [result] = growthSummary(rows, { start: '2026-12-08', end: '2026-12-08' })
    expect(result.type).toBe('reps')
    expect(result.message).toBe('新纪录 · 同重量次数 +2 次')
  })

  it('助力减少也算进步', () => {
    const rows = [set('a', '2026-12-01', 20, 12, { mode: 'assisted' }), set('b', '2026-12-08', 15, 12, { mode: 'assisted' })]
    const [result] = growthSummary(rows, { start: '2026-12-08', end: '2026-12-08' })
    expect(result.type).toBe('assistance')
    expect(result.message).toBe('新纪录 · 助力 −5 kg')
  })

  it('没有更早一天的真实基线就不算进步', () => {
    const rows = [set('a', '2026-12-08', 40, 12), set('b', '2026-12-08', 45, 12)]
    expect(growthSummary(rows, { start: '2026-12-08', end: '2026-12-08' })).toEqual([])
  })

  it('未标器械与待确认备注不参与对比', () => {
    const rows = [
      set('a', '2026-12-01', 40, 12, { equipmentId: '' }),
      set('b', '2026-12-08', 60, 12, { equipmentId: '' }),
      set('c', '2026-12-01', 40, 12, { note: '待确认' }),
      set('d', '2026-12-08', 60, 12, { note: '待确认' }),
    ]
    expect(growthSummary(rows, { start: '2026-12-08', end: '2026-12-08' })).toEqual([])
  })

  it('单组写入时即时判断新纪录', () => {
    const history = [set('a', '2026-12-01', 40, 12)]
    expect(growthDelta(set('b', '2026-12-08', 42.5, 12), history).delta).toBe(2.5)
    expect(growthDelta(set('c', '2026-12-08', 40, 12), history)).toBeNull()
  })
})

describe('单动作历史序列', () => {
  it('每天只留最好的一组，未标器械的记录点照常打标', () => {
    const rows = [
      set('a', '2026-12-01', 40, 12),
      set('b', '2026-12-01', 45, 12, { equipmentId: '' }),
      set('c', '2026-12-08', 42.5, 12),
      set('d', '2026-12-08', null, 12),
      set('e', '2026-12-08', 50, 8),
    ]
    const points = movementSeries(rows, { profileId: 'p1', movementId: 'preset:bench-press', metric: 'weight' })
    expect(points.map((p) => p.setId)).toEqual(['b', 'e'])
    expect(points.map((p) => p.unmarked)).toEqual([true, false])
    // 次数口径：12-01 两组都是 12 次时保留先记的那组，12-08 取次数最多的那组。
    expect(movementSeries(rows, { profileId: 'p1', movementId: 'preset:bench-press', metric: 'reps' }).map((p) => p.setId)).toEqual(['a', 'c'])
  })

  it('助力模式按「助力最少」取当天最好的一组', () => {
    const rows = [set('a', '2026-12-01', 20, 12, { mode: 'assisted' }), set('b', '2026-12-01', 15, 12, { mode: 'assisted' })]
    expect(movementSeries(rows, { profileId: 'p1', movementId: 'preset:bench-press', metric: 'weight' }).map((p) => p.value)).toEqual([15])
  })
})
