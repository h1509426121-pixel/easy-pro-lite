import { describe, expect, it } from 'vitest'

import { defaultEquipmentForDay, resolveEquipmentForMove } from '../src/core/equipment.js'
import { TEMPLATES } from '../src/data/planTemplates.js'
import { rolloverDay } from '../src/core/date.js'
import { newDeviceDocument, withSet, makeSet } from '../src/core/schema.js'
import { activateScheme, addScheme, dayOfWeek, dayPlan, deleteScheme, planCompletion, renameScheme, saveSchemeDay, schemesOf, targetSets } from '../src/core/plans.js'

describe('多套周计划方案', () => {
  it('新档案默认带一套当前方案', () => {
    const doc = newDeviceDocument()
    expect(schemesOf(doc, doc.profiles[0].id)).toHaveLength(1)
    expect(doc.plans[0].entryType).toBe('planScheme')
  })

  it('可从任一内置模板新建，并一键切换当前方案', () => {
    const doc = newDeviceDocument()
    const id = doc.profiles[0].id
    for (const key of ['he', 'yu', 'balanced', 'blank', 'joint']) {
      const { document: next, scheme } = addScheme(doc, id, key)
      expect(scheme.source).toBe(key)
      expect(scheme.days[1]).toBeTruthy()
      expect(scheme.days[7]).toBeTruthy()
      const switched = activateScheme(next, scheme.id)
      expect(switched.plans.filter((p) => p.profileId === id && p.active)).toHaveLength(1)
      expect(switched.plans.find((p) => p.id === scheme.id).active).toBe(true)
    }
  })

  it('模板数据互不串改', () => {
    const doc = newDeviceDocument()
    const { document: next, scheme } = addScheme(doc, doc.profiles[0].id, 'he')
    const edited = saveSchemeDay(next, scheme.id, 1, { ...dayOfWeek(scheme, 1), title: '改过的标题' })
    expect(edited.plans.find((p) => p.id === scheme.id).days[1].title).toBe('改过的标题')
    expect(TEMPLATES.he.days[1].title).toBe('下肢A：臀腿＋核心')
  })

  it('删除当前方案后自动启用另一套并写墓碑', () => {
    const doc = newDeviceDocument()
    const id = doc.profiles[0].id
    const first = doc.plans[0].id
    const { document: withSecond, scheme } = addScheme(doc, id, 'he')
    const active = activateScheme(withSecond, scheme.id)
    const removed = deleteScheme(active, scheme.id)
    expect(removed.plans.some((p) => p.id === scheme.id)).toBe(false)
    expect(removed.plans.find((p) => p.id === first).active).toBe(true)
    expect(removed._tombstones[scheme.id]).toMatchObject({ kind: 'scheme', deleted: true })
  })

  it('重命名方案', () => {
    const doc = newDeviceDocument()
    const renamed = renameScheme(doc, doc.plans[0].id, '我的计划')
    expect(renamed.plans[0].name).toBe('我的计划')
    expect(renameScheme(doc, doc.plans[0].id, '   ').plans[0].name).toBe('通用周计划')
  })

  it('六套内置模板都齐备，新增通用计划不影响原有方案', () => {
    expect(Object.keys(TEMPLATES).sort()).toEqual(['balanced', 'blank', 'generic-balanced', 'he', 'joint', 'yu'])
    expect(TEMPLATES.joint.days[2].moves[0].pointId).toBe('eq-29')
    expect(TEMPLATES.yu.days[4].moves.some((m) => m.id === 'preset:hip-abduction')).toBe(true)
    expect(TEMPLATES.he.days[2].moves[0].altId).toBe('preset:machine-chest-press')
  })
})

describe('目标组数与完成度', () => {
  it('优先 targetSets，其次从文本解析', () => {
    expect(targetSets({ targetSets: 4, target: '3 组 × 10 次' })).toBe(4)
    expect(targetSets({ target: '3 组 × 8–12 次（保留约 3 次余力）' })).toBe(3)
    expect(targetSets({ target: '每侧 10 次' })).toBeNull()
    expect(targetSets({})).toBeNull()
  })

  it('完成组数按归一化动作计，替代动作同样计入', () => {
    let doc = newDeviceDocument()
    const id = doc.profiles[0].id
    const day = '2026-12-14'
    const move = { id: 'preset:bench-press', altId: 'preset:machine-chest-press', target: '3 组 × 8–12 次' }
    doc = saveSchemeDay(doc, doc.plans[0].id, 1, { isFreeDay: false, moves: [move], title: '测试' })
    const add = overrides => {
      const record = makeSet({profileId: id, day, movementId: 'equipment:eq-29', equipmentId: 'eq-29', mode: 'plates', weight: 20, reps: 12, ...overrides})
      doc = withSet(doc, record)
      return record.id
    }
    const main = add()
    const alt = add({movementId: move.altId, equipmentId: 'eq-43', mode: 'total', weight: 30})
    add({day:'2026-12-13'})
    add({profileId:'other'})
    add({movementId:'preset:machine-lateral-raise'})
    const plan = dayPlan(doc, id, day)
    expect(plan.moves).toHaveLength(1)
    const [entry] = plan.moves
    expect(entry).toMatchObject({done:2, target:3, canAlt:true})
    expect(entry.rows.map(row=>row.id)).toEqual([main,alt])
    expect(planCompletion(plan.moves)).toMatchObject({done:2,total:3,allDone:false})
  })

  it('今日计划按星期取对应日', () => {
    const doc = newDeviceDocument()
    const id = doc.profiles[0].id
    const plan = dayPlan(doc, id, '2026-12-14')
    expect(plan.weekday).toBe(1)
    expect(plan.dayName).toBe('周一')
    expect(plan.day.isFreeDay).toBe(false)
    expect(plan.moves.length).toBeGreaterThan(0)
    expect(dayPlan(doc, id, '2026-12-16').day.isFreeDay).toBe(true)
  })

  it('调休覆盖：按覆盖的周几查方案，日历星期几原样保留', () => {
    const doc = newDeviceDocument()
    const id = doc.profiles[0].id
    // 12-16 是周三（自由日），套用周二的计划
    const shifted = dayPlan(doc, id, '2026-12-16', 2)
    expect(shifted.weekday).toBe(2)
    expect(shifted.naturalWeekday).toBe(3)
    expect(shifted.dayName).toBe('周二')
    expect(shifted.day.isFreeDay).toBe(false)
    expect(shifted.moves.length).toBeGreaterThan(0)
    // 覆盖值非法（越界 / 不是整数 / 没传）时回到日历星期几
    expect(dayPlan(doc, id, '2026-12-16', 0).weekday).toBe(3)
    expect(dayPlan(doc, id, '2026-12-16', 8).weekday).toBe(3)
    expect(dayPlan(doc, id, '2026-12-16', '2').weekday).toBe(3)
    expect(dayPlan(doc, id, '2026-12-16').weekday).toBe(3)
  })

  it('跨夜：只有原本停在旧的系统今天才跟着换，补录历史日期不动', () => {
    expect(rolloverDay('2026-12-14', '2026-12-14', '2026-12-15')).toBe('2026-12-15')
    expect(rolloverDay('2026-12-14', '2026-12-10', '2026-12-15')).toBe('2026-12-10')
    expect(rolloverDay('2026-12-14', '2026-12-14', '2026-12-14')).toBe('2026-12-14')
  })
})

describe('计划归属与默认器械回归', () => {
  it('重复主动作只计算一次，备选和独立主动作重合时优先独立主动作', () => {
    let doc = newDeviceDocument()
    const profileId = doc.profiles[0].id
    const bench = { id: 'preset:bench-press', altId: 'preset:machine-chest-press', name: '卧推', targetSets: 3 }
    const chest = { id: 'preset:machine-chest-press', name: '推胸', targetSets: 3 }
    doc = saveSchemeDay(doc, doc.plans[0].id, 1, { title: '测试', moves: [bench, { ...bench }, chest], isFreeDay: false })
    const add = (movementId) => { doc = withSet(doc, makeSet({ profileId, day: '2026-12-14', movementId, mode: 'total', weight: 20, reps: 10 })) }
    add(bench.id)
    add(chest.id)
    add(chest.id)
    const result = dayPlan(doc, profileId, '2026-12-14')
    expect(result.moves.map((entry) => entry.done)).toEqual([1, 2])
    expect(result.moves[0].canAlt).toBe(false)
    expect(new Set(result.moves.flatMap((entry) => entry.rows.map((row) => row.id))).size).toBe(3)
    expect(doc.plans[0].days[1].moves).toHaveLength(3)
  })

  it('独立计划没有占用的备选记录仍归原动作', () => {
    let doc = newDeviceDocument()
    const profileId = doc.profiles[0].id
    const move = { id: 'preset:bench-press', altId: 'preset:machine-chest-press', targetSets: 3 }
    doc = saveSchemeDay(doc, doc.plans[0].id, 1, { title: '测试', moves: [move] })
    doc = withSet(doc, makeSet({ profileId, day: '2026-12-14', movementId: move.altId, mode: 'total', weight: 20, reps: 10 }))
    expect(dayPlan(doc, profileId, '2026-12-14').moves[0]).toMatchObject({ done: 1, canAlt: true })
  })

  it('恢复默认忽略当天临时换过的器械，保留全部实际训练记录', () => {
    const profileId = 'p1'
    const move = { id: 'preset:bench-press', pointId: 'eq-29' }
    const sets = [
      { profileId, movementId: move.id, day: '2026-12-13', equipmentId: 'eq-29' },
      { profileId, movementId: move.id, day: '2026-12-14', equipmentId: 'eq-28' },
    ]
    expect(resolveEquipmentForMove(sets, { profileId, move })).toBe('eq-28')
    expect(defaultEquipmentForDay(sets, { profileId, move, day: '2026-12-14' })).toBe('eq-29')
    expect(sets).toHaveLength(2)
  })
})

describe('计划完成度独立计数', () => {
  it('超额组与有效组分开；所有目标完成才满进度', () => {
    expect(planCompletion([{ done: 5, target: 3 }, { done: 1, target: 3 }])).toEqual({ total: 6, done: 4, extra: 2, allDone: false, percent: 66, full: false })
    expect(planCompletion([{ done: 5, target: 3 }, { done: 3, target: 3 }])).toMatchObject({ total: 6, done: 6, extra: 2, allDone: true, percent: 100 })
    expect(planCompletion([])).toMatchObject({ total: 0, done: 0, allDone: false, percent: 0 })
    expect(planCompletion([{ done: 1, target: null }])).toMatchObject({ total: 0, done: 0, extra: 1, allDone: false })
    expect(planCompletion([{ done: 998, target: 999 }])).toMatchObject({ percent: 99, allDone: false })
  })
})
