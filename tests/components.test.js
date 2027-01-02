import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { version as appVersion } from '../package.json'

import App, { beginMapPick, pickedSetContext, startSetFromMap } from '../src/App.jsx'
import BodySheet, { bodyError } from '../src/components/BodySheet.jsx'
import DateSheet from '../src/components/DateSheet.jsx'
import EquipmentCard, { activeMove } from '../src/components/EquipmentCard.jsx'
import LineChart, { labelBaseline } from '../src/components/LineChart.jsx'
import MonthCalendar, { monthCells, shiftMonth, MonthNavigation } from '../src/components/MonthCalendar.jsx'
import PickerSheet, { createCandidate } from '../src/components/PickerSheet.jsx'
import ReplaceSheet from '../src/components/ReplaceSheet.jsx'
import SetSheet, { draftError, planEquipmentSubs, prefillFor, savedToast, skipClickAfterHold } from '../src/components/SetSheet.jsx'
import { canGrabFrom, shouldDismiss } from '../src/components/Sheet.jsx'
import SportSheet, { sportError } from '../src/components/SportSheet.jsx'
import { addDays, listDate, localDate, weekdayNumber } from '../src/core/date.js'
import { EQUIPMENT_BY_ID } from '../src/core/movements.js'
import { equipmentLabel, targetMusclesText } from '../src/core/equipment.js'
import { makeBodyStat, makeProfile, makeSet, makeSport, newDeviceDocument, withBodyStat, withProfile, withSet, withSport, withoutRecord } from '../src/core/schema.js'
import { saveDevice, saveDocument } from '../src/core/store.js'
import DataPage from '../src/pages/DataPage.jsx'
import DataSheets, { chartDefaultMetric, metricFor, weightUnit, historyMonthRange, daysInMonth, HistoryMonthPicker } from '../src/components/DataSheets.jsx'
import { createCustomMovement } from '../src/components/createMovement.js'
import Chrome, { nextProfile, pillText } from '../src/components/Chrome.jsx'
import MapPage, { isDoubleTap, liveTransform, readableScale, settledStyle, settledTransform, settleView } from '../src/pages/MapPage.jsx'
import SettingsDrawer from '../src/pages/SettingsDrawer.jsx'
import TrainingPage from '../src/pages/TrainingPage.jsx'
import { MoveActions, MoveMeta, plannedTargetText, SetProgress } from '../src/pages/TodayView.jsx'
import WeekPlanView, { withTargetSets } from '../src/pages/WeekPlanView.jsx'
import { StoreProvider, useStore } from '../src/state/StoreContext.jsx'
import { addScheme, dayPlan } from '../src/core/plans.js'
import { canonicalMovementId } from '../src/core/movements.js'

// 数据弹层关着时不该扫训练历史：historyDays 套一层计数，其余测试照常走真实实现。
const { historyDaysSpy } = vi.hoisted(() => ({ historyDaysSpy: vi.fn() }))
vi.mock('../src/core/stats.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, historyDays: (...args) => (historyDaysSpy(...args), actual.historyDays(...args)) }
})

const DAY = '2026-12-14' // 周一
// 固定本文件的系统日期，原有“今日训练”测试明确以该日为今天，而不随 CI 实际日期改变。
beforeEach(() => vi.setSystemTime(new Date(2026, 11, 14, 12)))
const noop = () => {}
const layers = { open: noop, close: noop, isOpen: () => false }
const openAll = { open: noop, close: noop, isOpen: () => true }

const memoryStorage = () => {
  const map = new Map()
  return { getItem: (key) => (map.has(key) ? map.get(key) : null), setItem: (key, value) => void map.set(key, String(value)) }
}

const render = (ui, document, device) => {
  const storage = memoryStorage()
  if (document) saveDocument(storage, document)
  if (device) saveDevice(storage, device)
  return renderToStaticMarkup(h(StoreProvider, { storage }, ui))
}

/** 一个带历史的档案：12-08 卧推 40×12；12-10 卧推 42.5×12 与 45×10；一次羽毛球；一条身体数据。 */
const seeded = () => {
  let document = newDeviceDocument()
  const profileId = document.profiles[0].id
  const bench = (day, weight, reps) =>
    makeSet({ profileId, day, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight, reps })
  document = withSet(document, bench('2026-12-08', 40, 12))
  document = withSet(document, bench('2026-12-10', 42.5, 12))
  document = withSet(document, bench('2026-12-10', 45, 10))
  document = withSport(document, makeSport({ profileId, day: '2026-12-10', sportName: '羽毛球', duration: 60 }))
  document = withBodyStat(document, makeBodyStat({ profileId, day: '2026-12-10', weight: 70, bodyFat: 15 }))
  return document
}

/** 把今天所在的星期几改成训练日：默认模板周三 / 周六 / 周日是休息日，断言不能跟着当天日期变。 */
const trainingToday = (document) => {
  const weekday = weekdayNumber(localDate())
  const moves = [{ id: 'preset:bench-press', name: '平板杠铃卧推', targetSets: 3, target: '3 组 × 10–12 次' }]
  return {
    ...document,
    plans: document.plans.map((plan) =>
      plan.entryType === 'planScheme' ? { ...plan, days: { ...plan.days, [weekday]: { title: '今日训练', isFreeDay: false, note: '', moves } } } : plan,
    ),
  }
}

describe('全局壳', () => {
  it('首次打开是干净的「我」档案，三个主 Tab、默认自动同步与设置入口齐备', () => {
    const html = render(h(App), trainingToday(newDeviceDocument()))
    for (const text of ['训练', '地图', '数据', '设置', '今日', '周计划', '记一组', '定位', '自由加练', '记其他运动']) {
      expect(html).toContain(text)
    }
    // 定位入口已换成矢量图标，界面里不再出现 Emoji；同步正常时顶部不显示状态胶囊；全站不再有原生下拉。
    expect(html).not.toContain('📍')
    expect(html).not.toContain('点一下切到')
    expect(html).not.toContain('待同步')
    expect(html).not.toContain('<select')
    // 4 屏横向轨道：今日 / 周计划 / 地图 / 数据
    expect(html).toContain('class="track"')
    expect(html.match(/class="panel"/g)).toHaveLength(4)
  })

  it('顶栏切人胶囊只在多人时出现，只显示当前训练人首字；设置首屏仍是当前训练人概览', () => {
    const base = newDeviceDocument()
    const withTwo = { ...base, profiles: [...base.profiles, { id: 'p2', name: '玉' }] }
    // 只有一位训练人：胶囊不出现
    expect(render(h(App), base)).not.toContain('switch-pill')
    const shell = render(h(App), withTwo)
    expect(shell).toMatch(/class="switch-pill"[^>]*><span class="profile-pill-name">我</)
    expect(shell).toContain('aria-label="切换训练人，当前：我"')
    // 不再带「点一下切到 X」这类废话文案
    expect(shell).not.toContain('点一下切到')
    // 点一下切到下一位，到最后一位再绕回第一位
    expect(nextProfile(withTwo.profiles, base.profiles[0].id).id).toBe('p2')
    expect(nextProfile(withTwo.profiles, 'p2').id).toBe(base.profiles[0].id)
    expect(nextProfile(base.profiles, base.profiles[0].id)).toBeNull()
    const html = render(h(SettingsDrawer, { onClose: noop }), withTwo)
    expect(html).toContain('当前训练人')
    expect(html).toContain('aria-label="当前训练人：我"')
    expect(html).not.toContain('共 2 人')
    // 组数只在「账号与备份」行里写一次，档案卡不再重复
    expect(html).not.toContain('当前训练人 · 0 组')
    expect(html).not.toContain('训练人管理')
  })

  it('顶栏切人胶囊：首字撞车时改显示前两个字，免得两位长得一模一样', () => {
    const base = newDeviceDocument()
    const clash = { ...base, profiles: [{ ...base.profiles[0], name: '张三' }, { id: 'p2', name: '张四' }] }
    // 首字没人撞：仍然只放首字
    expect(pillText(base.profiles, base.profiles[0].id)).toBe('我')
    expect(pillText(clash.profiles, clash.profiles[0].id)).toBe('张三')
    expect(pillText(clash.profiles, 'p2')).toBe('张四')
    // 名字是空的也给出占位，不渲染一个空胶囊
    expect(pillText([{ id: 'p1', name: '  ' }], 'p1')).toBe('?')
    expect(render(h(App), clash)).toMatch(/class="switch-pill"[^>]*><span class="profile-pill-name">张三</)
  })
})

describe('训练页', () => {
  it('今日列出周计划动作、目标与完成组数', () => {
    const html = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), seeded())
    for (const text of ['倒蹬', '坐姿腿弯举', '器械臀桥', '卷腹', '目标 10–12 次', '0/3', '<strong>0</strong><span class="day-count-unit"> / 12 组</span>', '调休换天', '选择自由加练动作']) {
      expect(html).toContain(text)
    }
    // 两个辅助操作并排、无空卡片和重复说明；真实记录仍使用原有列表。
    expect(html).toContain('class="today-extra-actions"')
    expect(html).not.toContain('添加计划外的训练动作')
    expect(html).not.toContain('记录跑步、有氧等运动')
    expect(html).toMatch(/aria-label="选择自由加练动作"[^>]*>.*?自由加练<\/button>/)
    expect(html).toMatch(/aria-label="记其他运动"[^>]*>.*?其他运动<\/button>/)
    const empty = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), { ...seeded(), sets: [], sports: [] })
    expect(empty).not.toContain('class="card today-extras"')
    expect(html).not.toContain('<select')
  })

  it('今日动作行：统一组数单位，超额组照画黄色短条，名称负责定位', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    for (let index = 0; index < 4; index += 1) {
      document = withSet(document, makeSet({ profileId, day: DAY, movementId: 'preset:leg-press', movementName: '倒蹬', equipmentId: 'eq-26', mode: 'total', weight: 60, reps: 12 }))
    }
    const html = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), document)
    expect(html).toContain('<span class="set-progress-text">已记 4 组<span class="set-progress-plan"> · 计划 3 组</span></span><span class="set-progress-bars" aria-hidden="true"><i class="is-done"></i><i class="is-done"></i><i class="is-done"></i><i class="is-done"></i></span>')
    expect(html).toContain('<span class="set-progress-text">0/3 组</span><span class="set-progress-bars" aria-hidden="true"><i class=""></i><i class=""></i><i class=""></i></span>')
    expect(html).toMatch(/class="move-title" aria-label="定位 倒蹬"/)
    expect(html).not.toContain('move-pin')
    expect(html).not.toContain('move-more')
    expect(html).toContain('class="today-manage-toggle" aria-pressed="false">管理')
    expect(html).not.toContain('class="move-actions"')
    expect(html).toContain('aria-label="调休换天"')
  })

  it('管理栏按动作实际能力展示，计划可跳过，备选和恢复默认按需出现', () => {
    const props = { move: { id: 'move', name: '测试动作' }, onReplace: noop, onReset: noop, onAlt: noop, onSkip: noop }
    const free = renderToStaticMarkup(h(MoveActions, props))
    expect(free.match(/<button/g)).toHaveLength(1)
    expect(free).toContain('换器械')
    expect(free).not.toContain('跳过')
    const plan = renderToStaticMarkup(h(MoveActions, { ...props, canSkip: true }))
    expect(plan.match(/<button/g)).toHaveLength(2)
    expect(plan).toContain('今日跳过')
    const all = renderToStaticMarkup(h(MoveActions, { ...props, move: { ...props.move, altId: 'alt', altName: '备选' }, substituted: true, canSkip: true }))
    expect(all.match(/<button/g)).toHaveLength(4)
    expect(all).toContain('恢复默认器械')
    expect(all).toContain('改练：备选')
    const restoredFree = renderToStaticMarkup(h(MoveActions, { ...props, substituted: true }))
    expect(restoredFree.match(/<button/g)).toHaveLength(2)
    expect(restoredFree).not.toContain('跳过')
  })

  it('组数真实显示，保留长目标连续条和自由加练短条', () => {
    const long = renderToStaticMarkup(h(SetProgress, { done: 12, target: 10 }))
    expect(long).toContain('已记 12 组')
    expect(long).toContain('计划 10 组')
    expect(long).toContain('continuous-track')
    expect(long).toContain('width:100%')
    const free = renderToStaticMarkup(h(SetProgress, { done: 12, target: 0 }))
    expect(free).toContain('12 组')
    expect(free.match(/class="is-done"/g)).toHaveLength(12)
  })

  it('动作行排版：保留原版字号、加号热区，组数分栏与管理栏触控独立', () => {
    const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8')
    expect(css).not.toContain('.add-set:active, .move-title, .move-detail:active')
    expect(css).toContain('.add-set:active:not(:disabled), .move-title:active:not(:disabled), .move-detail:active:not(:disabled)')
    expect(css).not.toContain('.move-pin')
    expect(css).not.toContain('.move-more')
    expect(css).toContain('.move-heading { display: flex; align-items: center; gap: 2px;')
    expect(css).toContain('grid-template-columns: 56px minmax(0, 1fr)')
    expect(css).toContain('.set-progress-bars { display: flex; flex-wrap: wrap;')
    expect(css).toMatch(/\.add-set \{[^}]*width: 48px; height: 48px;/)
    expect(css).toMatch(/\.add-set::before \{[^}]*inset: 6px;/)
    expect(css).toMatch(/\.move-actions > button \{[^}]*min-height: 44px;/)
    expect(css).toMatch(/\.move-actions::before \{[^}]*inset: 6px 0;/)
  })

  it('每周可管理多套方案并逐日编辑', () => {
    const html = render(h(WeekPlanView), trainingToday(seeded()))
    for (const text of ['方案管理', '周一', '周日', '编辑', '3 组 × 10–12 次']) {
      expect(html).toContain(text)
    }
    expect(html).not.toContain('<select')
    expect(html).not.toContain('aria-label="当前生效方案"')
    const base = trainingToday(seeded())
    const { document: multiple } = addScheme(base, base.profiles[0].id, 'balanced', '第二方案')
    expect(render(h(WeekPlanView), multiple)).toContain('aria-label="当前生效方案"')
    const weekday = weekdayNumber(localDate())
    const withNote = { ...base, plans: base.plans.map(plan => plan.entryType === 'planScheme' ? { ...plan, days: { ...plan.days, [weekday]: { ...plan.days[weekday], note: '测试计划说明' } } } : plan) }
    expect(render(h(WeekPlanView), withNote)).toContain('测试计划说明')
  })

  it('超额完成时显示实际有效组数与完成对勾，不再额外说明', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    // 计划日 4 个动作 × 3 组 = 12 组，全部做完，倒蹬又多做了 1 组。
    for (const [movementId, count] of [['preset:leg-press', 4], ['preset:seated-leg-curl', 3], ['equipment:eq-16', 3], ['preset:crunch', 3]]) {
      for (let index = 0; index < count; index += 1) {
        document = withSet(document, makeSet({ profileId, day: DAY, movementId, movementName: movementId, equipmentId: '', mode: 'body', weight: null, reps: 10 }))
      }
    }
    const html = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), document)
    const header = html.slice(html.indexOf('class="card day-head"'), html.indexOf('</header>', html.indexOf('class="card day-head"')))
    expect(header).toContain('<strong>13</strong><span class="day-count-unit"> 组</span>')
    expect(header).toContain('aria-label="今日计划已完成"')
    expect(header).toContain('class="icon day-complete-check"')
    expect(header).toContain('aria-valuenow="12"')
    expect(header).toContain('width:100%')
    expect(header).not.toContain('多练')
    expect(header).not.toContain('mascot-completed')
    expect(header).not.toContain('>今日计划已完成<')
    // Actual groups include free training and all valid historical classifications, not incomplete rows.
    const free = makeSet({ profileId, day: DAY, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', mode: 'total', weight: 35, reps: 10, planSlotId: null })
    const warm = { ...makeSet({ profileId, day: DAY, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', mode: 'total', weight: 5, reps: 10 }), setType: 'warmup' }
    const partial = { ...makeSet({ profileId, day: DAY, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', mode: 'total', weight: 20, reps: 10 }), weight: null }
    const updated = [free, warm, partial].reduce(withSet, document)
    const next = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), updated)
    expect(next).toContain('<strong>15</strong><span class="day-count-unit"> 组</span>')
    expect(next).toContain('aria-valuenow="12"')
  })

  it('今日动作行：中途换器械后，列表组序和记组弹层一样从头数', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    const legPress = (equipmentId, mode, weight) => makeSet({ profileId, day: DAY, movementId: 'preset:leg-press', movementName: '倒蹬', equipmentId, mode, weight, reps: 10 })
    document = withSet(document, legPress('eq-26', 'plates', 40))
    document = withSet(document, legPress('eq-26', 'plates', 45))
    document = withSet(document, legPress('eq-15', 'total', 30))
    const html = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), document)
    // 当前器械是最近用的那台（eq-15）：首屏只显示这台上的最近一组，旧器械的组明细默认折叠但没有被改写。
    expect(html).toContain('30 kg × 10 次')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('<span>第 1 组')
    expect(html).toContain('<strong>3</strong><span class="day-count-unit"> / 12 组</span>')
  })

  it('计划日一个动作都没有时，不显示「0 / 0 组」和空进度条', () => {
    const base = seeded()
    const weekday = weekdayNumber(DAY)
    const document = {
      ...base,
      plans: base.plans.map((plan) => (plan.entryType === 'planScheme' ? { ...plan, days: { ...plan.days, [weekday]: { title: '空计划日', isFreeDay: false, note: '', moves: [] } } } : plan)),
    }
    const html = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), document)
    expect(html).toContain('待安排')
    expect(html).not.toContain('0 / 0 组')
    expect(html).not.toContain('day-progress')
  })

  it('翻到别的日期时，文案不再说「今天」', () => {
    const html = render(h(TrainingPage, { day: '2026-12-11', onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), seeded())
    // 历史日期仍显示两个简洁的补充操作，不使用今天的空状态文案。
    expect(html).toContain('12月11日 · 周五')
    expect(html).toContain('aria-label="选择自由加练动作"')
    expect(html).toContain('aria-label="记其他运动"')
    expect(html).not.toContain('记录跑步、有氧等运动')
    expect(html).not.toContain('今天还没有记录。')
    expect(html).not.toContain('这天还没有记录。')
  })

  it('跨年的日期在标题里补上年份', () => {
    const html = render(h(TrainingPage, { day: '2025-12-20', onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), seeded())
    expect(html).toContain('2025年12月20日')
  })

  it('周计划目标组数：负数忽略、超出 99 收口到 99、说明里的组数跟着变', () => {
    const move = { id: 'preset:bench-press', name: '平板杠铃卧推', targetSets: 3, target: '3 组 × 8–12 次' }
    // 数字键盘上误触「−」打出的负数：保持原来的值，计划卡不会显示「-3 组」
    expect(withTargetSets(move, -3)).toBe(move)
    // 超出输入框上限：收口到 99，组数框与说明一致（否则组数框清空、说明还写着「100 组」）
    expect(withTargetSets(move, 100)).toEqual({ targetSets: 99, target: '99 组 × 8–12 次' })
    // 0：取消组数，说明保持原样
    expect(withTargetSets(move, 0).targetSets).toBeUndefined()
    expect(withTargetSets(move, 0).target).toBe('8–12 次')
    // 说明里残留的负数也能被下一次输入纠正
    expect(withTargetSets({ ...move, targetSets: -3, target: '-3 组 × 8–12 次' }, 3)).toEqual({ targetSets: 3, target: '3 组 × 8–12 次' })
  })
})

describe('地图页', () => {
  it('示意地图去掉常驻多余工具，设施仅显示位置', () => {
    const html = render(h(MapPage, { focus: null, layers, onStartSet: noop, onUseAsReplacement: noop }), seeded())
    expect(html).toContain('楼梯口')
    expect(html).toContain('data-eq="eq-29"')
    expect(html).not.toContain('data-eq="eq-r01"')
    expect(html).toContain('data-facility="eq-r01"')
    expect(html.match(/data-eq="/g)).toHaveLength(45)
    expect(html).not.toContain('data-eq="eq-03"')
    for (const label of ['切换到平面图', '放大', '缩小', '复位']) expect(html).not.toContain(`aria-label="${label}"`)
  })

  it('地图部位顺序按上半身、腹部、下半身，搜索与筛选保留', () => {
    const html = render(h(MapPage, { focus: null, layers, onStartSet: noop, onUseAsReplacement: noop }), seeded())
    const tools = html.slice(html.indexOf('map-tools'), html.indexOf('map-stage'))
    expect(tools).toContain('aria-label="搜索器械"')
    expect(tools).toContain('class="chips chips--parts"')
    const order = ['全部', '胸部', '背部', '肩部', '手臂', '腹部', '臀部', '腿部']
    expect([...tools.matchAll(/class="chip(?: is-active)?" aria-label="([^"]+)"/g)].map(match => match[1])).toEqual(order)
    for (const name of ['综合训练', '自由重量', '收纳设施']) expect(tools).not.toContain(name)
  })

  it('旧设备即使保存了平面图偏好也使用唯一示意地图', () => {
    const storage = memoryStorage()
    saveDocument(storage, seeded())
    storage.setItem('easy-pro-device-v1', JSON.stringify({ mapMode: 'real' }))
    const html = renderToStaticMarkup(h(StoreProvider, { storage }, h(MapPage, { focus: null, layers, onStartSet: noop, onUseAsReplacement: noop })))
    expect(html).toContain('portrait-map')
    expect(html).not.toContain('floorplan-drawing')
    expect(html).not.toContain('切换到示意图')
  })

  it('定位放大：唯一竖版示意图沿用 260 单位窗口，并夹紧到可读上下限', () => {
    const size = { width: 360, height: 553 }
    // 示意图：一屏 260 单位宽，且不超过上限；视口太窄时不低于全览比例。
    expect(readableScale(size, 0.923, 5.5)).toBeCloseTo(360 / 260, 3)
    expect(readableScale(size, 0.923, 1)).toBe(1)
    expect(readableScale({ width: 100, height: 553 }, 0.4, 2.5)).toBe(0.4)
    expect(readableScale({ width: 840, height: 390 }, 0.9, 5.5)).toBeCloseTo(390 / 260, 3)
    expect(readableScale({ width: 1200, height: 1200 }, 2, 5.5)).toBe(3)
  })

  it('器械卡关掉后视图按整个视口夹紧：全览下回到居中，放大时不露空白', () => {
    const size = { width: 360, height: 553 }
    const content = { width: 390, height: 592 }
    const fit = Math.min(size.width / content.width, size.height / content.height)
    // 全览但被卡片挤偏（y = -270，顶部器械被工具区挡住、底部留出 276px 空带）：回到居中
    const centered = settleView({ scale: fit, x: 0, y: -270 }, size, content, fit, 5.5)
    expect(centered.scale).toBe(fit)
    expect(centered.x).toBe(0)
    expect(centered.y).toBeCloseTo((size.height - content.height * fit) / 2, 1)
    // 放大后底部露白（y 太小）：夹到内容底边贴住视口底边，缩放不动
    const zoomed = settleView({ scale: 1.38, x: -100, y: -526 }, size, content, fit, 5.5)
    expect(zoomed.scale).toBe(1.38)
    expect(zoomed.y).toBeCloseTo(size.height - content.height * 1.38, 1)
    // 缩放越界也收回来
    expect(settleView({ scale: 0.1, x: 0, y: 0 }, size, content, fit, 5.5).scale).toBe(fit)
    expect(settleView({ scale: 99, x: 0, y: 0 }, size, content, fit, 5.5).scale).toBe(5.5)
  })
})

describe('数据页', () => {
  it('展示坚持度、近期进步、身体数据与训练历史', () => {
    const html = render(h(DataPage, { layers, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), seeded())
    expect(html).toContain('本周训练')
    // 双卡只突出天数，组数、周数与原有其他运动计数保留为辅助文字。
    expect(html).toContain('class="data-summary-grid"')
    expect(html.match(/class="card data-summary-card"/g)).toHaveLength(2)
    expect(html).toContain('class="t-sub data-summary-meta">3 组 · 1 周</p>')
    expect(html).toContain('class="t-cap data-summary-sports">其他运动 1 项</p>')
    expect(html).toContain('class="card data-history-card"')
    expect(html).not.toContain('>12 天</small>')
    expect(html).toContain('<span class="delta"><span class="delta-num">+2.5</span><span class="delta-unit">kg</span></span>')
    expect(html).toContain('>70</strong>')
    expect(html).toContain('全部身体数据')
    expect(html).toContain('训练历史')
    // 三个弹层由 DataSheets 在轨道外渲染，首屏本身不再带任何 fixed 弹层
    expect(html).not.toContain('sheet-backdrop')
  })

  it('有训练记录时，数据首页只保留训练历史入口，不再展开全部动作趋势', () => {
    const html = render(h(DataPage, { onOpenBody: noop, onOpenBodyDetail: noop, onOpenHistory: noop, onOpenChart: noop }), seeded())
    expect(html).toContain('训练历史')
    expect(html).toContain('近期进步')
    expect(html).not.toContain('动作趋势')
    expect(html).not.toContain('搜索动作')
  })

  it('累计训练：没有其他运动时省略该项，也没有多余分隔符', () => {
    const document = { ...seeded(), sports: [] }
    const html = render(h(DataPage, { onOpenBody: noop, onOpenBodyDetail: noop, onOpenHistory: noop, onOpenChart: noop }), document)
    expect(html).toContain('class="t-sub data-summary-meta">3 组 · 1 周</p>')
    expect(html).not.toContain('其他运动')
  })

  it('近期进步：数字与单位分两栏对齐；身体数据未记录指标不占位', () => {
    const html = render(h(DataPage, { onOpenBody: noop, onOpenBodyDetail: noop, onOpenHistory: noop, onOpenChart: noop }), seeded())
    // 数字右对齐到固定宽度、单位从同一处起头：行与行之间两栏各自成列
    const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8')
    expect(css).toContain('.delta-num { min-width: 3em;')
    expect(css).toContain('.delta-unit { flex: 0 0 3.5em; width: 3.5em;')
    // 数字是主角（标题字号加粗），单位退成小字
    expect(css).toContain('font-size: var(--fs-head); font-weight: 700; text-align: right;')
    expect(css).toContain('font-size: var(--fs-sub); font-weight: 400; text-align: left;')
    // 有数据的指标才带单位；没记录过只写「—」
    expect(html).toContain('<strong>70</strong><span>kg</span>')
    expect(html).not.toContain('<strong>—</strong></p>')
    expect(html).not.toContain('<strong>—</strong><span>')
    // 入口行与卡片内容左右对齐，不再比标题多缩进 4px
    expect(css).toContain('min-height: var(--tap); margin-top: 8px; padding: 0; background: none;')
  })

  it('近期进步：今天刷新的纪录写「今天」，不再挂吉祥物头像', () => {
    let document = newDeviceDocument()
    const profileId = document.profiles[0].id
    const today = localDate()
    const bench = (day, weight) => makeSet({ profileId, day, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight, reps: 12 })
    document = withSet(document, bench(addDays(today, -3), 40))
    document = withSet(document, bench(today, 42.5))
    const html = render(h(DataPage, { onOpenBody: noop, onOpenBodyDetail: noop, onOpenHistory: noop, onOpenChart: noop }), document)
    expect(html).toContain('<span class="t-sub growth-date">今天</span>')
    expect(html).not.toContain('mascot')
  })

  it('身体数据记录行：只显示选择指标并保留编辑入口', () => {
    const openAll = { open: noop, close: noop, isOpen: () => true }
    const html = render(h(DataSheets, { layers: openAll, chart: null, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), seeded())
    expect(html).toContain('<strong>70 kg</strong>')
    expect(html).not.toContain('体脂率 <strong>15</strong>')
    expect(html).toContain('body-history-row')
  })

  it('数据弹层渲染在轨道之外', () => {
    const openAll = { open: noop, close: noop, isOpen: () => true }
    const html = render(h(DataSheets, { layers: openAll, chart: { set: { id: 's1', movementId: 'preset:bench-press', day: '2026-12-10' } }, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), seeded())
    expect(html).toContain('全部身体数据')
    expect(html).toContain('训练历史')
    expect(html).not.toContain('class="track"')
  })

  it('训练历史与身体数据的日期用中文写法：今年不带年份，跨年补上', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    document = withBodyStat(document, makeBodyStat({ profileId, day: '2025-11-20', weight: 69 }))
    const openAll = { open: noop, close: noop, isOpen: () => true }
    const html = render(h(DataSheets, { layers: openAll, chart: null, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), document)
    const year = localDate().slice(0, 4)
    expect(html).toContain('2025年11月20日')
    expect(html).not.toContain('>2025-11-20<')
    expect(html).not.toContain(`>${year}-12-10<`)
  })

  it('训练历史：默认只渲染最近两天的记录，唯一动作不重复展示器械', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    document = withSet(document, makeSet({ profileId, day: '2026-12-09', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight: 40, reps: 12 }))
    const historyOnly = { open: noop, close: noop, isOpen: (id) => id === 'history' }
    const html = render(h(DataSheets, { layers: historyOnly, chart: null, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), document)
    const history = html.slice(html.indexOf('训练历史'))
    // 三天：12-10（2 组 + 1 项运动）、12-09（1 组）展开；12-08 只留标题，不渲染它的 3 组
    expect(history).toContain('12月8日')
    expect(history.match(/class="record"/g)).toHaveLength(4)
    expect(history).not.toContain(`<span class="tag">${equipmentLabel(EQUIPMENT_BY_ID['eq-29'])}</span>`)
    expect(history).toContain('40 kg × 12 次')
    expect(history).toContain(`40 kg × 12 次，${equipmentLabel(EQUIPMENT_BY_ID['eq-29'])}`)
    expect(history).not.toContain('<span class="tag">F01</span>')
  })

  it('趋势图：重量单位跟着计重方式走（挂片按每侧、哑铃按每只）', () => {
    expect(weightUnit('plates')).toBe(' kg/侧')
    expect(weightUnit('dumbbell')).toBe(' kg/只')
    expect(weightUnit('total')).toBe(' kg')
    expect(weightUnit('assisted')).toBe(' kg')
    let document = seeded()
    const profileId = document.profiles[0].id
    const legPress = (day, weight) => makeSet({ profileId, day, movementId: 'preset:leg-press', movementName: '器械倒蹬', equipmentId: 'eq-26', mode: 'plates', perSide: true, weight, reps: 12 })
    document = withSet(document, legPress('2026-12-08', 25))
    document = withSet(document, legPress('2026-12-10', 30))
    const openAll = { open: noop, close: noop, isOpen: () => true }
    const chart = { set: { id: 's1', movementId: 'preset:leg-press', mode: 'plates', day: '2026-12-10' } }
    const html = render(h(DataSheets, { layers: openAll, chart, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), document)
    // 进步列表里写的是「+5 kg/侧」，图上终点也得是「30 kg/侧」
    expect(html).toContain('30 kg/侧')
    expect(html).not.toContain('30 kg<')
  })

  it('趋势图按点击的进步类型默认进入次数或重量，避免次数进步误开重量图', () => {
    expect(chartDefaultMetric({ type: 'reps' })).toBe('reps')
    expect(chartDefaultMetric({ type: 'duration' })).toBe('reps')
    expect(chartDefaultMetric({ type: 'weight' })).toBe('weight')
    expect(chartDefaultMetric({ type: 'assistance' })).toBe('weight')
    const chartOnly = { open: noop, close: noop, isOpen: (id) => id === 'chart' }
    const chart = { type: 'reps', set: { id: 's1', movementId: 'preset:bench-press', mode: 'total', day: '2026-12-10' } }
    const html = render(h(DataSheets, { layers: chartOnly, chart, onCloseChart: noop }), seeded())
    expect(html).toContain('aria-label="次数" aria-pressed="true"')
    expect(html).toContain('aria-label="重量" aria-pressed="false"')
  })

  it('数据首页：不再提前扫描训练历史，仅点击历史入口后计算', () => {
    historyDaysSpy.mockClear()
    render(h(DataPage, {}), seeded())
    expect(historyDaysSpy).not.toHaveBeenCalled()
  })

  it('身体数据默认保留三项核心指标，额外指标按需查看', () => {
    const bodyLayers = { ...layers, isOpen: (key) => key === 'bodyDetail' }
    const html = render(h(DataSheets, { layers: bodyLayers }), seeded())
    expect(html).toContain('class="chips chips--metrics"')
    expect(html.match(/class="chip(?: is-active)?"/g)).toHaveLength(3)
    expect(html).toContain('aria-label="骨骼肌量" aria-pressed="false">骨骼肌</button>')
  })

  it('全部身体数据：换了训练人后回到默认的体重', () => {
    expect(metricFor({ profileId: 'p1', value: 'bodyFat' }, 'p1')).toBe('bodyFat')
    expect(metricFor({ profileId: 'p1', value: 'bodyFat' }, 'p2')).toBe('weight')
  })

  it('训练历史月历：周一起始，有力量训练的日子点黄点，只有其他运动的日子点灰环', () => {
    // 2026-12-01 是周二：前面补 1 个空格；12 月有 31 天
    const cells = monthCells('2026-12')
    expect(cells[0]).toBe('')
    expect(cells[1]).toBe('2026-12-01')
    expect(cells).toHaveLength(32)
    expect(cells.at(-1)).toBe('2026-12-31')
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')

    let document = seeded()
    const profileId = document.profiles[0].id
    document = withSport(document, makeSport({ profileId, day: '2026-12-09', sportName: '羽毛球', duration: 60 }))
    const openAll = { open: noop, close: noop, isOpen: () => true }
    const html = render(h(DataSheets, { layers: openAll, chart: null, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), document)
    const history = html.slice(html.indexOf('训练历史'))
    expect(history).toContain('打卡月历')
    expect(history).toContain('2026年12月')
    expect(history).toContain('class="cal-cell is-sets"')
    expect(history).toContain('class="cal-cell is-sports"')
    // 每天的折叠标题带着日期，月历点选后靠它定位
    expect(history).toContain('data-day="2026-12-09"')
    expect(history).toContain('data-day="2026-12-08"')
  })

  it('趋势图只画打开那条记录的计重方式，并说明其余的没画', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    document = withSet(document, makeSet({ profileId, day: '2026-12-12', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-28', mode: 'plates', weight: 20, reps: 12 }))
    const openAll = { open: noop, close: noop, isOpen: () => true }
    const chart = { set: { id: 's1', movementId: 'preset:bench-press', equipmentId: 'eq-29', mode: 'total', day: '2026-12-10' } }
    const html = render(h(DataSheets, { layers: openAll, chart, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), document)
    expect(html).toContain('另有 1 组不同条件的记录')
  })

  it('近期进步默认只列最近 5 条，顶部全部进入详情，展示同一范围的完整记录', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    for (const [index, movementId] of ['preset:lat-pulldown', 'preset:leg-press', 'preset:pec-deck-fly', 'preset:barbell-curl', 'preset:seated-leg-curl'].entries()) {
      document = withSet(document, makeSet({ profileId, day: '2026-12-01', movementId, movementName: movementId, equipmentId: 'eq-29', mode: 'total', weight: 40, reps: 12 }))
      document = withSet(document, makeSet({ profileId, day: '2026-12-14', movementId, movementName: movementId, equipmentId: 'eq-29', mode: 'total', weight: 40 + (index + 1) * 2.5, reps: 12 }))
    }
    const html = render(h(DataPage, { onOpenBody: noop, onOpenBodyDetail: noop, onOpenHistory: noop, onOpenChart: noop }), document)
    expect(html).toContain('class="data-growth-all" aria-haspopup="dialog">全部')
    expect(render(h(DataPage, {}), seeded())).not.toContain('data-growth-all')
    expect(html).not.toContain('展开全部')
    expect(html).not.toContain('同次数重量提升')
    expect(html.match(/class="record"/g)).toHaveLength(5)
    const growthOnly = { open: noop, close: noop, isOpen: (id) => id === 'growth' }
    const full = render(h(DataSheets, { layers: growthOnly, chart: null, onCloseChart: noop, onOpenChart: noop }), document)
    expect(full).toContain('aria-label="全部进步"')
    expect(full).toContain('近 30 天')
    expect(full).toContain('同次数重量提升')
    expect(full.match(/class="record"/g)).toHaveLength(6)
  })

  it('数据页空状态：不重复说「0 周 0 天 0 组」，空文案不与标题里的「近 30 天」重复', () => {
    const html = render(h(DataPage, { layers, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), newDeviceDocument())
    expect(html).toContain('还没有新纪录')
    expect(html).not.toContain('近 30 天还没有新纪录')
    expect(html).toContain('累计训练')
    expect(html).not.toContain('0 周')
    expect(html).not.toContain('data-growth-all')
  })

  it('近期进步不展开挤压首页，今日页只有日期触发器', () => {
    const html = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), seeded())
    // 日期改成弹层触发器：页面里不再有原生日期框，点一下直出 DateSheet
    expect(html).not.toContain('type="date"')
    expect(html).toContain('aria-haspopup="dialog"')
    // 进步首页始终只预览，完整列表通过标题右侧的弹层入口打开。
    const data = render(h(DataPage, { onOpenBody: noop, onOpenBodyDetail: noop, onOpenHistory: noop, onOpenChart: noop }), seeded())
    expect(data).not.toContain('>收起</button>')
  })
})

describe('弹层', () => {
  it('记组：今天第 1 组对齐上次第 1 组并预填', () => {
    const html = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, onClose: noop, onReplace: noop }), seeded())
    expect(html).toContain('平板杠铃卧推')
    expect(html).toContain('第 1 组')
    expect(html).toContain('上次第 1 组')
    expect(html).toContain('42.5 kg × 12 次')
    expect(html).toContain('value="42.5"')
    expect(html).toContain('value="12"')
    expect(html).toContain('保存')
    // 与上次持平时不再显示差值胶囊
    expect(html).not.toContain('持平')
    expect(html).not.toContain('pill is-up')
  })

  it('记组：今天已有 1 组时对到上次第 2 组', () => {
    const document = seeded()
    const profileId = document.profiles[0].id
    const today = makeSet({ profileId, day: DAY, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight: 42.5, reps: 12 })
    const html = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, onClose: noop, onReplace: noop }), withSet(document, today))
    expect(html).toContain('平板杠铃卧推')
    expect(html).toContain('第 2 组')
    expect(html).toContain('上次第 2 组')
    expect(html).toContain('45 kg × 10 次')
  })

  it('记组：没有同条件记录时，展示其他器械的历史，但不能一键复制', () => {
    // 卧推只在 eq-29 上练过；现在在 eq-28 上记，没有可对齐的记录
    const html = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-28', day: DAY }, onClose: noop, onReplace: noop }), seeded())
    expect(html).not.toContain('上次没有同条件记录')
    expect(html).toContain('其他器械，仅供参考')
    expect(html).toContain('45 kg 总重 × 10 次')
    expect(html).not.toContain('fill-btn')
    expect(html).not.toContain('value="45"')
    expect(html).not.toContain('未标器械旧记录参考')
  })

  it('记组：有同条件记录时不给沿用', () => {
    const html = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, onClose: noop, onReplace: noop }), seeded())
    expect(html).toContain('上次第 1 组')
    expect(html).toContain('42.5 kg × 12 次')
    expect(html).not.toContain('沿用')
  })

  it('记组：长按连发之后松手补发的那次 click 跳过，轻点不受影响', () => {
    // 没连发过（没记下结束时刻）：照常走一步
    expect(skipClickAfterHold(0, 1000)).toBe(false)
    // 连发结束 10ms 后紧跟着的 click：跳过，松手瞬间不多跳 1 步
    expect(skipClickAfterHold(5000, 5010)).toBe(true)
    // 之后（比如键盘触发）的 click：照常
    expect(skipClickAfterHold(5000, 6000)).toBe(false)
  })

  it('记组：修改已有的一组', () => {
    const document = seeded()
    const html = render(h(SetSheet, { ctx: { editId: document.sets[2].id }, onClose: noop, onReplace: noop }), document)
    expect(html).toContain('平板杠铃卧推')
    expect(html).toContain('第 2 组')
    expect(html).toContain('value="45"')
    expect(html).toContain('删除')
  })

  it('记组：修改当天第 1 组时仍是「第 1 组」，参考对到上次第 1 组', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    const today = (weight, reps) => makeSet({ profileId, day: DAY, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight, reps })
    document = withSet(document, today(42.5, 12))
    document = withSet(document, today(45, 10))
    const html = render(h(SetSheet, { ctx: { editId: document.sets[document.sets.length - 2].id }, onClose: noop, onReplace: noop }), document)
    expect(html).toContain('平板杠铃卧推')
    expect(html).toContain('第 1 组')
    expect(html).toContain('上次第 1 组')
    expect(html).toContain('42.5 kg × 12 次')
    // 与对齐组持平，不该冒出差值胶囊
    expect(html).not.toContain('diff-row')
  })

  it('记组：差值胶囊的单位与方向跟着计重方式走', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    const add = (day, movementId, movementName, equipmentId, mode, weight, reps, perSide = false) =>
      withSet(document, makeSet({ profileId, day, movementId, movementName, equipmentId, mode, weight, reps, perSide }))
    const editLast = () => render(h(SetSheet, { ctx: { editId: document.sets[document.sets.length - 1].id }, onClose: noop, onReplace: noop }), document)
    // 计时：时长变化写秒，不写「次」
    document = add('2026-12-10', 'preset:plank', '平板支撑', '', 'body', null, 45)
    document = add(DAY, 'preset:plank', '平板支撑', '', 'body', null, 60)
    expect(editLast()).toContain('class="pill is-up">+15 秒</span>')
    // 助力：助力减少是进步（绿），助力加重是退步（普通色）
    document = add('2026-12-10', 'preset:assisted-pull-up', '辅助引体', 'eq-14', 'assisted', 25, 10)
    document = add(DAY, 'preset:assisted-pull-up', '辅助引体', 'eq-14', 'assisted', 20, 10)
    expect(editLast()).toContain('class="pill is-up">−5 kg</span>')
    document = add(DAY, 'preset:assisted-pull-up', '辅助引体', 'eq-14', 'assisted', 27.5, 10)
    expect(editLast()).toContain('class="pill">+2.5 kg</span>')
    // 每侧：写清是哪一侧；哑铃按每只计
    document = add('2026-12-10', 'preset:dumbbell-row', '单臂哑铃划船', 'eq-31', 'dumbbell', 12, 8, true)
    document = add(DAY, 'preset:dumbbell-row', '单臂哑铃划船', 'eq-31', 'dumbbell', 14, 10, true)
    const html = editLast()
    expect(html).toContain('class="pill is-up">+2 次/侧</span>')
    expect(html).toContain('class="pill is-up">+2 kg/只</span>')
  })

  it('记组：负的重量 / 次数与空值都不放行', () => {
    expect(draftError(null, null)).toBe('请至少填写重量或次数')
    expect(draftError(-5, 8)).toBe('重量和次数不能小于 0')
    expect(draftError(40, -3)).toBe('重量和次数不能小于 0')
    expect(draftError(0, 0)).toBe('')
    expect(draftError(40, null)).toBe('')
    expect(draftError(null, 12)).toBe('')
  })

  it('换器械：候选带名称与原因，不展示内部编码', () => {
    const html = render(h(ReplaceSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', mode: 'total' }, onClose: noop, onPick: noop }), seeded())
    expect(html).toContain('换器械')
    expect(html).toContain('同动作')
    expect(html).toContain('当前：')
    expect(html).not.toContain('class="code"')
    expect(html).not.toContain('F01')
    expect(html).toContain(equipmentLabel(EQUIPMENT_BY_ID['eq-29']))
  })

  it('换器械：只在同名器械时保留方位，删除重复分类', () => {
    const html = render(h(ReplaceSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', mode: 'total' }, onClose: noop, onPick: noop }), seeded())
    // 编码首字母已经是分区（A09 = A 区），只有同名的三台坐姿推胸机才补一句方位
    expect(html).toContain('地图左侧')
    expect(html).not.toContain('同部位')
    expect(html).not.toContain('同肌群')
    expect(html).not.toContain('A 区')
    expect(html).not.toContain('F 区')
  })

  it('换器械：只显示同一动作、同一计重方式的上次记录', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    // 候选器械上别的动作（器械夹胸）与别的计重方式（挂片）的成绩都不该出现在卧推的替换列表里。
    document = withSet(document, makeSet({ profileId, day: '2026-12-11', movementId: 'preset:pec-deck-fly', movementName: '器械夹胸', equipmentId: 'eq-05', mode: 'total', weight: 40, reps: 12 }))
    document = withSet(document, makeSet({ profileId, day: '2026-12-11', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-28', mode: 'plates', weight: 20, reps: 10 }))
    document = withSet(document, makeSet({ profileId, day: '2026-12-12', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight: 45, reps: 10 }))
    const html = render(h(ReplaceSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', mode: 'total' }, onClose: noop, onPick: noop }), document)
    expect(html).not.toContain('40 kg × 12 次')
    expect(html).not.toContain('20 kg/侧 × 10 次')
  })

  it('其他运动：8 种预设', () => {
    const html = render(h(SportSheet, { ctx: { day: DAY }, onClose: noop }), seeded())
    for (const name of ['羽毛球', '网球', '普拉提', '跑步', '游泳', '瑜伽', '骑行', '爬坡']) expect(html).toContain(`aria-label="${name}"`)
    expect(html).toContain('class="chips chips--sports"')
    expect(html).not.toContain('>取消</button>')
  })

  it('其他运动：名称必填，时长不能为负', () => {
    expect(sportError('', 30)).toBe('请填写运动名称')
    expect(sportError('   ', null)).toBe('请填写运动名称')
    expect(sportError('羽毛球', -45)).toBe('时长不能小于 0')
    expect(sportError('羽毛球', null)).toBe('')
    expect(sportError('羽毛球', 0)).toBe('')
  })

  it('身体数据：常用三项优先，额外数据有值时自动展开', () => {
    const html = render(h(BodySheet, { ctx: { day: DAY }, onClose: noop }), seeded())
    for (const label of ['体重（kg）', '体脂率（%）', '骨骼肌量（kg）']) expect(html).toContain(label)
    expect(html).toContain('更多身体数据')
    for (const label of ['胸围（cm）', '腰围（cm）', '臀围（cm）']) expect(html).not.toContain(label)
    const base = seeded()
    const existing = withBodyStat(base, makeBodyStat({ profileId: base.profiles[0].id, day: DAY, waist: 82 }))
    const edit = render(h(BodySheet, { ctx: { day: DAY }, onClose: noop }), existing)
    for (const label of ['胸围（cm）', '腰围（cm）', '臀围（cm）']) expect(edit).toContain(label)
    expect(edit).toContain('value="82"')
    expect(html).not.toContain('可不填')
    expect(html).not.toContain('按需填写')
    expect(html).toMatch(/<button[^>]*class="btn btn-lg btn-primary"[^>]*disabled=""[^>]*>保存<\/button>/)
    expect(bodyError({ weight: null, bodyFat: ' ' })).toBe('请至少填写一项')
  })

  it('身体数据：按日期载入那天已有的数值；全空与负数都不放行', () => {
    const html = render(h(BodySheet, { ctx: { day: '2026-12-10' }, onClose: noop }), seeded())
    expect(html).toContain('修改身体数据')
    expect(html).toContain('value="70"')
    const empty = { weight: '', bodyFat: '', skeletalMuscle: '', chest: '', waist: '', hips: '' }
    expect(bodyError(empty)).toBe('请至少填写一项')
    expect(bodyError({ ...empty, weight: '-70' })).toBe('数值不能小于 0')
    expect(bodyError({ ...empty, weight: '70' })).toBe('')
    expect(bodyError({ ...empty, weight: '0' })).toBe('')
  })

  it('器械详情卡：隐藏编码、默认折叠指导并简化开始记组', () => {
    const html = render(h(EquipmentCard, { item: EQUIPMENT_BY_ID['eq-29'], pendingMoveId: '', onClose: noop, onStartSet: noop, onUseAsReplacement: noop }), seeded())
    expect(html).not.toContain('F01')
    expect(html).toContain('class="btn btn-primary">开始记组</button>')
    expect(html).not.toContain('开始记组 ·')
    expect(html).toContain('<details class="eq-guide"><summary><span>动作指导</span>')
    expect(html).not.toMatch(/<details class="eq-guide"[^>]* open/)
    expect(html).toContain('上次 · 12月10日</span><strong>45 kg × 10 次</strong>')
    expect(html).toContain('检查安全杠高度')
  })

  it('自由组定位卡仍保留开始记组，但不能修改计划器械', () => {
    const props = {item: EQUIPMENT_BY_ID['eq-29'], pendingMoveId:'preset:bench-press', onClose:noop, onStartSet:noop, onUseAsReplacement:noop}
    expect(render(h(EquipmentCard,props),seeded())).toContain('设为当前替换器械')
    const html=render(h(EquipmentCard,{...props,allowReplacement:false}),seeded())
    expect(html).toContain('开始记组')
    expect(html).not.toContain('设为当前替换器械')
  })

  it('器械详情卡：地图已有定位，不重复方位或编号', () => {
    const html = render(h(EquipmentCard, { item: EQUIPMENT_BY_ID['eq-43'], pendingMoveId: '', onClose: noop, onStartSet: noop, onUseAsReplacement: noop }), seeded())
    expect(html).not.toContain('A09')
    expect(html).not.toContain('地图左侧')
    expect(html).not.toContain('A 区')
  })

  it('器械详情卡：划船肌群规范化，多动作器械按实际所选动作显示肌群', () => {
    for (const id of ['eq-08', 'eq-42']) {
      expect(targetMusclesText(EQUIPMENT_BY_ID[id], 'preset:chest-supported-row')).toBe('背阔肌、斜方肌中部、菱形肌')
      const html = render(h(EquipmentCard, { item: EQUIPMENT_BY_ID[id], onClose: noop, onStartSet: noop }), seeded())
      expect(html).toContain('背阔肌、斜方肌中部、菱形肌')
      expect(html).not.toContain('背部 · 背阔肌')
      expect(html).not.toContain(EQUIPMENT_BY_ID[id].displayCode)
    }
    const shared = EQUIPMENT_BY_ID['eq-21']
    expect(targetMusclesText(shared, 'preset:hip-adduction')).toBe('髋内收肌群')
    expect(targetMusclesText(shared, 'preset:hip-abduction')).toBe('臀中肌、臀小肌')
    expect(targetMusclesText(EQUIPMENT_BY_ID['eq-11'])).toBe('三角肌、肱三头肌')
  })

  it('器械详情卡：多动作较多时有明确展开入口，默认选中最近练过的那个', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    document = withSet(document, makeSet({ profileId, day: '2026-12-12', movementId: 'preset:dumbbell-curl', movementName: '哑铃弯举', equipmentId: 'eq-31', mode: 'dumbbell', weight: 12, reps: 10 }))
    const html = render(h(EquipmentCard, { item: EQUIPMENT_BY_ID['eq-31'], pendingMoveId: '', onClose: noop, onStartSet: noop, onUseAsReplacement: noop }), document)
    // 较多动作先完整显示四个常用动作，保留全部动作入口；最近练过的动作必须显示。
    const chips = [...html.matchAll(/class="chip[^"]*"[^>]*>([^<]+)</g)].map((match) => match[1])
    expect(chips).toHaveLength(4)
    expect(html).toMatch(/class="chip is-active" aria-label="哑铃弯举" aria-pressed="true"[^>]*>哑铃弯举<\/button>/)
    expect(html).toContain('aria-expanded="false">全部动作')
    expect(html).not.toContain('>动作变式')
    expect(html.indexOf('class="chips chips--tiles"')).toBeLessThan(html.indexOf('class="hints"'))
    // 底部只有一个主按钮，所选动作由顶部胶囊表达，不重复写进按钮
    const foot = html.slice(html.indexOf('eq-card-foot'))
    expect(foot).toContain('class="btn btn-primary">开始记组</button>')
    expect(html.match(/开始记组/g)).toHaveLength(1)
    // 要点与上次记录都跟着选中的动作走，不再是器械第一个动作（坐姿哑铃推肩）的
    expect(html).toContain('保持上臂稳定，弯肘提起再控制下降。')
    expect(html).not.toContain('调稳靠背，脚踩地')
    expect(html).toContain('上次 · 12月12日</span><strong>12 kg/只 × 10 次</strong>')
    expect(html).toContain('肱二头肌')
    expect(html).not.toContain('手臂 · 肱二头肌')
    // 选中的动作不在当前器械的动作表里时（换了器械 / 换了人），回到排第一的那个
    expect(activeMove(['a', 'b'], 'b')).toBe('b')
    expect(activeMove(['a', 'b'], 'zzz')).toBe('a')
    expect(activeMove([], '')).toBe('')
  })
})

describe('设置抽屉与折线图', () => {
  it('本机档案设置只显示备份恢复、主题与版本，不引导旧共享', () => {
    const html = render(h(SettingsDrawer, { onClose: noop }), seeded())
    for (const text of ['设置', '当前训练人', '外观', '账号与备份', '仅本机', '关于 Easy Pro', `v${appVersion}`]) {
      expect(html).toContain(text)
    }
    // 状态摘要的着色类必须来自真实的 sync.status，不能是拼错的 is-undefined。
    expect(html).not.toContain('is-undefined')
    expect(html).not.toContain('数据与同步')
  })

  it('停用云同步时显示本机模式并可导出恢复', () => {
    const storage = memoryStorage()
    saveDocument(storage, seeded())
    storage.setItem('easy-pro-cloud-v1', JSON.stringify({ offline: true }))
    const html = renderToStaticMarkup(h(StoreProvider, { storage }, h(SettingsDrawer, { onClose: noop })))
    expect(html).toContain('仅本机')
    expect(html).not.toContain('数据与同步')
  })

  it('已有同步空间保留状态入口和文件备份入口', () => {
    const storage = memoryStorage()
    saveDocument(storage, seeded())
    const config = JSON.stringify({ endpoint: 'https://fixture.invalid', anonKey: 'fixture', roomKey: 'synthetic-room' })
    storage.setItem('easy-pro-cloud-v1', config)
    const html = renderToStaticMarkup(h(StoreProvider, { storage }, h(SettingsDrawer, { onClose: noop })))
    expect(html).toContain('数据与同步')
    expect(html).toContain('账号与备份')
    expect(html).not.toContain('仅本机')
    expect(storage.getItem('easy-pro-cloud-v1')).toBe(config)
  })

  it('未知旧同步配置保持待核对而非假装本机或自动清除', () => {
    const storage = memoryStorage()
    saveDocument(storage, seeded())
    const original = 'bad synthetic sync config'
    storage.setItem('easy-pro-cloud-v1', original)
    const html = renderToStaticMarkup(h(StoreProvider, { storage }, h(SettingsDrawer, { onClose: noop, buddyService: { enabled: true, legacyUnknown: true, blocked: true } })))
    expect(html).toContain('数据与同步')
    expect(html).toContain('待核对')
    expect(html).not.toContain('仅本机')
    expect(storage.getItem('easy-pro-cloud-v1')).toBe(original)
  })

  it('正式账号继续显示独立备份，不出现旧同步入口', () => {
    const html = render(h(SettingsDrawer, { onClose: noop, formalAccount: true, onAccountBackup: noop }), seeded())
    expect(html).toContain('导出备份')
    expect(html).not.toContain('数据与同步')
  })

  it('折线图画线并标出未标器械的点', () => {
    const html = renderToStaticMarkup(h(LineChart, { points: [{ label: '12月8日', value: 40 }, { label: '12月10日', value: 42.5, unmarked: true }] }))
    expect(html).toContain('class="chart-line"')
    expect(html).toContain('chart-dot is-unmarked')
    expect(renderToStaticMarkup(h(LineChart, { points: [] }))).toContain('暂无数据')
  })

  it('折线图：多点时标出最新值，上方已经写着大数字时可以关掉', () => {
    const points = [{ label: '12月8日', value: 40 }, { label: '12月10日', value: 42.5 }]
    expect(renderToStaticMarkup(h(LineChart, { points, unit: ' kg' }))).toContain('42.5 kg')
    expect(renderToStaticMarkup(h(LineChart, { points, unit: ' kg', markLast: false }))).not.toContain('42.5 kg')
  })

  it('折线图：终点标签避开折线，文字带不压线', () => {
    const place = (values) => {
      const xs = values.map((_, index) => 36 + (index / (values.length - 1)) * 272)
      const ys = values.map((value) => 156 - ((value - 10) / 10) * 130)
      return { xs, ys, baseline: labelBaseline(xs, ys, `${values[values.length - 1]} kg`) }
    }
    // 只看标签横向范围内（终点左侧 40px）的数据点：文字带 [基线 −13, 基线 +5] 里不能有折线经过
    const clear = ({ xs, ys, baseline }) => {
      const near = xs.map((x, index) => [x, ys[index]]).filter(([x]) => x >= xs[xs.length - 1] - 40)
      return near.every(([, y]) => y <= baseline - 13 || y >= baseline + 5) && baseline - 13 >= 2 && baseline + 5 <= 156
    }
    // 一路升到右上角：标签放在点的上方（顶部留白里），不放下方被上升的线穿过
    expect(clear(place([10, 11, 12, 13, 14, 15]))).toBe(true)
    // 一路降到右下角：标签既不能压线，也不能掉到横轴日期上
    expect(clear(place([15, 14, 13, 12, 11, 10]))).toBe(true)
    // 终点前一段剧烈震荡：上下都放不下时退到顶部留白
    expect(clear(place([10, 20, 10, 20, 10, 20, 10, 20, 10, 20, 10, 20]))).toBe(true)
  })

  it('折线图：标签被挤到折线上沿、离终点很远时，用引线连回终点', () => {
    const points = (values) => values.map((value, index) => ({ label: `第${index}天`, value }))
    // 终点附近密集震荡，点的上方和下方都被折线穿过：标签只能放到折线上沿
    const zigzag = Array.from({ length: 40 }, (_, index) => (index === 39 ? 15 : index % 2 ? 20 : 10))
    const detached = renderToStaticMarkup(h(LineChart, { points: points(zigzag), unit: ' kg' }))
    expect(detached).toContain('chart-leader')
    expect(detached).toContain('15 kg')
    // 标签就在终点旁边时不需要引线
    expect(renderToStaticMarkup(h(LineChart, { points: points([10, 15]), unit: ' kg' }))).not.toContain('chart-leader')
  })

  it('折线图：点太密时只留折线、空心点与最后一个点', () => {
    const points = Array.from({ length: 60 }, (_, index) => ({ label: `第${index}天`, value: 40 + (index % 5), unmarked: index === 10 }))
    const html = renderToStaticMarkup(h(LineChart, { points }))
    expect(html).toContain('class="chart-line"')
    expect(html.match(/class="chart-dot"/g)).toHaveLength(1)
    expect(html.match(/chart-dot is-unmarked/g)).toHaveLength(1)
  })

  it('选择器：选项、搜索框、部位筛选与选中对勾', () => {
    const options = Array.from({ length: 10 }, (_, index) => ({ value: `m${index}`, label: `动作 ${index}`, category: index % 2 ? '腿部' : '胸部' }))
    const html = renderToStaticMarkup(h(PickerSheet, { title: '选择动作', options, value: 'm3', filters: ['胸部', '腿部'], searchPlaceholder: '搜索动作', onPick: noop, onClose: noop }))
    expect(html).toContain('选择动作')
    expect(html).toContain('搜索动作')
    expect(html).toContain('动作 3')
    expect(html).toContain('腿部')
    expect(html).toContain('is-picked')
    expect(html).not.toContain('<select')
  })
})

describe('统一弹层容器', () => {
  it('底部弹层统一走 Sheet：遮罩 + 顶部小横条 + 进场类名，内容原样在里面', () => {
    const html = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, onClose: noop, onReplace: noop }), seeded())
    expect(html).toContain('class="sheet-backdrop"')
    expect(html).toContain('class="sheet is-entering record-set-sheet"')
    expect(html).toContain('sheet-grabber')
    expect(html).toContain('aria-label="记组"')
    expect(html).toContain('平板杠铃卧推')
    expect(html).toContain('第 1 组')
  })

  it('设置抽屉统一走 Drawer；open 为 false 时弹层与抽屉都不渲染', () => {
    const drawer = render(h(SettingsDrawer, { onClose: noop }), seeded())
    expect(drawer).toContain('class="drawer-backdrop"')
    expect(drawer).toContain('class="drawer is-entering"')
    expect(drawer).toContain('aria-label="设置"')
    expect(render(h(SettingsDrawer, { open: false, onClose: noop }), seeded())).not.toContain('drawer-backdrop')
    expect(render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, open: false, onClose: noop, onReplace: noop }), seeded())).not.toContain('sheet-backdrop')
  })

  it('三个数据弹层都关着时：不扫训练历史、不渲染任何弹层；打开历史才扫', () => {
    const props = { chart: null, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }
    historyDaysSpy.mockClear()
    const closed = render(h(DataSheets, { layers, ...props }), seeded())
    expect(historyDaysSpy).not.toHaveBeenCalled()
    expect(closed).not.toContain('sheet-backdrop')
    expect(closed).not.toContain('训练历史')

    render(h(DataSheets, { layers: openAll, ...props }), seeded())
    expect(historyDaysSpy).toHaveBeenCalled()
  })
})

const SRC_DIR = fileURLToPath(new URL('../src', import.meta.url))
const sourceFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : [join(dir, entry.name)]))

/** 带打卡标记的档案：12-08 卧推、12-10 卧推 + 羽毛球、12-09 只有羽毛球（灰环）。 */
const marked = () => {
  let document = seeded()
  const profileId = document.profiles[0].id
  return withSport(document, makeSport({ profileId, day: '2026-12-09', sportName: '羽毛球', duration: 60 }))
}

describe('日期弹层与月历', () => {
  it('源码里 0 处原生日期框：今日 / 记组 / 其他运动 / 身体数据都换成日期弹层触发器', () => {
    const files = sourceFiles(SRC_DIR)
    expect(files.length).toBeGreaterThan(10)
    expect(files.filter((file) => readFileSync(file, 'utf8').includes('type="date"'))).toEqual([])

    const today = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), seeded())
    expect(today).not.toContain('type="date"')
    for (const html of [
      render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, onClose: noop, onReplace: noop }), seeded()),
      render(h(SportSheet, { ctx: { day: DAY }, onClose: noop }), seeded()),
      render(h(BodySheet, { ctx: { day: DAY }, onClose: noop }), seeded()),
    ]) {
      expect(html).not.toContain('type="date"')
      // 触发器是带日历图标的 .picker-btn，不再是一整行输入框
      expect(html).toContain('class="picker-btn"')
      expect(html).toContain('aria-label="日期"')
    }
  })

  it('DateSheet：点日期即选定并关闭，没有「清除」，只有「回到今天」', () => {
    const html = render(h(DateSheet, { value: DAY, onPick: noop, onClose: noop }), marked())
    expect(html).toContain('选择日期')
    expect(html).toContain('回到今天')
    expect(html).not.toContain('清除')
    expect(html).not.toContain('<select')
    expect(html).not.toContain('type="date"')
    // 12 月 31 天全部可点（前面补 1 个空格），每个按钮都带完整日期：选不出一空日期
    expect(html.match(/<button type="button" class="cal-cell/g)).toHaveLength(31)
    expect(html).toContain('aria-label="12月10日，力量训练 2 组"')
  })

  it('DateSheet：翻月用 < 上月 / 下月 > 按钮；选中铺浅黄圆角底，所有训练日统一黄点，今天深黄加粗', () => {
    const html = render(h(DateSheet, { value: '2026-12-13', onPick: noop, onClose: noop }), marked())
    expect(html).toContain('aria-label="上个月"')
    expect(html).toContain('aria-label="下个月"')
    expect(html).toContain('2026年12月')
    expect(html).toContain('class="cal-cell is-selected"')
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('is-today')
    // 打卡标记：力量与其他运动都渲染同一颗黄点，只是 a11y 文案不同；选中态也不改点色。
    expect(html).toContain('class="cal-cell is-sets"')
    expect(html).toContain('class="cal-cell is-sports"')
    expect(html.match(/<i class="cal-dot"><\/i>/g)).toHaveLength(3)
    // 底部图例只说明「圆点 = 有训练记录」，没有重复的今天图例。
    expect(html).toContain('class="cal-legend"><i class="cal-legend-dot"></i>有训练记录</p>')
    expect(html).not.toContain('今天图例')
    expect(shiftMonth('2026-12', -1)).toBe('2026-11')
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
  })

  it('训练历史复用同一套月历：只有打过卡的日子可点，点某天展开那天并保留懒渲染', () => {
    const props = { layers: openAll, chart: null, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }
    const html = render(h(DataSheets, props), marked())
    const history = html.slice(html.indexOf('训练历史')).split('aria-label="全部进步"')[0]
    expect(history).toContain('打卡月历')
    expect(history).toContain('class="cal-cell is-sets"')
    expect(history).toContain('class="cal-cell is-sports"')
    // 历史里没有「选中」态，也没有可点的空白日子
    expect(history).not.toContain('is-selected')
    // 默认只展开最近两天：12-10（2 组 + 1 项）与 12-09（1 项）渲染出记录，12-08 只有标题
    expect(history).toContain('data-day="2026-12-08"')
    expect(history.match(/class="record"/g)).toHaveLength(4)
  })
})

describe('弹层下拉关闭手势', () => {
  const node = (matches) => ({ closest: (selector) => (selector.split(',').some((part) => matches.includes(part.trim())) ? {} : null) })

  it('小横条与整条标题栏都能起手下拉；标题栏里的按钮、弹层正文都不拦截', () => {
    expect(canGrabFrom(node(['.sheet-grabber']))).toBe(true)
    expect(canGrabFrom(node(['.sheet-head']))).toBe(true)
    // 关闭叉号 / 返回键照常点
    expect(canGrabFrom(node(['.sheet-head', 'button']))).toBe(false)
    expect(canGrabFrom(node(['.sheet-head', 'a']))).toBe(false)
    // 正文照常上下滚
    expect(canGrabFrom(node(['.sheet-body']))).toBe(false)
    expect(canGrabFrom(null)).toBe(false)
  })

  it('松手时收不收：拖过 72px，或者没拖够但甩得快', () => {
    expect(shouldDismiss(72, 5000)).toBe(true)
    expect(shouldDismiss(120, 10)).toBe(true)
    // 30px / 40ms = 0.75 px/ms，够快
    expect(shouldDismiss(30, 40)).toBe(true)
    // 30px / 200ms = 0.15 px/ms，不够快也不够远：回弹
    expect(shouldDismiss(30, 200)).toBe(false)
    // 不到起甩距离
    expect(shouldDismiss(23, 10)).toBe(false)
    expect(shouldDismiss(0, 0)).toBe(false)
  })
})

describe('顺手度与自由加练', () => {
  it('今日自由加练：计划外已练动作固定在今日列表可直接续加，计划内动作不重复出现', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    const add = (movementId, movementName, equipmentId, weight, reps) =>
      withSet(document, makeSet({ profileId, day: DAY, movementId, movementName, equipmentId, mode: 'total', weight, reps }))
    // 计划里的倒蹬今天记过一组：仍然归计划动作行
    document = add('preset:leg-press', '倒蹬', 'eq-26', 60, 12)
    // 计划外的哑铃弯举记了两组：固定在自由加练里
    document = add('preset:dumbbell-curl', '哑铃弯举', 'eq-31', 12, 10)
    document = add('preset:dumbbell-curl', '哑铃弯举', 'eq-31', 12.5, 10)
    const html = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), document)
    const freeStart = html.indexOf('class="today-extra" aria-label="自由加练"')
    expect(freeStart).toBeGreaterThan(-1)
    const free = html.slice(freeStart, html.indexOf('</section>', freeStart))
    expect(free).toContain('哑铃弯举')
    // 自由加练不写裸数字：明确的「2组」在前、两颗黄色短条在后，且标题右侧汇总真实总组数。
    expect(free).toContain('<span class="set-progress-text">2 组</span><span class="set-progress-bars" aria-hidden="true"><i class="is-done"></i><i class="is-done"></i></span>')
    expect(html).toContain('共 2 组')
    expect(free).toContain('12.5 kg × 10 次')
    expect(free).toContain('aria-label="哑铃弯举，记一组"')
    expect(free).toContain('aria-label="定位 哑铃弯举"')
    expect(free).not.toContain('aria-label="哑铃弯举 更多操作"')
    expect(free).toContain('aria-expanded="false"')
    // 计划内动作不重复出现在自由加练里；触发器还在，续加之外还能再选别的动作
    expect(free).not.toContain('倒蹬')
    expect(html).toContain('选择自由加练动作')
  })

  it('新增自定义动作：只写 id 与 name，写进档案并给云同步记一笔', () => {
    const document = newDeviceDocument()
    const commit = vi.fn(() => true)
    const touch = vi.fn()
    const created = createCustomMovement({ document, name: '  农夫行走  ', commit, touch })
    expect(Object.keys(created)).toEqual(['id', 'name'])
    expect(created.id.startsWith('custom:')).toBe(true)
    expect(created.name).toBe('农夫行走')
    expect(commit).toHaveBeenCalledTimes(1)
    expect(commit.mock.calls[0][0].movements).toEqual([created])
    expect(touch).toHaveBeenCalledWith('movement', created.id)
    // 写入失败（存储已满等）就不往下走，也不给云同步记笔；空名字不建
    expect(createCustomMovement({ document, name: '农夫行走', commit: () => false, touch })).toBeNull()
    expect(touch).toHaveBeenCalledTimes(1)
    expect(createCustomMovement({ document, name: '   ', commit, touch })).toBeNull()
  })

  it('动作选择器：打了没有同名项的名字才给「新增并选择」，重名不给；能新建的选择器有入口', () => {
    const options = [{ value: 'a', label: '卧推' }]
    expect(createCandidate('  农夫行走 ', options)).toBe('农夫行走')
    expect(createCandidate('卧推', options)).toBe('')
    expect(createCandidate('卧推 ', options)).toBe('')
    expect(createCandidate('   ', options)).toBe('')

    const html = render(h(PickerSheet, { title: '添加动作', options, onPick: noop, onClose: noop, onCreate: noop }))
    expect(html).not.toContain('新增动作')
    expect(html).not.toContain('class="sheet-foot"')
    // 没传 onCreate 的选择器（切换方案、更多菜单等）不受影响
    expect(render(h(PickerSheet, { title: '切换方案', options, onPick: noop, onClose: noop }))).not.toContain('新增动作')
  })

  it('记组预填：有历史仍严格对齐上次第 N 组；无历史但今天记过就沿用今天上一组；全新动作留空等待真实输入', () => {
    expect(prefillFor({ aligned: { weight: 42.5, reps: 12 }, today: [] }, false)).toEqual({ weight: 42.5, reps: 12 })
    expect(prefillFor({ aligned: null, today: [{ weight: 40, reps: 10 }, { weight: 42.5, reps: 11 }] }, false)).toEqual({ weight: 42.5, reps: 11 })
    expect(prefillFor({ aligned: null, today: [] }, false)).toEqual({ weight: '', reps: '' })
    // 计时动作的时长不猜
    expect(prefillFor({ aligned: null, today: [] }, true)).toEqual({ weight: '', reps: '' })

    // 全新动作的第 1 组：重量和次数均留空
    const fresh = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, onClose: noop, onReplace: noop }), newDeviceDocument())
    expect(fresh).not.toContain('class="ref-bar"')
    expect(fresh).not.toContain('value="12"')
    expect(fresh).toMatch(/class="btn btn-lg btn-primary set-save" disabled=""/)

    // 今天已经记过两组、没有历史：第 3 组沿用今天上一组
    let document = newDeviceDocument()
    const profileId = document.profiles[0].id
    const row = (weight, reps) => makeSet({ profileId, day: DAY, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight, reps })
    document = withSet(document, row(40, 10))
    document = withSet(document, row(42.5, 11))
    const html = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, onClose: noop, onReplace: noop }), document)
    expect(html).toContain('平板杠铃卧推')
    expect(html).toContain('第 3 组')
    expect(html).not.toContain('class="ref-bar"')
    expect(html).toContain('value="42.5"')
    expect(html).toContain('value="11"')
  })

  it('保存成功才给绿色轻提示：新记一组带正向差值，修改只说已更新', () => {
    expect(savedToast({ editing: false, ordinal: 2 })).toBe('已记第 2 组')
    expect(savedToast({ editing: true, ordinal: 2, diff: { weight: 2.5, reps: 1 } })).toBe('已更新第 2 组')
    expect(savedToast({ editing: false, ordinal: 2, diff: { weight: 2.5, reps: 1 }, weightUnit: ' kg', repsUnit: ' 次' })).toBe('已记第 2 组 · +2.5 kg · +1 次')
    // 退步不带
    expect(savedToast({ editing: false, ordinal: 2, diff: { weight: -2.5, reps: 0 } })).toBe('已记第 2 组')
    // 助力模式相反：助力减少才是进步
    expect(savedToast({ editing: false, ordinal: 2, diff: { weight: -5, reps: 0 }, mode: 'assisted' })).toBe('已记第 2 组 · −5 kg')
    expect(savedToast({ editing: false, ordinal: 2, diff: { weight: 5, reps: 0 }, mode: 'assisted' })).toBe('已记第 2 组')
  })
})

describe('临场变动与个人习惯', () => {
  it('今日跳过：跳过的动作不计入进度、可一键恢复；全部跳过不算完成', () => {
    const document = seeded()
    const profileId = document.profiles[0].id
    const props = { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }
    const device = (skipped) => ({ theme: 'light', defaultProfileId: profileId, lastProfileId: profileId, mapMode: 'portrait', subs: {}, skipped })
    const skip = (...ids) => ({ [profileId]: { [DAY]: Object.fromEntries(ids.map((id) => [id, true])) } })

    // 周一计划：倒蹬 / 坐姿腿弯举 / 器械臀桥 / 卷腹，各 3 组
    expect(render(h(TrainingPage, props), document, device({}))).toContain('<strong>0</strong><span class="day-count-unit"> / 12 组</span>')

    const one = render(h(TrainingPage, props), document, device(skip('preset:leg-press')))
    // 跳过的动作不再出现在主列表，只在卡片底部的折叠行里，可一键恢复
    expect(one).not.toContain('aria-label="倒蹬，记一组"')
    expect(one).not.toContain('已跳过：倒蹬')
    expect(one).not.toContain('aria-label="恢复 倒蹬"')
    // 进度不再把它算进去
    expect(one).toContain('<strong>0</strong><span class="day-count-unit"> / 9 组</span>')

    // 全部跳过：没有进度条，也不误判为已完成
    const all = render(h(TrainingPage, props), document, device(skip('preset:leg-press', 'preset:seated-leg-curl', 'equipment:eq-16', 'preset:crunch')))
    expect(all).not.toContain('day-progress')
    expect(all).not.toContain('计划已完成')

    // 剩下的都练完了：跳过的那几项不拖累进度，完成对勾照常出现
    // （每次 seeded() 都是新档案，id 随机：这一份要用它自己的 profileId）
    let done = seeded()
    const doneProfileId = done.profiles[0].id
    for (let i = 0; i < 3; i += 1) done = withSet(done, makeSet({ profileId: doneProfileId, day: DAY, movementId: 'preset:crunch', movementName: '卷腹', equipmentId: '', mode: 'total', weight: 20, reps: 12 }))
    const doneDevice = { theme: 'light', defaultProfileId: doneProfileId, lastProfileId: doneProfileId, mapMode: 'portrait', subs: {}, skipped: { [doneProfileId]: { [DAY]: { 'preset:leg-press': true, 'preset:seated-leg-curl': true, 'equipment:eq-16': true } } } }
    const finished = render(h(TrainingPage, props), done, doneDevice)
    expect(finished).toContain('计划已完成')
    expect(finished).toContain('class="icon day-complete-check"')
  })

  it('补录日期跟随：地图开始记组沿用训练页正在看的那一天', () => {
    expect(startSetFromMap('2026-12-10', 'eq-29', 'preset:bench-press')).toEqual({ movementId: 'preset:bench-press', equipmentId: 'eq-29', day: '2026-12-10' })
    // 没有指定日期才回到系统今天
    expect(startSetFromMap('', 'eq-29', 'preset:bench-press').day).toBe(localDate())
  })

  it('地图开记反哺：记完一组后，当日计划行同步显示实际用的那台器械', () => {
    const base = newDeviceDocument()
    const profileId = base.profiles[0].id
    const withHistory = withSet(base, makeSet({ profileId, day: '2026-12-08', movementId: 'preset:leg-press', movementName: '倒蹬', equipmentId: 'eq-26', mode: 'total', weight: 60, reps: 12 }))
    // 倒蹬是周一的计划动作，原本显示 eq-26；今天在 eq-15 上记了一组
    expect(planEquipmentSubs({ document: withHistory, device: { subs: {} }, profileId, set: { day: DAY, movementId: 'preset:leg-press', equipmentId: 'eq-15' } })).toEqual({ [profileId]: { [DAY]: { 'preset:leg-press': 'eq-15' } } })
    // 用的就是原本显示的那台：不重复写
    expect(planEquipmentSubs({ document: withHistory, device: { subs: {} }, profileId, set: { day: DAY, movementId: 'preset:leg-press', equipmentId: 'eq-26' } })).toBeNull()
    // 自由加练的动作不在计划里、没标器械：都不写
    expect(planEquipmentSubs({ document: withHistory, device: { subs: {} }, profileId, set: { day: DAY, movementId: 'preset:dumbbell-curl', equipmentId: 'eq-31' } })).toBeNull()
    expect(planEquipmentSubs({ document: withHistory, device: { subs: {} }, profileId, set: { day: DAY, movementId: 'preset:leg-press', equipmentId: '' } })).toBeNull()
  })

  it('换器械弹窗：候选为空也有「去地图自选其他器械」兜底入口', () => {
    const html = render(h(ReplaceSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', mode: 'total' }, onClose: noop, onPick: noop, onPickFromMap: noop }), seeded())
    expect(html).toContain('去地图自选其他器械')
  })
})

describe('跨夜、防记串与调休', () => {
  it('记组标题旁标出当前训练人：多档案才显示，单档案保持极简', () => {
    const ctx = { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }
    expect(render(h(SetSheet, { ctx, onClose: noop, onReplace: noop }), seeded())).not.toContain('who-tag')
    const base = seeded()
    const two = { ...base, profiles: [...base.profiles, { id: 'p2', name: '玉' }] }
    const html = render(h(SetSheet, { ctx, onClose: noop, onReplace: noop }), two)
    expect(html).toContain('who-tag')
    expect(html).toContain('>我</span>')
  })

  it('记组弹层：两行标题、合并可展开的上次参考、组合式步进器与当前器械区', () => {
    const ctx = { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: '2026-12-13' }
    const html = render(h(SetSheet, { ctx, onClose: noop, onReplace: noop }), seeded())
    // 第一行动作名 + 关闭，第二行组序 / 训练人 / 非今日日期都是同一级次级文字，不再有黄色胶囊。
    expect(html).toContain('class="set-title-sub"><span>第 1 组</span>')
    expect(html).toContain('<span>12月13日</span>')
    expect(html).not.toContain('date-badge')
    // 上次摘要与详情合成一条默认收起的可点整行，原有整轮内容仍在里面。
    expect(html).toContain('class="ref-bar"><summary>')
    expect(html).toContain('上次第 1 组')
    expect(html).toContain('class="ref-bar-right"><strong>')
    expect(html).toContain('上次全轮：42.5×12 · 45×10')
    expect(html).not.toContain('上次详情与参考')
    // 左侧字段只留名称，单位在数字右侧同一行。
    expect(html).toContain('<span class="metric-label">重量</span>')
    expect(html).toContain('<span class="metric-label">次数</span>')
    expect(html).not.toContain('重量（kg）')
    expect(html).toContain('class="metric-stepper"')
    expect(html).not.toContain('class="set-equipment-label">当前器械</span>')
    expect(html).toContain('class="set-equipment-name"')
    expect(html).toContain('更换 <svg')
    expect(html).toContain('<summary><span>更多</span><svg')
    expect(html).toContain('保存第1组')
  })

  it('记组参考：上次整轮超过一组时补一行各组阶梯', () => {
    // seeded：12-10 卧推两组 42.5×12 与 45×10
    const html = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, onClose: noop, onReplace: noop }), seeded())
    expect(html).toContain('上次全轮：42.5×12 · 45×10')
    // 上次只有一组：不加这一行
    const base = newDeviceDocument()
    const one = withSet(base, makeSet({ profileId: base.profiles[0].id, day: '2026-12-10', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight: 42.5, reps: 12 }))
    expect(render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, onClose: noop, onReplace: noop }), one)).not.toContain('上次全轮')
  })

  it('调休换天：入口常在，覆盖生效时显示极浅提示并按覆盖的周几取计划', () => {
    vi.setSystemTime(new Date(2026, 11, 16, 12))
    const document = seeded()
    const profileId = document.profiles[0].id
    const props = { day: '2026-12-16', onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }
    const device = (dayOverrides) => ({ theme: 'light', defaultProfileId: profileId, lastProfileId: profileId, mapMode: 'portrait', subs: {}, skipped: {}, dayOverrides })
    // 12-16 是周三：默认自由日，没有提示行
    const base = render(h(TrainingPage, props), document, device({}))
    expect(base).toContain('aria-label="调休换天"')
    expect(base).toContain('12月16日 · 周三')
    expect(base).not.toContain('override-hint')
    // 套用周二的计划：提示行出现，计划卡换成周二的内容，日期行仍写日历上的周三
    const shifted = render(h(TrainingPage, props), document, device({ [profileId]: { '2026-12-16': 2 } }))
    expect(shifted).toContain('按周二计划练')
    expect(shifted).toContain('胸背训练')
    expect(shifted).toContain('12月16日 · 周三')
  })
})

describe('终局升级：4 处交互修复', () => {
  it('去地图自选：换器械与记组两层一起关掉，并带走还原记组所需的全部上下文', () => {
    const closed = []
    // 从「修改已有组」的记组弹层里点换器械 → 去地图自选：弹层会整个重建，上下文全靠这里带走
    const pending = { movementId: 'preset:bench-press', title: '平板杠铃卧推', day: '2026-12-10', editId: 'set-1', onPick: noop }
    const pick = beginMapPick({ close: (id) => closed.push(id), pending, day: '2026-12-16' })
    // 记组弹层可能还开在换器械弹层下面：两层都关，地图和顶部提示条才不会被盖住
    expect(closed).toEqual(['replace', 'set'])
    // 日期以记组里改过的为准，不退回正在看的那一天
    expect(pick).toEqual({ movementId: 'preset:bench-press', title: '平板杠铃卧推', day: '2026-12-10', editId: 'set-1' })
    // 选定器械回来仍是「修改已有组」，并用新选的那台
    expect(pickedSetContext(pick, 'eq-28')).toEqual({ movementId: 'preset:bench-press', equipmentId: 'eq-28', day: '2026-12-10', editId: 'set-1' })

    // 从今日页换器械进来的没有 editId：回来是新记一组，日期用正在看的那一天
    const fresh = beginMapPick({ close: noop, pending: { movementId: 'preset:leg-press' }, day: '2026-12-16' })
    expect(fresh).toEqual({ movementId: 'preset:leg-press', title: '', day: '2026-12-16', editId: '' })
    expect(pickedSetContext(fresh, 'eq-15')).toEqual({ movementId: 'preset:leg-press', equipmentId: 'eq-15', day: '2026-12-16' })
  })

  it('记组：从地图自选器械回来，按带回来的日期与器械重建「修改已有组」的草稿', () => {
    const document = seeded()
    const editId = document.sets[2].id
    // 12-10 的那组 45×10；用户在记组里把日期改成了 12-14，又去地图换成了 eq-28
    const html = render(h(SetSheet, { ctx: { editId, day: DAY, equipmentId: 'eq-28' }, onClose: noop, onReplace: noop }), document)
    // 仍是修改态：重量次数来自那条记录，删除按钮还在
    expect(html).toContain('value="45"')
    expect(html).toContain('value="10"')
    expect(html).toContain('删除')
    // 日期与器械按带回来的上下文还原，不退回记录本身的 12-10 / eq-29
    expect(html).toContain(listDate(DAY))
    expect(html).toContain(equipmentLabel(EQUIPMENT_BY_ID['eq-28']))
    expect(html).not.toContain(EQUIPMENT_BY_ID['eq-28'].displayCode)
    // 不带 day 的老用法照旧：仍是记录自己的那天
    expect(render(h(SetSheet, { ctx: { editId }, onClose: noop, onReplace: noop }), document)).toContain(listDate('2026-12-10'))
  })

  it('AI 模板导入弹层统一由 App 挂载并走弹层栈；页面里不再有局部开关与 190ms 定时器', () => {
    const app = readFileSync(join(SRC_DIR, 'App.jsx'), 'utf8')
    expect(app).toContain("open('planImport')")
    expect(app).toContain("close('planImport')")
    expect(app).toContain("isMounted('planImport')")
    for (const page of ['pages/TodayView.jsx', 'pages/WeekPlanView.jsx']) {
      const source = readFileSync(join(SRC_DIR, page), 'utf8')
      expect(source).not.toContain('PlanImportSheet')
      expect(source).not.toMatch(/setTimeout\([^)]*190/)
    }
    // 周计划页点「AI 模板」带上当前选中的星期几，不再写死周一
    const week = readFileSync(join(SRC_DIR, 'pages/WeekPlanView.jsx'), 'utf8')
    expect(week).toContain("openExchange({mode:'auto',weekday})")
    expect(week).not.toMatch(/weekday:\s*1\b/)
    // 单日粘贴替换成功后清掉当天的调休覆盖；整周导入用 switchScheme 同步拨旧方案的 updatedAt
    const today = readFileSync(join(SRC_DIR, 'pages/TodayView.jsx'), 'utf8')
    expect(today).toContain('clearDayOverride(device, profile.id, day)')
    const importer = readFileSync(join(SRC_DIR, 'components/PlanImportSheet.jsx'), 'utf8')
    expect(importer).toContain('applyUnifiedImport({ document, profileId: profile.id, parsed')
    expect(readFileSync(join(SRC_DIR, 'core/planExchange.js'), 'utf8')).toContain('switchScheme(result.document,result.scheme.id)')
    expect(importer).not.toMatch(/\bactivateScheme\(/)
  })

  it('弹层遮罩只过渡背景色：父容器不做 opacity 动画，白色卡片始终 100% 不透明', () => {
    const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8')
    const backdrop = css.match(/^\.sheet-backdrop, \.drawer-backdrop \{.*$/m)?.[0] || ''
    expect(backdrop).toContain('background-color: var(--backdrop)')
    expect(backdrop).not.toContain('opacity')
    expect(backdrop).not.toContain('fade-in')
    expect(css).not.toMatch(/@keyframes fade-(in|out)/)
    expect(css).toMatch(/@keyframes backdrop-in \{ from \{ background-color: rgba\(31, 27, 24, 0\); \}/)
    expect(css).toMatch(/@keyframes backdrop-out \{ from \{ background-color: var\(--backdrop\); \}/)
    // 窄屏全宽抽屉仍然不压暗
    expect(css).toContain('.drawer-backdrop { --backdrop: transparent; }')
  })
})

describe('强迫症级 UI 精修', () => {
  const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8')
  const rule = (selector) => {
    const match = css.match(new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^}]*\\}`, 'm'))
    return match ? match[0] : ''
  }

  it('设计系统：胶囊 / 标签 / 按钮统一 flex 居中 + line-height: 1，500 字重仅用于训练动作名', () => {
    for (const selector of ['.chip', '.pill', '.tag', '.switch-pill', '.segmented button', '.btn', '.text-btn', '.day-date']) {
      const text = rule(selector)
      expect(text, selector).toContain('display: inline-flex')
      expect(text, selector).toContain('align-items: center')
      expect(text, selector).toContain('justify-content: center')
      expect(text, selector).toContain('line-height: 1')
    }
    // 仅限用户确认的训练动作名称；周计划展示和编辑同步减轻字重。
    expect(css.match(/font-weight:\s*500/g) || []).toHaveLength(3)
    expect(rule('.plan-name')).toContain('font-weight: 500')
    expect(rule('.plan-edit-name')).toContain('font-weight: 500')
    expect(rule('.move-name')).toContain('font-size: 16px; font-weight: 500;')
    // 允许折行的按钮保留多行行高
    expect(rule('.fill-btn')).toContain('line-height: 1.35')
  })

  it('月历：数字永远在同一层居中，打点走绝对定位不挤数字', () => {
    const marks = { '2026-12-10': { sets: [1, 2], sports: [] }, '2026-12-11': { sets: [], sports: [1] } }
    const html = render(h(MonthCalendar, { month: '2026-12', onMonth: noop, value: '2026-12-10', onPick: noop, marks, today: '2026-12-16' }))
    // 31 天全部是「数字层 + 可选圆点」，有 / 没有点结构完全一致
    expect(html.match(/<span class="cal-num">\d+<\/span>/g)).toHaveLength(31)
    expect(html).toContain('<span class="cal-num">10</span><i class="cal-dot"></i>')
    expect(html).toContain('<span class="cal-num">11</span><i class="cal-dot"></i>')
    expect(html).toContain('<span class="cal-num">12</span></button>')
    expect(html).toContain('class="cal-cell is-sets is-selected"')
    // 样式：格子永远 44px、圆点绝对定位、圆圈用伪元素画在正中
    const cal = css.slice(css.indexOf('.cal-cell {'), css.indexOf('.chart {'))
    expect(cal).toContain('height: var(--tap)')
    expect(cal).not.toContain('flex-direction: column')
    expect(cal).toContain('.cal-dot { position: absolute; left: 50%; bottom: 6px;')
    // 选中态改成 36×36 浅黄圆角矩形，圆点走独立一层，不再有实心圆 / 描边圆。
    expect(cal).toContain('.cal-cell::before { content: \'\'; position: absolute; left: 50%; top: 50%; width: 36px; height: 36px; border-radius: 10px;')
    expect(cal).toContain('.cal-cell.is-selected::before { background: var(--cal-selected-bg); }')
    expect(cal).toContain('.cal-cell.is-today { color: var(--accent-text); font-weight: 600; }')
    expect(cal).toContain('.cal-cell.is-today.is-selected { color: var(--accent-text); }')
    // 所有训练日共用同一颗黄点：没有按 sets / sports 或选中态改圆点颜色的规则。
    expect(cal).not.toContain('.cal-cell.is-sports .cal-dot')
    expect(cal).not.toContain('.cal-cell.is-selected .cal-dot')
    // 选中态不再改格子尺寸（以前改尺寸会把选中背景顶到网格顶边）
    expect(cal).not.toMatch(/\.cal-cell\.is-selected \{[^}]*height:/)
  })

  it('训练反馈：练了就是黄色，完成计划不切成绿色，步进器保持组合式尺寸', () => {
    expect(rule('.set-progress.is-done > i.is-done')).toBe('')
    expect(rule('.set-progress.is-done .set-progress-text')).toBe('')
    expect(rule('.set-progress.is-done .continuous-track i')).toBe('')
    expect(rule('.day-progress i.is-full')).toContain('background: var(--accent)')
    expect(rule('.day-count.is-full strong')).toContain('color: var(--ink)')
    expect(rule('.metric-stepper')).toContain('border-radius: 12px')
    expect(rule('.metric-stepper')).toContain('background: var(--surface-3)')
    expect(rule('.step-btn')).toContain('width: 44px')
    expect(rule('.step-btn')).toContain('height: 44px')
    expect(rule('.metric-stepper .step-btn')).toContain('width: 48px')
    expect(rule('.metric-stepper .step-btn')).toContain('height: 48px')
    expect(rule('.metric-stepper .step-btn')).toContain('background: transparent')
    expect(rule('.metric-input')).toContain('font-size: var(--fs-title)')
    expect(rule('.metric-input')).toContain('text-align: center')
    expect(rule('.metric-input')).toContain('min-width: 0')
    expect(rule('.metric-value')).toContain('justify-content: center')
    expect(rule('.set-equipment-change')).toContain('color: var(--ink-2)')
    expect(rule('.set-body .more-options > summary')).toContain('justify-content: space-between')
    expect(rule('.metric-input')).toContain('font-weight: 600')
    expect(rule('.set-save')).toContain('min-height: 50px')
  })

  it('周计划：卡片头不再重复放「AI 模板」，入口只在 ··· 方案管理里', () => {
    const html = render(h(WeekPlanView, { openPicker: noop, openPlanImport: noop }), trainingToday(seeded()))
    expect(html).not.toContain('AI 模板')
    expect(html).toContain('aria-label="方案管理"')
    const source = readFileSync(join(SRC_DIR, 'pages/WeekPlanView.jsx'), 'utf8')
    expect(source).toContain("else if(action==='import')openExchange({mode:'auto',weekday})")
    // 导入弹层里的「识别预览」改成与上方一致的全宽按钮
    const importer = readFileSync(join(SRC_DIR, 'components/PlanImportSheet.jsx'), 'utf8')
    expect(importer).toContain('onClick={paste}>粘贴计划')
    expect(importer).toContain('onClick={()=>preview(text)}>预览</button>')
    expect(importer).not.toContain('识别预览')
  })

  it('设置：外观直接内嵌分段控制器，二级页已删除', () => {
    const html = render(h(SettingsDrawer, { onClose: noop }), seeded())
    expect(html).toContain('aria-label="外观"')
    expect(html).toContain('class="chips chips--compact"')
    expect(html).toContain('class="list-row list-row--passive"')
    for (const label of ['跟随系统', '浅色', '深色']) expect(html).toContain(label)
    // 三段都在主视图里：点一下即切换，不进二级页
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    const source = readFileSync(join(SRC_DIR, 'pages/SettingsDrawer.jsx'), 'utf8')
    expect(source).not.toMatch(/appearance/)
  })

  it('外观父行与禁用项不触发反馈，普通列表仅有有限时长的透明度反馈', () => {
    const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8')
    expect(css).toContain('.list-row:not(.list-row--passive):active')
    expect(css).toContain('.list-row:not(.list-row--passive):active:not(:disabled)')
    const pressRule = css.match(/\.record:active:not\(:disabled\)[\s\S]*?\{([^}]+)\}/)?.[1]
    expect(pressRule).toContain('animation: list-press-feedback 180ms var(--ease-out)')
    expect(pressRule).not.toMatch(/background|forwards|infinite/)
    expect(css).not.toMatch(/\.entry-row:active[^{}]*\{[^}]*background/)
    expect(css).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(css).not.toMatch(/\.list-row:active/)
    const settings = readFileSync(join(SRC_DIR, 'pages/SettingsDrawer.jsx'), 'utf8')
    // 外观、个人资料、同步状态、正式档案和离线说明行的父容器均不可点击。
    // The simplified backup view adds one passive synchronization status row.
    expect(settings.match(/className="list-row list-row--passive"/g)).toHaveLength(11)
    expect(settings).toContain('{buddyService?.offlineOwner&&<li><div className="list-row list-row--passive">')
    expect(settings).toContain('{!simple && formalAccount && !autoSync && <li><div className="list-row list-row--passive">')
    expect(css).toContain('@keyframes list-press-feedback { from { opacity: .65; } }')
  })

  it('地图：停稳后容器是真实缩放尺寸且不带 CSS scale()，手势中才叠相对 scale', () => {
    const content = { width: 390, height: 592 }
    const style = settledStyle(content, { x: -40, y: -20, scale: 2 })
    expect(style).toEqual({ width: 780, height: 1184, transform: 'translate3d(-40px, -20px, 0)' })
    expect(style.transform).not.toContain('scale(')
    expect(settledTransform({ x: 0, y: 0, scale: 1 })).not.toContain('scale(')
    // 手势中的合成层：以已落盘的倍率为基准补相对 scale，容器宽高不动
    expect(liveTransform({ x: -40, y: -20, scale: 3 }, 2)).toBe('translate3d(-40px, -20px, 0) scale(1.5)')
    // 首帧渲染出来的容器也是停稳态写法
    const html = render(h(MapPage, { focus: null, layers, onStartSet: noop, onUseAsReplacement: noop }), seeded())
    const node = html.slice(html.indexOf('class="map-content"'))
    expect(node.slice(0, node.indexOf('>'))).not.toContain('scale(')
    // 合成层只在手势或平滑过渡期间临时开
    expect(rule('.map-content')).not.toContain('will-change')
    expect(rule('.map-content.is-gesturing')).toContain('will-change: transform')
    expect(rule('.map-content.is-animating')).toContain('will-change: transform')
    expect(rule('.map-content.is-animating')).toContain('transition: transform 220ms')
    expect(rule('.track')).toContain('var(--track-ms, 340ms)')
    // 空白区域双击判定边界（300ms / 24px）
    expect(isDoubleTap({ x: 100, y: 100, t: 1000 }, { x: 112, y: 116, t: 1250 })).toBe(true)
    expect(isDoubleTap({ x: 100, y: 100, t: 1000 }, { x: 100, y: 100, t: 1300 })).toBe(true)
    expect(isDoubleTap({ x: 100, y: 100, t: 1000 }, { x: 100, y: 100, t: 1301 })).toBe(false)
    expect(isDoubleTap({ x: 100, y: 100, t: 1000 }, { x: 125, y: 100, t: 1150 })).toBe(false)
    expect(isDoubleTap({ x: 100, y: 100, t: 1000 }, { x: 100, y: 100, t: 1000 })).toBe(false)
    expect(isDoubleTap(null, { x: 100, y: 100, t: 1100 })).toBe(false)
    // 备注框提供完成键并拦截输入法组合态回车
    const setSheetSource = readFileSync(join(SRC_DIR, 'components/SetSheet.jsx'), 'utf8')
    expect(setSheetSource).toContain('enterKeyHint="done"')
    expect(setSheetSource).toContain('event.nativeEvent.isComposing || event.keyCode === 229')
    expect(setSheetSource).toContain('if (!event.repeat) event.currentTarget.blur()')
  })
})

describe('终局精修：选择器三段固定 + 非线性动画', () => {
  const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8')
  const rule = (selector) => {
    const match = css.match(new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^}]*\\}`, 'm'))
    return match ? match[0] : ''
  }
  const options = [{ value: 'm1', label: '平板杠铃卧推', category: '胸部' }]

  it('选择器：带搜索 / 筛选时固定三段，短菜单保持紧凑', () => {
    const tall = render(h(PickerSheet, { title: '选择动作', options, filters: ['胸部', '腿部'], onPick: noop, onClose: noop, onCreate: noop }))
    expect(tall).toContain('sheet-tall')
    expect(tall).toContain('class="sheet-tools"')
    expect(tall).toContain('class="chips chips--parts"')
    expect(tall).toContain('aria-label="胸部" aria-pressed="false">胸</button>')

    expect(tall).toContain('class="sheet-body"')
    expect(tall.indexOf('sheet-tools')).toBeLessThan(tall.indexOf('sheet-body'))
    // 平时不放只会跳光标闪屏的「新增动作」底栏
    expect(tall).not.toContain('新增动作')
    expect(tall).not.toContain('class="sheet-foot"')

    const short = render(h(PickerSheet, { title: '切换方案', options, onPick: noop, onClose: noop }))
    expect(short).not.toContain('sheet-tall')
    expect(short).not.toContain('sheet-tools')
    expect(short).not.toContain('sheet-foot')
    // 高度锁死 + 软键盘避让
    expect(rule('.sheet-tall')).toContain('height: min(78dvh, calc(100dvh - 52px - var(--safe-top) - var(--kb, 0px)))')
    expect(rule('.sheet-tools')).toContain('flex: none')
    expect(rule('.sheet-tools')).toContain('gap: 10px')
  })

  it('共用滑轨保留 44px 纵向热区，短标签完整单行，长标签不截断', () => {
    expect(rule('.chip')).toContain('min-height: var(--tap)')
    expect(rule('.chip')).toContain('min-width: 0')
    expect(rule('.chip::before')).toContain('inset: 5px 2px')
    expect(rule('.chips::before')).toContain('var(--choice-groove)')
    expect(rule('.choice-thumb')).toContain('var(--choice-ceramic)')
    expect(rule('.chips[data-dragging="true"] .choice-thumb')).toContain('transition: none')
    expect(rule('.chips')).toContain('flex-wrap: wrap')
    expect(rule('.chips')).not.toContain('overflow-x')
    expect(rule('.chips--parts')).toContain('grid-template-columns:')
    expect(rule('.chips--metrics')).toContain('grid-template-columns:')
    expect(rule('.chips--sports')).toContain('repeat(3,')
    expect(css).not.toContain('chips-edge')
  })

  it('底部抽屉统一紧凑标题与拖动条；右侧设置抽屉仍保持原样', () => {
    expect(rule('.sheet-grabber')).toContain('height: 18px')
    expect(rule('.sheet-grabber::before')).toContain('width: 32px')
    expect(rule('.sheet > .sheet-head')).toContain('min-height: 48px')
    expect(rule('.sheet > .sheet-head > .icon-btn')).toContain('min-height: var(--tap)')
    expect(rule('.drawer .sheet-head')).toContain('padding: calc(8px + var(--safe-top))')
    expect(rule('.sheet-foot .btn')).toContain('min-height: 50px')
  })

  it('动画：入场 / 切屏 / 按压统一非线性，退场恒 180ms（严守 EXIT_MS = 190）', () => {
    expect(css).toContain('--ease-out: cubic-bezier(0.22, 1, 0.36, 1)')
    expect(css).toContain('transition: opacity 140ms var(--ease-out), background-color 160ms var(--ease-out)')
    expect(css).not.toContain('background-image: linear-gradient(var(--press)')
    expect(css).not.toContain('scale(0.98)')
    expect(css).toContain('transition: transform var(--track-ms, 340ms) var(--ease-out)')
    expect(css).toContain('animation: sheet-up 320ms var(--ease-out) both')
    expect(css).toContain('animation: drawer-in 320ms var(--ease-out) both')
    expect(css).toContain('animation: backdrop-in 320ms var(--ease-out) both')
    // 退场一律 180ms：超过 190 会被卸载截断
    expect(css).toContain('animation: sheet-down 180ms')
    expect(css).toContain('animation: drawer-out 180ms')
    expect(css).toContain('animation: backdrop-out 180ms')
    // 不再需要胶囊横滑时间线遮罩，全站无需线性过渡。
    const linear = [...css.matchAll(/[^\n]*\slinear\s[^\n]*/g)].map((match) => match[0])
    expect(linear).toHaveLength(0)
    // 无障碍关闭动效规则保留
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
  })

  it('设置子页转场：内容区按 view 重新挂载并带方向类', () => {
    const html = render(h(SettingsDrawer, { onClose: noop }), seeded())
    expect(html).toContain('class="drawer-body stack"')
    expect(html).not.toContain('is-back')
    const source = readFileSync(join(SRC_DIR, 'pages/SettingsDrawer.jsx'), 'utf8')
    expect(source).toContain('key={view}')
    expect(css).toContain('.drawer:not(.is-entering) .drawer-body.is-forward { animation: view-in 260ms var(--ease-out) both; }')
    expect(css).toContain('.drawer:not(.is-entering) .drawer-body.is-back { animation: view-back 240ms var(--ease-out) both; }')
  })

  it('细节排版：历史数字右对齐、地图搜索结果左对齐、列表标题降字重', () => {
    expect(rule('.entry-row small')).toContain('margin-left: auto')
    expect(rule('.map-results .record')).toContain('justify-content: flex-start')
    expect(rule('.map-results .record')).toContain('gap: 10px')
    expect(css).toContain('.option-main strong, .day summary strong { font-weight: 400; }')
    // 今日训练标题自然换行，不截断核心名称；进度数字维持原宽。
    expect(rule('.day-line2 .t-head')).toContain('min-width: 0')
    expect(rule('.day-line2 .t-head')).toContain('overflow-wrap: break-word')
    expect(rule('.day-line2 .t-head')).not.toContain('text-overflow: ellipsis')
    expect(rule('.day-count')).toContain('flex: none')
    // 主标题原地渐显；训练导航固定于轨道外，不能改变全局页头高度。
    const chrome = readFileSync(join(SRC_DIR, 'components/Chrome.jsx'), 'utf8')
    expect(chrome).toContain('<h1 className="t-title motion-title" aria-label={title}>')
    expect(chrome).toContain('data-current={item.id === tab}')
    expect(chrome).not.toContain('key={`title-${tab}`}' )
    expect(chrome).not.toContain('headExtra')
    expect(rule('.page-head h1')).not.toContain('animation:')
    expect(rule('.motion-title-word')).toContain('transform 340ms var(--ease-out)')
    expect(css).toContain('.motion-title-word[data-current="true"] { opacity: 1; transform: translateX(0); }')
  })

  it('四屏共用稳定页头和横滑容器，训练共享固定导航且保留原周计划高度', () => {
    const html = render(h(App), trainingToday(newDeviceDocument()))
    const header = html.slice(html.indexOf('<header class="page-head"'), html.indexOf('</header>'))
    expect(header).not.toContain('text-tabs')
    expect(html.match(/class="training-nav"/g)).toHaveLength(1)
    expect(html.indexOf('class="training-nav"')).toBeLessThan(html.indexOf('class="track"'))
    expect(html).toMatch(/class="training-nav"[\s\S]*aria-selected="true"[^>]*>今日训练<\/button>/)
    const panels = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), trainingToday(newDeviceDocument()))
    expect(panels).not.toContain('class="training-nav"')
    expect(html).toMatch(/data-screen="today"[^>]*aria-hidden="false"/)
    expect(html).toMatch(/data-screen="week"[^>]*aria-hidden="true"/)
    expect(html).toContain('data-screen="map"')
    expect(html).toContain('data-screen="data"')
    expect(rule('.page-head')).toContain('padding: calc(6px + var(--safe-top)) var(--pad) 0')
    expect(rule('.head-main')).toContain('min-height: 44px')
    expect(rule('.page')).toContain('position: relative')
    expect(rule('.page')).toContain('--training-nav-height: 44px')
    expect(rule('.training-nav')).toContain('position: absolute')
    expect(rule('.training-nav')).toContain('top: 0')
    expect(rule('.training-nav')).toContain('height: var(--training-nav-height)')
    expect(css).toContain('.panel[data-screen="today"], .panel[data-screen="week"] { border-top: var(--training-nav-height) solid transparent; }')
    expect(css).not.toContain('.page-head:has(')
    expect(css).toContain('.panel[data-screen="map"], .panel[data-screen="data"] { padding-top: 6px; }')
    expect(rule('.panel')).toContain('height: 100%')
    expect(rule('.track')).toContain('width: 400%')
  })

  it('训练核心：两层文字导航、动作分段进度、记组数字单位同行', () => {
    const app = render(h(App), trainingToday(newDeviceDocument()))
    expect(app).toContain('class="text-tabs"')
    expect(app).toContain('今日训练')
    expect(app).not.toContain('class="segmented" role="tablist" aria-label="训练视图"')
    expect(rule('.text-tabs button::before')).toContain('background: var(--accent)')
    expect(rule('.text-tabs')).toContain('gap: 24px')

    const training = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), trainingToday(newDeviceDocument()))
    expect(training).toContain('class="set-progress"')
    expect(training).toContain('aria-label="平板杠铃卧推，打开记组"')
    expect(training).toContain('aria-label="平板杠铃卧推，记一组"')

    const sheet = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, onClose: noop, onReplace: noop }), seeded())
    expect(sheet).toContain('class="ref-bar"')
    expect(sheet).toContain('class="metric-row"')
    expect(sheet).toContain('class="metric-value"')
    expect(sheet).toContain('class="metric-unit"')
    expect(sheet).toContain('保存第1组')
    expect(rule('.metric-input')).toContain('font-variant-numeric: tabular-nums')
    expect(rule('.metric-unit')).toContain('margin-left: 4px')
  })
})

describe('训练即时反馈的界面', () => {
  it('普通短条保持原样，仅新记录最后一格动画', () => {
    const html = renderToStaticMarkup(h(SetProgress, { done: 3, target: 4, feedback: { setId: 'new' } }))
    expect(html.match(/is-fresh/g)).toHaveLength(1)
    expect(html).toContain('<i class="is-done"></i><i class="is-done"></i><i class="is-done is-fresh"></i><i class=""></i>')
  })
  it('反馈与数值同行，普通记录不插入提示', () => {
    const normal = renderToStaticMarkup(h(MoveMeta, { text: '20 kg × 10 次', feedback: { kind: 'normal', label: '' } }))
    expect(normal).not.toContain('move-feedback')
    const pr = renderToStaticMarkup(h(MoveMeta, { text: '22.5 kg × 10 次', feedback: { setId: 'new', kind: 'record', label: '新纪录 +2.5 kg' } }))
    expect(pr).toContain('move-feedback is-record')
    expect(pr).toContain('新纪录 +2.5 kg')
    expect(pr).toContain('role="status"')
  })
  it('仅成功提交后触发反馈，保存锁防止重复点击；动效支持系统减少动态效果', () => {
    const source = readFileSync(join(SRC_DIR, 'components/SetSheet.jsx'), 'utf8')
    expect(source).toContain('if (saved.current || open === false || ownerMismatch) return')
    expect(source.indexOf('saved.current = true')).toBeLessThan(source.indexOf('if (!commit(next, { expectedDocument: document, onError: setError }))'))
    expect(source.indexOf('if (!commit(next, { expectedDocument: document, onError: setError }))')).toBeLessThan(source.indexOf('const event = record ? createTrainingFeedback'))
    const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).toContain('animation: none !important; transition: none !important')
  })
})

it('今日训练：只有刚保存的动作出现反馈，切换训练人或日期不串行', () => {
  let document = seeded()
  const profileId = document.profiles[0].id
  const set = makeSet({ profileId, day: DAY, movementId: 'preset:leg-press', movementName: '倒蹬', equipmentId: 'eq-26', mode: 'total', weight: 60, reps: 12 })
  document = withSet(document, set)
  const feedback = { setId: set.id, profileId, day: DAY, kind: 'record', label: '新纪录 +2.5 kg', rowVisible: true }
  const props = { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }
  const html = render(h(TrainingPage, { ...props, feedback }), document)
  expect(html.match(/move-feedback is-record/g)).toHaveLength(1)
  expect(html.match(/is-done is-fresh/g)).toHaveLength(1)
  expect(render(h(TrainingPage, { ...props, feedback: { ...feedback, profileId: 'other' } }), document)).not.toContain('move-feedback')
  expect(render(h(TrainingPage, { ...props, day: '2026-12-15', feedback }), document)).not.toContain('move-feedback')
  const free = makeSet({ profileId, day: DAY, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight: 47.5, reps: 10 })
  const withFree = withSet(document, free)
  expect(render(h(TrainingPage, { ...props, feedback: { ...feedback, setId: free.id } }), withFree).match(/move-feedback is-record/g)).toHaveLength(1)
})

describe('低风险使用逻辑回归', () => {
  const props = { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }
  it('超额组不能抵消缺组，总体进度、数值和完成提示一致', () => {
    let doc = seeded()
    const profileId = doc.profiles[0].id
    for (const [movementId, count] of [['preset:leg-press', 5], ['preset:seated-leg-curl', 3], ['equipment:eq-16', 3], ['preset:crunch', 1]]) {
      for (let i = 0; i < count; i++) doc = withSet(doc, makeSet({ profileId, day: DAY, movementId, movementName: movementId, mode: 'body', reps: 10 }))
    }
    const html = render(h(TrainingPage, props), doc)
    expect(html).toContain('<strong>10</strong><span class="day-count-unit"> / 12 组</span>')
    expect(html).not.toContain('多练')
    expect(html).not.toContain('day-complete-check')
    expect(html).toContain('aria-valuenow="10"')
    expect(html).not.toContain('day-count is-full')
    expect(html).not.toContain('计划已完成')
  })
  it('自由日旧动作不再成为任务，已记录的组进入自由加练', () => {
    let doc = seeded()
    const profileId = doc.profiles[0].id
    doc = { ...doc, plans: doc.plans.map((p) => ({ ...p, days: { ...p.days, 1: { ...p.days[1], isFreeDay: true } } })) }
    doc = withSet(doc, makeSet({ profileId, day: DAY, movementId: 'preset:leg-press', movementName: '倒蹬', equipmentId: 'eq-26', mode: 'total', weight: 30, reps: 12 }))
    const html = render(h(TrainingPage, props), doc)
    expect(html).not.toContain('aria-label="今日动作"')
    expect(html).not.toContain('day-progress')
    expect(html).toContain('aria-label="今日自由加练"')
    expect(html).toContain('共 1 组')
    expect(doc.plans[0].days[1].moves.length).toBeGreaterThan(0)
  })
  it('身体数据的最新值按各自日期显示，体脂率超过百分之百不允许新保存', () => {
    let doc = seeded()
    const profileId = doc.profiles[0].id
    doc = withBodyStat(doc, makeBodyStat({ profileId, day: '2026-12-11', weight: 72 }))
    const html = render(h(DataPage, {}), doc)
    expect(html).toContain('class="body-date">12月11日')
    expect(html).toContain('class="body-date">12月10日')
    expect(bodyError({ weight: '72', bodyFat: '101' })).toBe('体脂率不能超过 100%')
    expect(bodyError({ weight: '72', bodyFat: '100' })).toBe('')
  })
  it('导入文本修改时清掉旧预览，确认需与当前文本一致；换人保留地图视角', () => {
    const importer = readFileSync(join(SRC_DIR, 'components/PlanImportSheet.jsx'), 'utf8')
    expect(importer).toContain('onChange={(event) => changeText(event.target.value)}')
    expect(importer).toMatch(/const changeText = \(value\) => \{[\s\S]*?setParsed\(null\)/)
    expect(importer).toContain('if (!parsed || previewText !== text || open === false || ownerMismatch) return')
    const map = readFileSync(join(SRC_DIR, 'pages/MapPage.jsx'), 'utf8')
    expect(map).toMatch(/useEffect\(\(\) => \{\s*lastEmptyTap\.current = null\s*close\('equipment'\)\s*\}, \[profile.id\]\)/)
  })
})

describe('WebView 表现层轻量清理', () => {
  const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8')
  it('主页面、弹层、地图两个滚动区均隐藏滚动条，但仍可滚动', () => {
    expect(css).toContain('html, body, .panel, .drawer-body, .sheet-body, .map-results, .eq-card-body { scrollbar-width: none; }')
    expect(css).toContain('.eq-card-body::-webkit-scrollbar { display: none; width: 0; height: 0; }')
    expect(css).not.toContain('scrollbar-width: thin')
    for (const selector of ['.panel', '.drawer-body', '.sheet-body', '.map-results', '.eq-card-body']) {
      const line = css.split('\n').find((line) => line.startsWith(selector + ' {') && line.includes('overflow-y: auto'))
      expect(line).toBeDefined()
    }
    expect(css).not.toContain('.chips::-webkit-scrollbar')
  })
  it('普通界面防误选，portal 弹层、输入框、AI 文本及错误信息仍可复制编辑', () => {
    expect(css).toContain('.app, .sheet, .drawer { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }')
    expect(css).toContain('.app input, .app textarea, .sheet input, .sheet textarea, .drawer input, .drawer textarea,')
    expect(css).toContain('.banner > span, .error, .sync-line {')
    expect(css).toContain('-webkit-user-select: text; user-select: text; -webkit-touch-callout: default;')
    const importer = readFileSync(join(SRC_DIR, 'components/PlanImportSheet.jsx'), 'utf8')
    expect(importer).toContain('className="input plan-paste"')
    expect(readFileSync(join(SRC_DIR,'pages/WeekPlanView.jsx'),'utf8')).toContain('navigator.clipboard.writeText')
  })
  it('数字控件只隐藏默认微调箭头，不改变实际输入类型', () => {
    expect(css).toContain('input[type="number"] { -moz-appearance: textfield; appearance: textfield; }')
    expect(css).toContain('input[type="number"]::-webkit-inner-spin-button, input[type="number"]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }')
    for (const path of ['components/SetSheet.jsx', 'components/BodySheet.jsx', 'components/SportSheet.jsx', 'pages/WeekPlanView.jsx']) {
      expect(readFileSync(join(SRC_DIR, path), 'utf8')).toContain('type="number"')
    }
  })
  it('管理栏与历史参考折叠栏沿用轻压反馈，禁用态与减少动态效果仍保留', () => {
    expect(css).toContain('.move-actions > button, .today-manage-toggle, .ref-bar > summary { transition: opacity 140ms var(--ease-out); }')
    expect(css).toContain('.move-actions > button:active:not(:disabled), .today-manage-toggle:active:not(:disabled), .ref-bar > summary:active,')
    expect(css).toMatch(/\.move-actions > button:active[\s\S]*?\{ animation: list-press-feedback 180ms var\(--ease-out\); \}/)
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).toContain('animation: none !important; transition: none !important;')
  })
})

describe('编辑目标与备选动作的局部保护', () => {
  it('力量记录已删除时，不渲染任何新增、保存或删除按钮；正常新增和编辑仍可打开', () => {
    const doc = seeded()
    const record = doc.sets[0]
    const props = { onClose: noop, onReplace: noop }
    const deleted = withoutRecord(doc, 'set', record.id)
    const html = render(h(SetSheet, { ...props, ctx: { editId: record.id } }), deleted)
    expect(html).toContain('记录不可用')
    expect(html).not.toContain('set-save')
    expect(html).not.toContain('metric-input')
    expect(render(h(SetSheet, { ...props, ctx: { editId: record.id } }), doc)).toContain('set-save')
    expect(render(h(SetSheet, { ...props, ctx: { movementId: record.movementId, equipmentId: record.equipmentId, day: DAY } }), doc)).toContain('set-save')
    expect(render(h(SetSheet, { ...props, ctx: { editId: record.id }, open: false }), deleted)).not.toContain('sheet-backdrop')
  })
  it('其他运动记录被删除或不属于当前训练人，也不能变成新增记录', () => {
    const doc = seeded()
    const record = doc.sports[0]
    const deleted = withoutRecord(doc, 'sport', record.id)
    const html = render(h(SportSheet, { ctx: { id: record.id }, onClose: noop }), deleted)
    expect(html).toContain('记录不可用')
    expect(html).not.toContain('项目名称')
    expect(render(h(SportSheet, { ctx: { id: record.id }, onClose: noop }), doc)).toContain('修改其他运动')
    const other = { ...doc, sports: [{ ...record, profileId: 'other' }] }
    expect(render(h(SportSheet, { ctx: { id: record.id }, onClose: noop }), other)).toContain('记录不可用')
    const otherSet = { ...doc, sets: [{ ...doc.sets[0], profileId: 'other' }] }
    expect(render(h(SetSheet, { ctx: { editId: doc.sets[0].id }, onClose: noop, onReplace: noop }), otherSet)).toContain('记录不可用')
  })
  it('旧快照的编辑提交被拒绝，普通提交不受影响', () => {
    const storage = memoryStorage()
    const doc = seeded()
    saveDocument(storage, doc)
    let captured
    function Capture() { captured = useStore(); return null }
    renderToStaticMarkup(h(StoreProvider, { storage }, h(Capture)))
    const original = captured.document
    const deleted = withoutRecord(original, 'set', original.sets[0].id)
    expect(captured.commit(deleted)).toBe(true)
    expect(captured.commit(original, { expectedDocument: original })).toBe(false)
    expect(captured.commit(deleted, { expectedDocument: deleted })).toBe(true)
    // 重新打开存储后，被删除的记录没有复活。
    let reopened
    function Reopen() { reopened = useStore(); return null }
    renderToStaticMarkup(h(StoreProvider, { storage }, h(Reopen)))
    expect(reopened.document.sets.some((s) => s.id === original.sets[0].id)).toBe(false)
  })
  it('备选动作依然计入计划，但不会覆盖主动作器械；主动作换器械仍正常', () => {
    const base = newDeviceDocument()
    const profileId = base.profiles[0].id
    const primary = 'preset:bench-press'
    const alt = 'preset:dumbbell-curl'
    const moves = [{ id: primary, name: '主动作', altId: alt, altName: '备选', pointId: 'eq-29', targetSets: 3 }]
    const doc = { ...base, plans: base.plans.map((plan) => ({ ...plan, days: { ...plan.days, 1: { title: '测试', isFreeDay: false, moves } } })) }
    const device = { subs: { [profileId]: { [DAY]: { [primary]: 'eq-29' } } } }
    const set = makeSet({ profileId, day: DAY, movementId: alt, movementName: '备选', equipmentId: 'eq-31', mode: 'dumbbell', weight: 10, reps: 10 })
    expect(planEquipmentSubs({ document: doc, device, profileId, set })).toBeNull()
    const after = withSet(doc, set)
    expect(dayPlan(after, profileId, DAY).moves[0]).toMatchObject({ done: 1, target: 3 })
    expect(after.sets.at(-1)).toEqual(set)
    expect(device.subs[profileId][DAY][primary]).toBe('eq-29')
    expect(planEquipmentSubs({ document: doc, device, profileId, set: { ...set, movementId: primary, equipmentId: 'eq-30' } })).toEqual({ [profileId]: { [DAY]: { [primary]: 'eq-30' } } })
  })
  it('同动作别名仍可更新器械，不误拦地图入口', () => {
    const base = newDeviceDocument()
    const profileId = base.profiles[0].id
    const alias = Object.keys(EQUIPMENT_BY_ID).map((id) => 'equipment:' + id).find((id) => canonicalMovementId(id) !== id)
    expect(alias).toBeTruthy()
    const primary = canonicalMovementId(alias)
    const moves = [{ id: primary, name: '同动作', targetSets: 3 }]
    const doc = { ...base, plans: base.plans.map((plan) => ({ ...plan, days: { ...plan.days, 1: { title: '测试', isFreeDay: false, moves } } })) }
    const device = { subs: { [profileId]: { [DAY]: { [primary]: 'eq-29' } } } }
    expect(planEquipmentSubs({ document: doc, device, profileId, set: { day: DAY, movementId: alias, equipmentId: 'eq-31' } })).toEqual({ [profileId]: { [DAY]: { [primary]: 'eq-31' } } })
  })
})

describe('训练与数据页文字精修', () => {
  it('普通次数和时长目标只展示目标次数或时长，组数交给进度条', () => {
    expect(plannedTargetText('4 组 × 10–15 次', 4)).toBe('目标 10–15 次')
    expect(plannedTargetText('3组×30秒', 3)).toBe('目标 30 秒')
    expect(plannedTargetText('3 组 × 30–45 秒', 3)).toBe('目标 30–45 秒')
    expect(plannedTargetText('3 组', 3)).toBe('')
    expect(plannedTargetText('', 3)).toBe('')
    expect(plannedTargetText('', null)).toBe('自由加练')
  })
  it('特殊目标、不一致组数、自定义说明原样保留，且允许自然换行', () => {
    for (const value of ['3 组 × 每侧 10 次', '3 组 × 8–12 次（保留约 3 次余力）', '3 组 × 10 次/侧', '3 组 × 10 次 × 2 轮', '3 组 × 30 秒（间隔 10 秒）', '3 组 × 8–12 次', '控制离心速度']) {
      expect(plannedTargetText(value, 4)).toBe(value)
    }
    expect(plannedTargetText('3 组 × 每侧 10 次', 3)).toBe('3 组 × 每侧 10 次')
    expect(plannedTargetText('3 组 × 8–12 次（保留约 3 次余力）', 3)).toBe('3 组 × 8–12 次（保留约 3 次余力）')
    const html = renderToStaticMarkup(h(MoveMeta, { text: '3 组 × 每侧 10 次', planned: true }))
    expect(html).toContain('class="move-meta is-target"')
    expect(html).toContain('3 组 × 每侧 10 次')
    const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8')
    expect(css).toContain('.move-meta.is-target .move-last { white-space: normal; overflow-wrap: anywhere; }')
  })
  it('今日训练仅改变未记组目标文案，实际记录、进度及存储目标保持原样', () => {
    const doc = seeded()
    const profileId = doc.profiles[0].id
    const props = { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }
    const original = JSON.stringify(doc.plans)
    const html = render(h(TrainingPage, props), doc)
    expect(html).toContain('目标 10–12 次')
    expect(html).toContain('0/3 组')
    expect(html).not.toContain('计划3组 × 10–12次')
    const record = makeSet({ profileId, day: DAY, movementId: 'preset:leg-press', movementName: '倒蹬', equipmentId: 'eq-26', mode: 'total', weight: 60, reps: 12 })
    const next = withSet(doc, record)
    const recorded = render(h(TrainingPage, props), next)
    expect(recorded).toContain('60 kg × 12 次')
    expect(recorded).toContain('1/3 组')
    expect(JSON.stringify(next.plans)).toBe(original)
  })
  it('近期进步日期字号、颜色统一，原始数值与单位保持完整', () => {
    const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8')
    expect(css).toContain('.list-main .growth-date { font-size: var(--fs-cap); }')
    expect(css).not.toContain('.list-main .t-sub.is-today {')
    expect(css).toContain('.delta-num { min-width: 3em; font-size: var(--fs-head); font-weight: 700; text-align: right;')
    expect(css).toContain('.delta-unit { flex: 0 0 3.5em; width: 3.5em;')
    let doc = newDeviceDocument()
    const profileId = doc.profiles[0].id
    const day = localDate()
    const add = (movementId, equipmentId, mode, weight, reps, date) => { doc = withSet(doc, makeSet({ profileId, day: date, movementId, equipmentId, mode, weight, reps })) }
    add('preset:bench-press', 'eq-29', 'plates', 20, 10, addDays(day, -3))
    add('preset:bench-press', 'eq-29', 'plates', 22.5, 10, day)
    add('preset:leg-press', 'eq-26', 'total', 100, 10, addDays(day, -4))
    add('preset:leg-press', 'eq-26', 'total', 225, 10, addDays(day, -1))
    add('preset:dumbbell-curl', 'eq-31', 'dumbbell', 10, 10, addDays(day, -5))
    add('preset:dumbbell-curl', 'eq-31', 'dumbbell', 12.5, 10, addDays(day, -2))
    const html = render(h(DataPage, {}), doc)
    expect(html).toContain('t-sub growth-date">今天')
    expect(html).toContain('class="t-sub growth-date"')
    expect(html).toContain('<span class="delta-num">+2.5</span><span class="delta-unit">kg/侧</span>')
    expect(html).toContain('<span class="delta-num">+125</span><span class="delta-unit">kg</span>')
    expect(html).toContain('<span class="delta-num">+2.5</span><span class="delta-unit">kg/只</span>')
  })
})


describe('低风险微交互：局部视觉反馈', () => {
  it('辅助入口、导航、筛选、月历及地图色彩使用短过渡，保留全局减少动态效果', () => {
    const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8')
    for (const rule of [
      '.today-view .today-extra-actions > button { transition: opacity 170ms',
      'animation: list-press-feedback 180ms var(--ease-out)',
      '.tab .icon { transition: color 180ms',
      'color 125ms var(--ease-out), border-color 155ms',
      '.cal-cell::before { transition: background-color 140ms',
      '.portrait-map .station rect { transition: fill 150ms',
      '.text-tabs[data-active="1"] button:first-child::before',
    ]) expect(css).toContain(rule)
    expect(css).toContain('animation: none !important; transition: none !important')
    expect(css).not.toMatch(/\.map-content(?:\.is-gesturing)?\s*\{[^}]*transition:/)
    expect(css).toMatch(/\.map-content\.is-animating\s*\{[^}]*transition:\s*transform 220ms cubic-bezier\(0\.22, 1, 0\.36, 1\);/)
    const micro = css.slice(css.indexOf('/* 微交互：'), css.indexOf('/* 系统开了「减少动态效果」'))
    expect(micro).not.toMatch(/transition:[^;{}]*\b(?:height|width|all)\s+\d/)
  })
  it('局部展开不增加等待、保留原有状态与原生折叠，趋势图切换指标保持固定图区且不重播淡入', () => {
    const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8')
    for (const selector of ['.motion-collapse[data-open="true"]', '.motion-collapse-inner', '.ref-bar[open] > .ref-panel', '.set-body .more-options[open]', '.eq-card { animation: equipment-reveal']) expect(css).toContain(selector)
    const week = readFileSync(join(SRC_DIR, 'pages/WeekPlanView.jsx'), 'utf8')
    const sheets = readFileSync(join(SRC_DIR, 'components/DataSheets.jsx'), 'utf8')
    const collapse = readFileSync(join(SRC_DIR, 'components/MotionCollapse.jsx'), 'utf8')
    expect(collapse).toContain('inert={!open}')
    expect(collapse).toContain('(open || retained) && children')
    expect(collapse).toContain('clearTimeout(timer)')
    expect(week).toContain('<section key={weekday} className="card week-day-content">')
    expect(sheets).toContain('<LineChart points={bodyPoints}')
    expect(sheets).toContain('<LineChart points={chartPoints}')
    expect(css).not.toMatch(/\.chart \{[^}]*animation:/)
    expect(css).toContain('.chart-empty { display: grid; place-items: center; width: 100%; aspect-ratio: 320 / 180;')
  })
})

describe('训练历史按月浏览', () => {
  it('按月份过滤倒序记录，覆盖跨年、空月、只有未来误填记录和无记录', () => {
    const days = [{ day: '2026-12-19' }, { day: '2026-12-01' }, { day: '2026-10-01' }, { day: '2025-03-10' }]
    expect(historyMonthRange(days, '2026-12-19')).toEqual({ defaultMonth: '2026-12', minMonth: '2025-03', maxMonth: '2026-12' })
    expect(daysInMonth(days, '2026-12')).toEqual(days.slice(0, 2))
    expect(daysInMonth(days, '2026-11')).toEqual([])
    expect(daysInMonth(days, '2025-03')).toEqual(days.slice(-1))
    expect(historyMonthRange([{ day: '2027-01-01' }], '2026-12-19')).toEqual({ defaultMonth: '2027-01', minMonth: '2026-12', maxMonth: '2027-01' })
    expect(historyMonthRange([], '2026-12-19')).toEqual({ defaultMonth: '2026-12', minMonth: '2026-12', maxMonth: '2026-12' })
  })
  it('历史弹层只渲染当前月份、固定月份入口、记录区分割与当月训练天数', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    document = withSport(document, makeSport({ profileId, day: '2025-11-30', sportName: '羽毛球', duration: 60 }))
    const historyOnly = { open: noop, close: noop, isOpen: (id) => id === 'history' }
    const html = render(h(DataSheets, { layers: historyOnly, chart: null, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), document)
    expect(html).toContain('2026年12月，选择年月')
    expect(html).toContain('class="history-month-navigation"')
    expect(html).toContain('class="history-record-heading"><span>训练记录</span><span>2天</span>')
    expect(html).toContain('data-day="2026-12-08"')
    expect(html).not.toContain('data-day="2025-11-30"')
  })
  it('年月选择支持历史记录标记、当前月份选中态，并禁用越界月份', () => {
    const html = render(h(HistoryMonthPicker, { year: 2026, month: '2026-10', minMonth: '2025-03', maxMonth: '2026-10', recordedMonths: new Set(['2026-10', '2026-05']), onPick: noop }))
    expect(html).toContain('class="history-month-option is-selected" aria-pressed="true" aria-label="2026年10月，有训练记录"')
    expect(html).toContain('disabled="" aria-pressed="false" aria-label="2026年11月"')
    expect(html.match(/class="history-month-dot"/g)).toHaveLength(2)
    const nav = render(h(MonthNavigation, { month: '2026-10', minMonth: '2025-03', maxMonth: '2026-10', onMonth: noop, onOpenMonthPicker: noop }))
    expect(nav).toContain('aria-label="下个月" disabled=""')
    expect(nav).toContain('aria-label="2026年10月，选择年月"')
  })
  it('今天的日期状态与圆点分别独立，训练与其他运动都用同一标记', () => {
    const props = { month: '2026-12', today: '2026-12-19', onPick: noop, onlyMarked: true, showNavigation: false }
    const untrained = render(h(MonthCalendar, props))
    expect(untrained).toContain('class="cal-cell is-today" aria-current="date"><span class="cal-num">19</span></span>')
    const trained = render(h(MonthCalendar, { ...props, marks: { '2026-12-19': { sets: [{}], sports: [] } } }))
    expect(trained).toContain('class="cal-cell is-sets is-today"')
    expect(trained).toContain('aria-current="date"><span class="cal-num">19</span><i class="cal-dot"></i>')
    const sport = render(h(MonthCalendar, { ...props, marks: { '2026-12-19': { sets: [], sports: [{}] } } }))
    expect(sport).toContain('class="cal-cell is-sports is-today"')
    expect(sport).toContain('<i class="cal-dot"></i>')
  })
})

describe('真实日期与小而美设计', () => {
  const props = {onDay:noop,onLocate:noop,onOpenSet:noop,onOpenReplace:noop,onOpenSport:noop}
  const todayPart = (html) => html.split('<section class="panel" data-screen="week"')[0]
  it('过去仅按真实记录显示，修改当前计划不会影响过去，未来仅预览', () => {
    const doc=seeded()
    const view=day=>todayPart(render(h(TrainingPage,{...props,day}),doc))
    const past=view('2026-12-10')
    expect(past).toContain('训练记录')
    expect(past).toContain('平板杠铃卧推')
    expect(past).toContain('补录动作')
    expect(past).not.toContain('今日计划进度')
    expect(past).not.toContain('调休换天')
    const empty=view('2026-12-09')
    expect(empty).toContain('无训练记录')
    expect(empty).not.toContain('倒蹬')
    const future=view('2026-12-15')
    expect(future).toContain('计划预览')
    expect(future).toContain('计划动作')
    expect(future).not.toContain('记一组')
    expect(future).not.toContain('day-progress')
    expect(view(DAY)).toContain('定位未完成动作')
    const changed={...doc,plans:[]}
    expect(todayPart(render(h(TrainingPage,{...props,day:'2026-12-10'}),changed))).toBe(past)
  })
  it('未来已有的历史误填仍可修改，不隐藏记录', () => {
    const doc=seeded();const profileId=doc.profiles[0].id
    const withFuture=withSet(doc,makeSet({profileId,day:'2026-12-15',movementId:'preset:bench-press',movementName:'平板杠铃卧推',mode:'total',weight:20,reps:10}))
    const html=todayPart(render(h(TrainingPage,{...props,day:'2026-12-15'}),withFuture))
    expect(html).toContain('平板杠铃卧推')
    expect(html).not.toContain('计划预览')
  })
  it('同日身体数据日期只写一次；没有记录时不画三个空格', () => {
    const doc=seeded()
    const html=render(h(DataPage,{}),doc)
    expect(html).toContain('body-shared-date')
    expect(html).not.toContain('class="body-date"')
    const empty=render(h(DataPage,{}),newDeviceDocument())
    expect(empty).toContain('还没有手动记录')
    expect(empty).not.toContain('body-cell')
  })
  it('预设运动不重复显示项目名称输入框，自定义旧记录仍可修改', () => {
    const doc=seeded();const profileId=doc.profiles[0].id
    expect(render(h(SportSheet,{ctx:{id:doc.sports[0].id},onClose:noop}),doc)).not.toContain('项目名称')
    const custom=makeSport({profileId,day:DAY,sportName:'拳击',duration:25})
    expect(render(h(SportSheet,{ctx:{id:custom.id},onClose:noop}),withSport(doc,custom))).toContain('项目名称')
  })
})
