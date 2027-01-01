import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PlanEditorSheet, withTargetSets } from '../src/pages/WeekPlanView.jsx'
import { planDraftDirty, planDraftHasEdits, planDraftMatches, planEditorReps, planGroupTotal, startPlanDraft } from '../src/core/planEditor.js'
import { activeScheme, saveSchemeDay } from '../src/core/plans.js'
import { newDeviceDocument } from '../src/core/schema.js'
import { weekDates } from '../src/core/date.js'

const noop = () => {}
const seed = () => {
  const doc = newDeviceDocument()
  const profileId = doc.profiles[0].id
  const scheme = activeScheme(doc, profileId)
  const move = { id: 'preset:bench-press', name: '平板杠铃卧推', targetSets: 3, target: '3 组 × 8–12 次（保留约 3 次余力）' }
  const fri = { title: '上肢B：胸背 + 肩部 + 手臂', isFreeDay: false, note: '我的备注', moves: [move] }
  const document = saveSchemeDay(doc, scheme.id, 5, fri)
  return { document, profileId, scheme: activeScheme(document, profileId), move, fri }
}
const renderSheet = (editing, pending = null, editorOpen = true) => renderToStaticMarkup(h(PlanEditorSheet, {
  editing, editorOpen, week: weekDates('2026-12-19'), pending,
  closeEditor: noop, beforeDismiss: () => true, leave: noop, patchDay: noop, patchMove: noop, dropMove: noop,
  pickMove: noop, cancelPending: noop, discardPending: noop, confirmSaveAndContinue: noop, saveDay: noop,
}))

describe('单日计划编辑草稿', () => {
  it('首次进入自定义训练的临时状态不算用户修改，真实改动才需要确认', () => {
    const { scheme, profileId } = seed()
    const draft = startPlanDraft(scheme, 7, profileId, { startTraining: true })
    expect(planDraftDirty(draft)).toBe(true)
    expect(planDraftHasEdits(draft)).toBe(false)
    draft.day.moves.push({ id: 'preset:bench-press', name: '卧推', targetSets: 3 })
    expect(planDraftHasEdits(draft)).toBe(true)
    draft.day.moves.pop()
    expect(planDraftHasEdits(draft)).toBe(false)
    draft.day.isFreeDay = true
    expect(planDraftHasEdits(draft)).toBe(false)
    const normal = startPlanDraft(scheme, 5, profileId)
    normal.day.note = '不同备注'
    expect(planDraftHasEdits(normal)).toBe(true)
    normal.day.note = normal.base.note
    expect(planDraftHasEdits(normal)).toBe(false)
  })
  it('草稿按训练人、计划和星期隔离，切天不会更改原计划', () => {
    const { document, profileId, scheme, fri } = seed()
    const editing = startPlanDraft(scheme, 5, profileId)
    expect(planDraftDirty(editing)).toBe(false)
    expect(planDraftMatches(editing, scheme, profileId)).toBe(true)
    expect(planDraftMatches(editing, scheme, '另一个训练人')).toBe(false)
    editing.day.moves[0].targetSets = 4
    expect(planDraftDirty(editing)).toBe(true)
    expect(planGroupTotal(editing.day)).toBe(4)
    expect(scheme.days[5]).toEqual(fri)
    const saturday = startPlanDraft(scheme, 6, profileId)
    expect(saturday.weekday).toBe(6)
    expect(planDraftDirty(saturday)).toBe(false)
    expect(startPlanDraft(scheme, 0, profileId)).toBeNull()
    expect(startPlanDraft(scheme, 8, profileId)).toBeNull()
    expect(startPlanDraft(null, 3, profileId)).toBeNull()
    const updated = saveSchemeDay(document, editing.schemeId, editing.weekday, editing.day)
    const next = activeScheme(updated, profileId)
    expect(next.days[5].moves[0].targetSets).toBe(4)
    expect(next.days[6]).toEqual(scheme.days[6])
    expect(startPlanDraft(next, 5, profileId).day.moves[0].targetSets).toBe(4)
  })

  it('云端更新别的日期仍可保存，当前日期被修改或切换方案则拒绝覆盖', () => {
    const { document, profileId, scheme } = seed()
    const editing = startPlanDraft(scheme, 5, profileId)
    editing.day.note = '新备注'
    const otherDay = saveSchemeDay(document, scheme.id, 4, { ...scheme.days[4], title: '云端修改' })
    expect(planDraftMatches(editing, activeScheme(otherDay, profileId), profileId)).toBe(true)
    const sameDay = saveSchemeDay(document, scheme.id, 5, { ...scheme.days[5], title: '云端修改' })
    expect(planDraftMatches(editing, activeScheme(sameDay, profileId), profileId)).toBe(false)
    expect(planDraftMatches(editing, { ...scheme, id: '其他方案' }, profileId)).toBe(false)
  })

  it('设为自由日不删除原有标题、备注和动作，取消后恢复组数', () => {
    const { profileId, scheme, fri } = seed()
    const editing = startPlanDraft(scheme, 5, profileId)
    editing.day.isFreeDay = true
    expect(planGroupTotal(editing.day)).toBe(0)
    expect(editing.day.moves).toEqual(fri.moves)
    expect(editing.day.title).toBe(fri.title)
    expect(editing.day.note).toBe(fri.note)
    editing.day.isFreeDay = false
    expect(planDraftDirty(editing)).toBe(false)
    expect(planGroupTotal(editing.day)).toBe(3)
  })

  it('计划次数优先，推荐仅在无真实目标时展示且不写入数据', () => {
    const { move } = seed()
    expect(planEditorReps(move)).toEqual({ text: '8–12 次', recommended: false })
    expect(planEditorReps({ ...move, target: '3 组' })).toEqual({ text: '6–10 次', recommended: true })
    expect(planEditorReps({ id: 'custom:unknown' })).toBeNull()
    expect(planEditorReps({ id: 'preset:plank', target: '3 组 × 30–45 秒' })).toEqual({ text: '30–45 秒', recommended: false })
    expect(planEditorReps({ id: 'preset:bird-dog', target: '2 组 × 每侧 10 次' })).toEqual({ text: '每侧 10 次', recommended: false })
    expect(planEditorReps({ ...move, ...withTargetSets(move, 4) })).toEqual({ text: '8–12 次', recommended: false })
  })
})

describe('计划编辑抽屉', () => {
  it('空计划不展示空表头或零组摘要，主要操作清晰且未编辑时不允许保存空训练日', () => {
    const { scheme, profileId } = seed()
    const html = renderSheet(startPlanDraft(scheme, 7, profileId, { startTraining: true }))
    expect(html).not.toContain('0 个动作')
    expect(html).not.toContain('plan-cols')
    expect(html).not.toContain('待安排')
    expect(html).toContain('aria-label="添加动作"')
    expect(html).toContain('disabled="">保存计划')
  })
  it('标准底部抽屉：保留原本的标题、真实次数、紧凑摘要、日期切换和固定保存栏', () => {
    const { scheme, profileId, fri } = seed()
    const draft = startPlanDraft(scheme, 5, profileId)
    const html = renderSheet(draft)
    expect(html).toContain('sheet-tall week-editor-sheet')
    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-label="编辑计划"')
    expect(html).toContain('12月18日 · 周五')
    expect(html).toContain('胸部训练')
    expect(html).not.toContain(fri.title)
    expect(html).toContain('3 组')
    expect(html).not.toContain('1 个动作 ·')
    expect(html).toContain('8–12 次')
    expect(html).not.toContain('6–10 次')
    expect(html).not.toContain('class="card editor-summary"')
    expect(html).toContain('aria-label="前一天"')
    expect(html).toContain('aria-label="后一天"')
    expect(html).toContain('class="sheet-foot editor-actions"')
    expect(html).not.toContain('>取消<')
    expect(html).toContain('保存计划')
    expect(html).toContain('更多设置')
    expect(html).toContain(fri.note)
    expect(html).not.toContain('class="editor-more" open')
  })

  it('自由日不显示空摘要卡、组数和标题输入，仍可切换其他日期和保存', () => {
    const { scheme, profileId } = seed()
    const draft = startPlanDraft(scheme, 7, profileId)
    expect(draft.day.isFreeDay).toBe(true)
    const html = renderSheet(draft)
    expect(html).not.toContain('editor-summary-compact')
    expect(html).not.toContain('plan-moves')
    expect(html).not.toContain('更多设置')
    expect(html).toContain('自由日')
    expect(html).toContain('role="switch"')
    expect(html).toContain('aria-label="添加动作"')
    expect(html).toContain('aria-label="后一天" disabled=""')
    expect(html).toContain('保存计划')
    expect(renderSheet(startPlanDraft(scheme, 1, profileId))).toContain('aria-label="前一天" disabled=""')
  })

  it('未保存修改时提供保留、放弃、保存后切换三种路径，正文不再可交互', () => {
    const { scheme, profileId } = seed()
    const draft = startPlanDraft(scheme, 5, profileId)
    draft.day.note = '未保存的内容'
    const html = renderSheet(draft, { type: 'editDay', index: 6 })
    expect(html).toContain('保存修改？')
    expect(html).toContain('继续编辑')
    expect(html).toContain('不保存')
    expect(html).toContain('>保存<')
    expect(html).toContain('class="sheet-body week-editor-body" inert=""')
    expect(html).not.toContain('>保存计划<')
    expect(renderSheet(draft, { type: 'close' })).toContain('>保存<')
    expect(renderSheet(draft, { type: 'exchange' })).toContain('>保存<')
  })
})
