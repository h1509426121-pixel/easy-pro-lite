import { legacyFixture } from './fixtures/legacy-schema-one.js'
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { importBackup, makeSet, newDeviceDocument, patchSet, withSet } from '../src/core/schema.js'
import { canonicalMovementId } from '../src/core/movements.js'
import { compareToAligned, fallbackReference, orderedSets, ordinalOnDay, preferredMode, preferredPerSide, setReference } from '../src/core/setReference.js'

const set = (id, day, weight, reps, extra = {}) => ({
  id,
  profileId: 'p1',
  day,
  movementId: 'preset:bench-press',
  equipmentId: 'eq-29',
  mode: 'total',
  weight,
  reps,
  perSide: false,
  ...extra,
})

const ctx = (extra = {}) => ({ profileId: 'p1', movementId: 'preset:bench-press', equipmentId: 'eq-29', mode: 'total', perSide: false, day: '2026-12-12', ...extra })

describe('第 N 组对齐上次第 N 组', () => {
  const history = [
    set('a1', '2026-12-08', 40, 12),
    set('a2', '2026-12-08', 45, 10),
    set('a3', '2026-12-08', 50, 8),
    set('b1', '2026-12-10', 42.5, 12),
    set('b2', '2026-12-10', 47.5, 10),
  ]

  it('今天第 1 组对齐上一次的第 1 组', () => {
    const ref = setReference(history, ctx())
    expect(ref.ordinal).toBe(1)
    expect(ref.lastDay).toBe('2026-12-10')
    expect(ref.rows.map((s) => s.id)).toEqual(['b1', 'b2'])
    expect(ref.aligned.id).toBe('b1')
    expect(ref.exact).toBe(true)
  })

  it('今天第 2 组对齐上一次的第 2 组', () => {
    const withToday = [...history, set('c1', '2026-12-12', 42.5, 12)]
    const ref = setReference(withToday, ctx())
    expect(ref.ordinal).toBe(2)
    expect(ref.aligned.id).toBe('b2')
    expect(ref.exact).toBe(true)
  })

  it('今天组数超过上次总组数时顺延沿用上一组', () => {
    const withToday = [...history, set('c1', '2026-12-12', 42.5, 12), set('c2', '2026-12-12', 47.5, 10)]
    const ref = setReference(withToday, ctx())
    expect(ref.ordinal).toBe(3)
    expect(ref.aligned.id).toBe('b2')
    expect(ref.exact).toBe(false)
  })

  it('参考只取记录日之前的历史，不会被今天的组干扰', () => {
    const withToday = [...history, set('c1', '2026-12-12', 60, 12)]
    const ref = setReference(withToday, ctx())
    expect(ref.lastDay).toBe('2026-12-10')
    expect(ref.rows.map((s) => s.id)).toEqual(['b1', 'b2'])
    expect(ref.aligned.id).toBe('b2')
  })

  it('改组时排除自身，组序不变', () => {
    const withToday = [...history, set('c1', '2026-12-12', 42.5, 12)]
    const ref = setReference(withToday, ctx({ excludeId: 'c1' }))
    expect(ref.ordinal).toBe(1)
    expect(ref.aligned.id).toBe('b1')
  })

  it('改当天已有的某一组：组序按它自己的位置算，不因为排除自身而顺延', () => {
    const withToday = [...history, set('c1', '2026-12-12', 42.5, 12), set('c2', '2026-12-12', 47.5, 10)]
    const first = setReference(withToday, ctx({ excludeId: 'c1' }))
    expect(first.ordinal).toBe(1)
    expect(first.aligned.id).toBe('b1')
    const second = setReference(withToday, ctx({ excludeId: 'c2' }))
    expect(second.ordinal).toBe(2)
    expect(second.aligned.id).toBe('b2')
  })

  it('改组时换了器械或日期，就按新条件当成新的一组', () => {
    const withToday = [...history, set('c1', '2026-12-12', 42.5, 12), set('c2', '2026-12-12', 47.5, 10)]
    const moved = setReference(withToday, ctx({ excludeId: 'c1', equipmentId: 'eq-28' }))
    expect(moved.ordinal).toBe(1)
    expect(moved.aligned).toBeNull()
  })

  it('计重方式不同就是不同的对齐序列', () => {
    const mixed = [...history, set('m1', '2026-12-10', null, 12, { mode: 'bar' })]
    const ref = setReference(mixed, ctx())
    expect(ref.rows).toHaveLength(2)
    const barRef = setReference(mixed, ctx({ mode: 'bar' }))
    expect(barRef.rows.map((s) => s.id)).toEqual(['m1'])
    expect(barRef.aligned.weight).toBeNull()
  })

  it('器械不同就是不同的对齐序列', () => {
    const other = [...history, set('o1', '2026-12-11', 30, 12, { equipmentId: 'eq-28' })]
    expect(setReference(other, ctx()).rows.map((s) => s.id)).toEqual(['b1', 'b2'])
    expect(setReference(other, ctx({ equipmentId: 'eq-28' })).rows.map((s) => s.id)).toEqual(['o1'])
  })

  it('equipment:eq-XX 与归一化后的 preset:* 视为同一动作', () => {
    expect(canonicalMovementId('equipment:eq-08')).toBe('preset:chest-supported-row')
    const rows = [
      set('x1', '2026-12-10', 30, 12, { movementId: 'equipment:eq-08', equipmentId: 'eq-08' }),
      set('x2', '2026-12-10', 35, 12, { movementId: 'preset:chest-supported-row', equipmentId: 'eq-08' }),
    ]
    const ref = setReference(rows, { profileId: 'p1', movementId: 'preset:chest-supported-row', equipmentId: 'eq-08', mode: 'total', day: '2026-12-11' })
    expect(ref.rows).toHaveLength(2)
  })

  it('当前器械无历史时，给出别的器械上最近一天的最后一组', () => {
    const rows = [
      set('u1', '2026-12-01', 20, 12, { equipmentId: '' }),
      set('u2', '2026-12-01', 25, 12, { equipmentId: '' }),
      set('o1', '2026-12-09', 40, 10, { equipmentId: 'eq-28' }),
      set('o2', '2026-12-09', 45, 10, { equipmentId: 'eq-28' }),
    ]
    expect(setReference(rows, ctx()).aligned).toBeNull()
    expect(fallbackReference(rows, ctx()).id).toBe('o2')
  })

  it('沿用只取同动作、同计重方式、别的器械的记录；当天别的器械上的也算', () => {
    const rows = [
      set('b1', '2026-12-10', 40, 12),
      set('m1', '2026-12-10', 30, 12, { mode: 'plates', equipmentId: 'eq-28' }),
      set('p2', '2026-12-11', 35, 12, { profileId: 'p2', equipmentId: 'eq-28' }),
      set('f1', '2026-12-13', 50, 12, { equipmentId: 'eq-28' }),
      set('c1', '2026-12-12', 42.5, 12, { equipmentId: 'eq-28' }),
    ]
    expect(fallbackReference(rows, ctx()).id).toBe('c1')
    // 换到那台器械：原来的器械就成了「别的器械」
    expect(fallbackReference(rows, ctx({ equipmentId: 'eq-28' })).id).toBe('b1')
  })

  it('没有可沿用的记录时返回空', () => {
    expect(fallbackReference([], ctx())).toBeNull()
    expect(fallbackReference([set('b1', '2026-12-10', 40, 12)], ctx())).toBeNull()
    expect(fallbackReference([set('n1', '2026-12-10', null, null, { equipmentId: 'eq-28' })], ctx())).toBeNull()
  })

  it('没有历史时不预填', () => {
    const ref = setReference([], ctx())
    expect(ref.aligned).toBeNull()
    expect(ref.rows).toEqual([])
  })
})

describe('列表里的组序', () => {
  it('按同器械 + 同计重方式数，中途换器械就是另一条序列', () => {
    const rows = [
      set('c1', '2026-12-12', 42.5, 12),
      set('c2', '2026-12-12', 47.5, 10),
      set('c3', '2026-12-12', 20, 10, { equipmentId: 'eq-28' }),
      set('c4', '2026-12-12', 22, 10, { equipmentId: 'eq-28' }),
      set('c5', '2026-12-12', 40, 12, { mode: 'plates' }),
      set('d1', '2026-12-11', 40, 12),
    ]
    expect(rows.map((row) => ordinalOnDay(rows, row))).toEqual([1, 2, 1, 2, 1, 1])
    expect(ordinalOnDay(rows, { ...rows[0], id: 'missing' })).toBe(0)
  })
})

describe('默认计重方式与差值', () => {
  it('取该人该动作该器械最近用过的计重方式', () => {
    const rows = [set('a', '2026-12-01', 40, 12), set('b', '2026-12-10', 20, 12, { mode: 'plates' }), set('c', '2026-12-20', 30, 12, { mode: 'total' })]
    expect(preferredMode(rows, { profileId: 'p1', movementId: 'preset:bench-press', equipmentId: 'eq-29' })).toBe('total')
    expect(preferredMode(rows, { profileId: 'p1', movementId: 'preset:bench-press', equipmentId: 'eq-29', day: '2026-12-12' })).toBe('plates')
    expect(preferredMode(rows, { profileId: 'p1', movementId: 'preset:leg-press', equipmentId: 'eq-29' })).toBe('')
  })

  it('与对齐组比较重量与次数', () => {
    expect(compareToAligned(set('a', '2026-12-10', 40, 12), { weight: 42.5, reps: 12 })).toEqual({ weight: 2.5, reps: 0 })
    expect(compareToAligned(set('a', '2026-12-10', null, 12), { weight: 42.5, reps: 12 })).toEqual({ weight: null, reps: 0 })
    expect(compareToAligned(null, { weight: 1, reps: 1 })).toBeNull()
  })
})

const REAL_BACKUP = new URL('../ref-assets/training-schema1-2026-12-14.json', import.meta.url)
const hasRealBackup = existsSync(REAL_BACKUP)

describe.skipIf(!hasRealBackup)('真实数据下的对齐', () => {
  const doc = hasRealBackup ? JSON.parse(readFileSync(REAL_BACKUP, 'utf8')) : null
  const he = doc ? doc.profiles.find((p) => p.name === '何') : null

  it('何 · 器械臀桥 · 单侧挂片：上次 12-10 的第 1 组是 20 kg × 12', () => {
    const ref = setReference(doc.sets, {
      profileId: he.id,
      movementId: 'equipment:eq-16',
      equipmentId: 'eq-16',
      mode: 'plates',
      day: '2026-12-12',
    })
    expect(ref.lastDay).toBe('2026-12-10')
    expect(ref.rows.map((s) => s.weight)).toEqual([20, 5, 20, 30])
    expect(ref.aligned.weight).toBe(20)
    expect(ref.aligned.reps).toBe(12)
  })

  it('同一动作换计重方式就对不到挂片的历史', () => {
    const ref = setReference(doc.sets, {
      profileId: he.id,
      movementId: 'equipment:eq-16',
      equipmentId: 'eq-16',
      mode: 'total',
      day: '2026-12-12',
    })
    expect(ref.rows).toEqual([])
    expect(ref.aligned).toBeNull()
  })
})

describe('跨设备新组排序与单侧参考', () => {
  it('两台设备以不同顺序收到新组时组序一致，旧组保持原始顺序', () => {
    const old1 = set('z-old', '2026-12-10', 10, 12)
    const old2 = set('a-old', '2026-12-10', 15, 12)
    const a = set('new-a', '2026-12-10', 20, 12, { createdAt: '2026-12-10T10:00:01Z', updatedAt: '2026-12-12T10:00:00Z' })
    const b = set('new-b', '2026-12-10', 25, 12, { createdAt: '2026-12-10T10:00:02Z' })
    const first = [old1, old2, b, a]
    const second = [old1, old2, a, b]
    expect(orderedSets(first).map((row) => row.id)).toEqual(['z-old', 'a-old', 'new-a', 'new-b'])
    expect(setReference(first, ctx()).rows).toEqual(setReference(second, ctx()).rows)
    expect(ordinalOnDay(first, a)).toBe(3)
    expect(ordinalOnDay(second, a)).toBe(3)
  })
  it('单侧次数不会沿用双侧次数', () => {
    const both = set('both', '2026-12-10', 20, 12, { equipmentId: 'eq-28' })
    const side = set('side', '2026-12-09', 15, 6, { equipmentId: 'eq-28', perSide: true })
    expect(fallbackReference([both, side], ctx({ perSide: true })).id).toBe('side')
    expect(fallbackReference([both, side], ctx()).id).toBe('both')
  })
})

it('修改已有训练组不改变创建时间和组序', () => {
  let doc = newDeviceDocument()
  const profileId = doc.profiles[0].id
  const fields = { profileId, day: '2026-12-10', movementId: 'preset:bench-press', mode: 'total', equipmentId: 'eq-29', weight: 20, reps: 10 }
  const first = makeSet(fields)
  const second = makeSet(fields)
  doc = withSet(withSet(doc, first), second)
  const edited = patchSet(doc, first.id, { weight: 25 })
  expect(edited.sets[0].createdAt).toBe(first.createdAt)
  expect(orderedSets(edited.sets).map((row) => row.id)).toEqual([first.id, second.id])
})

it('单双侧沿用同人同器械同模式的最新有效设置，不读取未来或另一人的记录', () => {
  const rows = [
    set('old', '2026-12-08', 20, 10, { perSide: false }),
    set('recent', '2026-12-11', 20, 10, { perSide: true }),
    set('future', '2026-12-13', 20, 10, { perSide: false }),
    set('other', '2026-12-12', 20, 10, { profileId: 'p2', perSide: false }),
    set('mode', '2026-12-12', 20, 10, { mode: 'plates', perSide: false }),
  ]
  expect(preferredPerSide(rows, ctx(), false)).toBe(true)
  expect(preferredPerSide(rows, ctx({ day: '2026-12-09' }), true)).toBe(false)
  expect(preferredPerSide(rows, ctx({ equipmentId: 'eq-28' }), true)).toBe(true)
  expect(preferredPerSide(rows, ctx({ equipmentId: 'eq-28' }), false)).toBe(false)
})

describe('导入后的旧组序（合成备份，CI 始终执行）', () => {
  const { sets } = importBackup(JSON.stringify(legacyFixture()))
  const query = { profileId: 'a', equipmentId: 'eq-08', movementId: 'preset:chest-supported-row', mode: 'total', day: '2001-03-04' }

  it('保留旧组插入顺序；合并动作别名，不串档案、日期、单双侧', () => {
    const ref = setReference(sets, query)
    expect(ref.lastDay).toBe('2001-03-03')
    expect(ref.rows.map(row => row.id)).toEqual(['z', 'a'])
    expect(ref.aligned).toMatchObject({ id: 'z', weight: 7.5, reps: 4 })
  })

  it('同动作同器械换计重模式不得错误预填', () => {
    const ref = setReference(sets, { ...query, mode: 'plates' })
    expect(ref.rows).toEqual([])
    expect(ref.aligned).toBeNull()
  })
})
