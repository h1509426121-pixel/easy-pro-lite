import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { newDeviceDocument } from '../src/core/schema.js'
import { addScheme, dayPlan } from '../src/core/plans.js'
import { switchScheme } from '../src/state/session.js'
import { parsePlanText } from '../src/core/planExchange.js'
import { PlanEditorSheet } from '../src/pages/WeekPlanView.jsx'
import { startPlanDraft } from '../src/core/planEditor.js'
import { weekDates } from '../src/core/date.js'

it('重新选择已经激活的预定计划保持启用日期和历史前驱，不拨动时间戳', () => {
  const original = newDeviceDocument()
  const profileId = original.profiles[0].id
  const previous = { ...original.plans[0], active: false }
  const scheduled = {
    ...previous, id: 'scheduled', active: true, weekStart: '2027-01-04',
    previousSchemeId: previous.id, updatedAt: '2026-12-20T03:00:00.000Z',
  }
  const doc = { ...original, plans: [previous, scheduled] }
  expect(dayPlan(doc, profileId, '2026-12-25').scheme.id).toBe(previous.id)
  const selected = switchScheme(doc, scheduled.id)
  expect(selected).toBe(doc)
  expect(dayPlan(selected, profileId, '2026-12-25').scheme.id).toBe(previous.id)
  expect(dayPlan(selected, profileId, '2027-01-04').scheme.id).toBe(scheduled.id)
  // 真的切换到另一份方案仍然生效。
  const { document, scheme } = addScheme(doc, profileId, 'blank')
  expect(dayPlan(switchScheme(document, scheme.id), profileId, '2026-12-25').scheme.id).toBe(scheme.id)
})

it('AI 组数文本与结构化字段发生冲突时，禁止静默采用过时的字段', () => {
  const conflictInput = JSON.stringify({ moves: [{ name: '合成训练', target: '5 组 × 8 次', targetSets: 3 }] })
  const conflicted = parsePlanText(conflictInput, { rejectConflictingTargets: true })
  expect(conflicted.error).toContain('合成训练')
  expect(conflicted.error).toContain('5')
  expect(conflicted.error).toContain('3')
  // 兼容已有纯函数调用；实际导入 UI 必须显式采用严格模式。
  expect(parsePlanText(conflictInput).days[1].moves[0].targetSets).toBe(3)
  const valid = parsePlanText(JSON.stringify({ moves: [{ name: '合成训练', target: '5 组 × 8 次', targetSets: 5 }] }))
  expect(valid.days[1].moves[0].targetSets).toBe(5)
  expect(parsePlanText('{"moves":[{"name":"合成训练","target":"5 组 × 8 次"}]}').days[1].moves[0].targetSets).toBe(5)
  expect(parsePlanText('{"moves":[{"name":"合成训练","targetSets":5}]}').days[1].moves[0].targetSets).toBe(5)
})

it('自由日直接允许单日计划导入，不需要先更改休息状态', () => {
  const doc = newDeviceDocument()
  const editing = startPlanDraft(doc.plans[0], 7, doc.profiles[0].id)
  expect(editing.day.isFreeDay).toBe(true)
  const html = renderToStaticMarkup(h(PlanEditorSheet, {
    editing, editorOpen: true, week: weekDates('2026-12-25'),
  }))
  expect(html).toContain('导入/导出这一天')
  expect(html).not.toContain('更多设置')
})
