import { describe, expect, it } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { weekDates, weekMonthLabel } from '../src/core/date.js'
import { newDeviceDocument } from '../src/core/schema.js'
import { saveDocument } from '../src/core/store.js'
import { addScheme } from '../src/core/plans.js'
import { StoreProvider } from '../src/state/StoreContext.jsx'
import WeekPlanView from '../src/pages/WeekPlanView.jsx'

const render = document => {
  const storage = new Map()
  const store = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) }
  saveDocument(store, document)
  return renderToStaticMarkup(h(StoreProvider, { storage: store }, h(WeekPlanView)))
}

describe('智能精简周历 A 方案', () => {
  it.each([
    ['2026-12-17', '12月'],
    ['2026-11-30', '11月 / 12月'],
    ['2026-12-31', '2026年12月 / 2027年1月'],
    ['2024-02-29', '2月 / 3月'],
  ])('月份标签覆盖 %s', (date, expected) => {
    expect(weekMonthLabel(weekDates(date))).toBe(expected)
  })
  it('单套计划隐藏名称；日期与操作入口同卡，保留完整无障碍日期', () => {
    const doc = newDeviceDocument()
    const name = '原来的一套计划'
    doc.plans = doc.plans.map(plan => plan.entryType === 'planScheme' ? {...plan, name} : plan)
    const html = render(doc)
    expect(html).not.toContain(name)
    expect(html).toContain('class="card week-calendar"')
    expect(html).not.toContain('week-month')
    expect(html).not.toContain('class="week-calendar-head"')
    expect(html).toContain('aria-label="方案管理"')
    expect(html).not.toContain('aria-label="当前生效方案"')
    expect(html.match(/role="tab" aria-label="\d{4}年\d{1,2}月\d{1,2}日 周[一二三四五六日]/g)).toHaveLength(7)
    expect(html).toContain('<span aria-hidden="true">一</span>')
    expect(doc.plans[0].name).toBe(name)
  })
  it('训练日和逐动作备注默认折叠，保留全部原文', () => {
    const doc = newDeviceDocument()
    doc.plans = doc.plans.map(plan => plan.entryType === 'planScheme' ? {...plan, days:Object.fromEntries(Object.entries(plan.days).map(([index, day]) => [index, {...day, isFreeDay:false, note:'自定义训练备注', moves:[{id:'preset:bench-press', name:'平板杠铃卧推', target:'4 组 × 6–10 次（保持稳定）'}]}]))} : plan)
    const html = render(doc)
    expect(html).toMatch(/<details class="week-training-notes"><summary[^>]*>训练备注/)
    expect(html).toContain('自定义训练备注')
    expect(html).toContain('保持稳定')
    expect(html).toContain('4 组 × 6–10 次')
    expect(html).not.toContain('class="t-cap plan-note"')
  })
  it('多套计划保留真实方案名称与切换入口', () => {
    const doc = newDeviceDocument()
    doc.plans = doc.plans.map(plan => plan.entryType === 'planScheme' ? {...plan, name:'当前方案名称'} : plan)
    const { document: multiple } = addScheme(doc, doc.profiles[0].id, 'balanced', '第二方案')
    const html = render(multiple)
    expect(html).toContain('aria-label="当前生效方案"')
    expect(html).toContain('当前方案名称')
    expect(html).toContain('aria-label="方案管理"')
  })
})
