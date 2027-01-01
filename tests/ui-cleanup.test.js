import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import UpdateCard from '../src/components/UpdateCard.jsx'
import DataSheets, { chartAllowsWeight } from '../src/components/DataSheets.jsx'
import SetSheet from '../src/components/SetSheet.jsx'
import { syncSummary } from '../src/components/syncText.js'
import { filterEquipment, categoryOf } from '../src/core/equipment.js'
import { localDate, weekdayNumber } from '../src/core/date.js'
import { makeSet, newDeviceDocument, withSet } from '../src/core/schema.js'
import { saveDocument } from '../src/core/store.js'
import { displayPlanNote, TEMPLATES } from '../src/data/planTemplates.js'
import WeekPlanView from '../src/pages/WeekPlanView.jsx'
import SettingsDrawer from '../src/pages/SettingsDrawer.jsx'
import { StoreProvider } from '../src/state/StoreContext.jsx'

const noop = () => {}
const render = (ui, document = newDeviceDocument()) => {
  const storage = new Map()
  const store = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) }
  saveDocument(store, document)
  return renderToStaticMarkup(h(StoreProvider, { storage: store }, ui))
}
const restNote = '今天不排固定任务，歇着、散步或随便动动都行；要记录用下面的入口。'
const trainingNote = '同周一间隔 72 小时再次刺激下肢后链与臀部，收尾提踵与鸟狗式稳固核心与腰部（共 9 组）。'
const dayDocument = (day) => {
  const doc = newDeviceDocument()
  return { ...doc, plans: doc.plans.map(plan => ({ ...plan, days: { ...plan.days, [weekdayNumber(localDate())]: day } })) }
}

describe('精简界面：仅展示真实功能与必要信息', () => {
  it('旧壳及网页不显示无操作入口；支持手动更新的原生壳保留功能', () => {
    expect(renderToStaticMarkup(h(UpdateCard, { shell: null }))).toBe('')
    expect(renderToStaticMarkup(h(UpdateCard, { shell: { markReady() {} } }))).toBe('')
    const shell = { getUpdateStatus: () => '{"state":"ready","version":"1.0.33"}', checkForUpdates: () => true, applyUpdate: () => true }
    expect(renderToStaticMarkup(h(UpdateCard, { shell }))).toContain('立即更新')
  })

  it('所有新模板清除写死的日期、动作与组数说明；仅识别已知的旧模板原文', () => {
    for (const template of Object.values(TEMPLATES)) {
      expect(Object.values(template.days).every(day => day.note === '')).toBe(true)
    }
    expect(displayPlanNote(restNote)).toBe('')
    expect(displayPlanNote(trainingNote.replaceAll(' ', ''))).toBe('')
    expect(displayPlanNote('今天共 9 组，自定义备注：注意腰部')).toBe('今天共 9 组，自定义备注：注意腰部')
    expect(displayPlanNote(trainingNote + ' 我的个人备注')).toBe(trainingNote + ' 我的个人备注')
  })

  it('旧自由日只显示标题与编辑，不保留虚假入口或重复休息说明', () => {
    const doc = dayDocument({ title: '自由日', isFreeDay: true, note: restNote, moves: [] })
    const html = render(h(WeekPlanView), doc)
    expect(html).toContain('自由日')
    expect(html).not.toContain('歇着')
    expect(html).not.toContain('想练就自由加练')
    expect(html).not.toContain('0 个动作')
    expect(doc.plans[0].days[weekdayNumber(localDate())].note).toBe(restNote)
  })

  it('训练日组数使用真实目标，导入旧文案冲突不会出现在界面', () => {
    const moves = Array.from({ length: 4 }, (_, i) => ({ id: 'custom:move-' + i, name: '动作' + i, targetSets: 4, target: '2 组 × 10–12 次' }))
    const html = render(h(WeekPlanView), dayDocument({ title: '下肢', isFreeDay: false, note: trainingNote, moves }))
    expect(html).toContain('16 组')
    expect(html).not.toContain('4 个动作 ·')
    expect(html).not.toContain('鸟狗式')
    expect(html.match(/4 组 × 10–12 次/g)).toHaveLength(4)
    expect(html).not.toContain('2 组 × 10–12 次')
  })

  it('用户自定义训练备注仍然展示', () => {
    const html = render(h(WeekPlanView), dayDocument({ title: '下肢', isFreeDay: false, note: '我的个性化备注', moves: [] }))
    expect(html).toContain('我的个性化备注')
  })

  it('仅有一条对齐记录且数值未变时，上次参考栏不出现空折叠', () => {
    let doc = newDeviceDocument()
    doc = withSet(doc, makeSet({ profileId: doc.profiles[0].id, day: '2026-12-10', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight: 40, reps: 12 }))
    const html = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: '2026-12-14' }, onClose: noop, onReplace: noop }), doc)
    expect(html).toContain('class="ref-bar ref-static"')
    expect(html).toContain('上次第 1 组')
    expect(html).not.toContain('class="ref-panel"')
    expect(html).not.toContain('<details class="ref-bar">')
  })

  it('同步初始状态不冒充完成，备份入口不展示个人组数', () => {
    expect(syncSummary('off', '')).toBe('本机模式')
    expect(syncSummary('idle', 'test')).toBe('待同步')
    expect(syncSummary('syncing', 'test')).toBe('同步中')
    expect(syncSummary('error', 'test')).toBe('同步失败')
    expect(syncSummary('ok', 'test')).toBe('已同步')
    const html = render(h(SettingsDrawer, { onClose: noop }))
    expect(html).not.toMatch(/账号与备份<\/span><\/span><span class="list-side[^"]*">\d+ 组/)
  })

  it('器械搜索排除收纳设施，但原地图数据以及器械搜索仍正常', () => {
    const facilities = filterEquipment().filter(item => categoryOf(item) === '收纳')
    expect(facilities.length).toBeGreaterThan(0)
    for (const facility of facilities) {
      expect(filterEquipment({ bodyFilter: true, query: facility.displayCode })).toContain(facility)
      expect(filterEquipment({ bodyFilter: true, query: facility.displayCode, trainingOnly: true })).not.toContain(facility)
    }
    expect(filterEquipment({ bodyFilter: true, query: '哑铃', trainingOnly: true }).length).toBeGreaterThan(0)
  })

  it('自重、空杆和计时动作只显示有意义的趋势；负重、助力保留切换', () => {
    const set = { movementId: 'preset:bench-press', mode: 'body' }
    for (const mode of ['body', 'bar']) expect(chartAllowsWeight({ ...set, mode })).toBe(false)
    for (const mode of ['total', 'plates', 'dumbbell', 'assisted']) expect(chartAllowsWeight({ ...set, mode })).toBe(true)
    expect(chartAllowsWeight({ movementId: 'preset:plank', mode: 'total' })).toBe(false)
    let doc = newDeviceDocument()
    const record = makeSet({ profileId: doc.profiles[0].id, day: '2026-12-10', ...set, movementName: '测试动作', reps: 12 })
    doc = withSet(doc, record)
    const html = render(h(DataSheets, { layers: { close: noop, isOpen: id => id === 'chart' }, chart: { set: record, type: 'reps' }, onCloseChart: noop }), doc)
    expect(html).not.toContain('趋势指标')
    expect(html).not.toContain('没有可画的记录')
  })
})
