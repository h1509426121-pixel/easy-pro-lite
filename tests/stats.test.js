import { describe, expect, it } from 'vitest'

import { emptyDocument, makeSet, makeSport, withSet, withSport } from '../src/core/schema.js'
import { historyDays, totalStats, weekStats } from '../src/core/stats.js'

const build = () => {
  let doc = emptyDocument()
  doc.profiles.push({ id: 'p1', name: '我' })
  const add = (day, count) => {
    for (let i = 0; i < count; i += 1) {
      doc = withSet(doc, makeSet({ profileId: 'p1', day, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight: 40, reps: 12 }))
    }
  }
  add('2026-12-07', 3) // 上周一
  add('2026-12-08', 2) // 上周二
  add('2026-12-15', 1) // 本周二
  doc = withSport(doc, makeSport({ profileId: 'p1', day: '2026-12-16', sportName: '跑步', duration: 30 }))
  doc = withSport(doc, makeSport({ profileId: 'p1', day: '2026-12-06', sportName: '游泳', duration: 40 }))
  return doc
}

describe('坚持度统计', () => {
  it('本周按周一至周日统计天数与组数，其它运动也算训练日', () => {
    const doc = build()
    expect(weekStats(doc, 'p1', '2026-12-16')).toEqual({ days: 2, sets: 1, sports: 1 })
  })

  it('累计统计周数、天数、组数（周按周一起算，12-06 周日归上一周）', () => {
    const doc = build()
    expect(totalStats(doc, 'p1')).toEqual({ weeks: 3, days: 5, sets: 6, sports: 2 })
  })

  it('组数统计全部记录，包含重量待补的组', () => {
    let doc = build()
    doc = withSet(doc, makeSet({ profileId: 'p1', day: '2026-12-14', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: '', mode: 'total', weight: null, reps: null }))
    expect(totalStats(doc, 'p1').sets).toBe(7)
    expect(weekStats(doc, 'p1', '2026-12-16').sets).toBe(2)
  })

  it('其它档案不串数据', () => {
    const doc = build()
    expect(totalStats(doc, 'p2')).toEqual({ weeks: 0, days: 0, sets: 0, sports: 0 })
  })

  it('历史按日期倒序', () => {
    const days = historyDays(build(), 'p1')
    expect(days.map((d) => d.day)).toEqual(['2026-12-16', '2026-12-15', '2026-12-08', '2026-12-07', '2026-12-06'])
    expect(days[0].sports).toHaveLength(1)
    expect(days[1].sets).toHaveLength(1)
  })
})
