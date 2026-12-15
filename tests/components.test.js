import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import App from '../src/App.jsx'
import BodySheet, { bodyError } from '../src/components/BodySheet.jsx'
import EquipmentCard from '../src/components/EquipmentCard.jsx'
import LineChart from '../src/components/LineChart.jsx'
import PickerSheet from '../src/components/PickerSheet.jsx'
import ReplaceSheet from '../src/components/ReplaceSheet.jsx'
import SetSheet, { draftError } from '../src/components/SetSheet.jsx'
import SportSheet, { sportError } from '../src/components/SportSheet.jsx'
import { addDays, localDate, weekdayNumber } from '../src/core/date.js'
import { EQUIPMENT_BY_ID } from '../src/core/movements.js'
import { makeBodyStat, makeSet, makeSport, newDeviceDocument, withBodyStat, withSet, withSport } from '../src/core/schema.js'
import { saveDocument } from '../src/core/store.js'
import DataPage from '../src/pages/DataPage.jsx'
import DataSheets from '../src/components/DataSheets.jsx'
import MapPage, { readableScale } from '../src/pages/MapPage.jsx'
import SettingsDrawer from '../src/pages/SettingsDrawer.jsx'
import TrainingPage from '../src/pages/TrainingPage.jsx'
import WeekPlanView from '../src/pages/WeekPlanView.jsx'
import { StoreProvider } from '../src/state/StoreContext.jsx'

const DAY = '2026-12-14' // 周一
const noop = () => {}
const layers = { open: noop, close: noop, isOpen: () => false }

const memoryStorage = () => {
  const map = new Map()
  return { getItem: (key) => (map.has(key) ? map.get(key) : null), setItem: (key, value) => void map.set(key, String(value)) }
}

const render = (ui, document) => {
  const storage = memoryStorage()
  if (document) saveDocument(storage, document)
  return renderToStaticMarkup(h(StoreProvider, { storage }, ui))
}

/** 一个带历史的档案：12-08 卧推 40×12；12-10 卧推 42.5×12 与 45×10；一次羽毛球；一条身体指标。 */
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

describe('全局壳', () => {
  it('首次打开是干净的「我」档案，三个主 Tab、默认自动同步与设置入口齐备', () => {
    const html = render(h(App))
    for (const text of ['训练', '地图', '数据', '设置', '今日', '周计划', '记一组', '定位', '自由加练', '记其它运动']) {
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

  it('顶栏不再有切人胶囊，设置首屏是当前训练人概览且没有重复入口', () => {
    const base = newDeviceDocument()
    const withTwo = { ...base, profiles: [...base.profiles, { id: 'p2', name: '玉' }] }
    expect(render(h(App), withTwo)).not.toContain('who-switch')
    const html = render(h(SettingsDrawer, { onClose: noop }), withTwo)
    expect(html).toContain('当前训练人')
    expect(html).toContain('共 2 人')
    // 组数只在「备份与恢复」行里写一次，档案卡不再重复
    expect(html).not.toContain('当前训练人 · 0 组')
    expect(html).not.toContain('训练人管理')
  })
})

describe('训练页', () => {
  it('今日列出周计划动作、目标与完成组数', () => {
    const html = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), seeded())
    for (const text of ['倒蹬', '坐姿腿弯举', '器械臀桥', '核心训练', '10–12次', '0/3', '0 / 12 组', '通用周计划', '选择自由加练动作']) {
      expect(html).toContain(text)
    }
    // 卡片标题已经写了「自由加练 / 其它运动」，按钮不再把同一句话再说一遍
    expect(html).toContain('选择动作</span>')
    expect(html).toContain('添加</button>')
    expect(html).not.toContain('> 记其它运动</button>')
    expect(html).not.toContain('<select')
  })

  it('每周可管理多套方案并逐日编辑', () => {
    const html = render(h(WeekPlanView), seeded())
    for (const text of ['当前生效方案', '方案管理', '周一', '周日', '编辑', '3 组 × 10–12 次']) {
      expect(html).toContain(text)
    }
    expect(html).not.toContain('<select')
  })

  it('超额完成时组数封顶并说明多练了几组，不出现「13 / 12 组」', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    // 计划日 4 个动作 × 3 组 = 12 组，全部做完，倒蹬又多做了 1 组。
    for (const [movementId, count] of [['preset:leg-press', 4], ['preset:seated-leg-curl', 3], ['equipment:eq-16', 3], ['preset:core-training', 3]]) {
      for (let index = 0; index < count; index += 1) {
        document = withSet(document, makeSet({ profileId, day: DAY, movementId, movementName: movementId, equipmentId: '', mode: 'body', weight: null, reps: 10 }))
      }
    }
    const html = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), document)
    expect(html).toContain('12 / 12 组 · 多练 1 组')
    expect(html).not.toContain('13 / 12 组')
  })

  it('今日动作行：中途换器械后，列表组序和记组弹层一样从头数', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    const legPress = (equipmentId, mode, weight) => makeSet({ profileId, day: DAY, movementId: 'preset:leg-press', movementName: '倒蹬', equipmentId, mode, weight, reps: 10 })
    document = withSet(document, legPress('eq-26', 'plates', 40))
    document = withSet(document, legPress('eq-26', 'plates', 45))
    document = withSet(document, legPress('eq-15', 'total', 30))
    const html = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), document)
    // 当前器械是最近用的那台（eq-15）；另一台上的两组各带自己的器械编码，不会和它混成两个「第 1 组」
    const other = EQUIPMENT_BY_ID['eq-26'].displayCode
    expect(html).toContain(`<span>第 1 组<span class="tag">${other}</span></span>`)
    expect(html).toContain(`<span>第 2 组<span class="tag">${other}</span></span>`)
    expect(html.match(/<span>第 1 组<\/span>/g)).toHaveLength(1)
  })

  it('计划日一个动作都没有时，不显示「0 / 0 组」和空进度条', () => {
    const base = seeded()
    const weekday = weekdayNumber(DAY)
    const document = {
      ...base,
      plans: base.plans.map((plan) => (plan.entryType === 'planScheme' ? { ...plan, days: { ...plan.days, [weekday]: { title: '空计划日', isFreeDay: false, note: '', moves: [] } } } : plan)),
    }
    const html = render(h(TrainingPage, { day: DAY, onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), document)
    expect(html).toContain('空计划日')
    expect(html).not.toContain('0 / 0 组')
    expect(html).not.toContain('day-progress')
  })

  it('翻到别的日期时，文案不再说「今天」', () => {
    const html = render(h(TrainingPage, { day: '2026-12-11', onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), seeded())
    expect(html).toContain('这天还没有记录。')
    expect(html).not.toContain('今天还没有记录。')
  })

  it('跨年的日期在标题里补上年份', () => {
    const html = render(h(TrainingPage, { day: '2025-12-20', onDay: noop, onLocate: noop, onOpenSet: noop, onOpenReplace: noop, onOpenSport: noop }), seeded())
    expect(html).toContain('2025年12月20日')
  })
})

describe('地图页', () => {
  it('竖屏示意默认画出 46 台器械（3 张训练凳按需出现）', () => {
    const html = render(h(MapPage, { focus: null, layers, onStartSet: noop, onUseAsReplacement: noop }), seeded())
    expect(html).toContain('示意图')
    expect(html).toContain('平面图')
    expect(html).toContain('楼梯口')
    expect(html).toContain('data-eq="eq-29"')
    expect(html.match(/data-eq="/g)).toHaveLength(46)
  })

  it('缩放按钮放在筛选行里，不浮在地图上（浮着会盖住最右一列器械）；只留放大 / 缩小', () => {
    const html = render(h(MapPage, { focus: null, layers, onStartSet: noop, onUseAsReplacement: noop }), seeded())
    const tools = html.slice(html.indexOf('map-tools'), html.indexOf('map-stage'))
    expect(tools).toContain('aria-label="放大"')
    expect(tools).toContain('aria-label="缩小"')
    // 缩小到底就是全览，第三个「复位」白占 44px
    expect(tools).not.toContain('aria-label="复位"')
    expect(html.slice(html.indexOf('map-stage'))).not.toContain('map-buttons')
  })

  const renderReal = () => {
    const storage = memoryStorage()
    saveDocument(storage, seeded())
    storage.setItem('easy-pro-device-v1', JSON.stringify({ mapMode: 'real' }))
    return renderToStaticMarkup(h(StoreProvider, { storage }, h(MapPage, { focus: null, layers, onStartSet: noop, onUseAsReplacement: noop })))
  }

  it('真实平面图模式内联平面图并叠加 49 个定位框', () => {
    const html = renderReal()
    expect(html).toContain('floorplan-drawing')
    expect(html.match(/data-eq="/g)).toHaveLength(49)
  })

  it('平面图全览给出「放大看细节」入口，示意图不需要', () => {
    expect(renderReal()).toContain('放大看细节')
    const portrait = render(h(MapPage, { focus: null, layers, onStartSet: noop, onUseAsReplacement: noop }), seeded())
    expect(portrait).not.toContain('放大看细节')
  })

  it('定位放大：平面图落在可读比例，示意图沿用 260 单位窗口', () => {
    const size = { width: 360, height: 553 }
    // 平面图：360 宽下一屏约 440 单位（字高 10px 以上），周边几台器械还在画面里
    expect(readableScale('real', size, 0.188, 2.5)).toBeCloseTo(360 / 440, 3)
    // 视口太窄时不低于全览比例
    expect(readableScale('real', { width: 100, height: 553 }, 0.4, 2.5)).toBe(0.4)
    // 示意图：一屏 260 单位宽，且不超过上限
    expect(readableScale('portrait', size, 0.923, 5.5)).toBeCloseTo(360 / 260, 3)
    expect(readableScale('portrait', size, 0.923, 1)).toBe(1)
  })
})

describe('数据页', () => {
  it('展示坚持度、近期进步、身体指标与训练历史', () => {
    const html = render(h(DataPage, { layers, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), seeded())
    expect(html).toContain('本周训练')
    // 累计行：数字加粗提亮，单位与说明留在灰字里
    expect(html).toContain('累计 <strong>1</strong> 周 · <strong>2</strong> 天 · <strong>3</strong> 组 · 其它运动 <strong>1</strong> 项')
    expect(html).toContain('+2.5 kg')
    expect(html).toContain('>70</strong>')
    expect(html).toContain('全部身体指标')
    expect(html).toContain('训练历史')
    // 三个弹层由 DataSheets 在轨道外渲染，首屏本身不再带任何 fixed 弹层
    expect(html).not.toContain('sheet-backdrop')
  })

  it('近期进步：今天刷新的纪录写「今天」，不再挂吉祥物头像', () => {
    let document = newDeviceDocument()
    const profileId = document.profiles[0].id
    const today = localDate()
    const bench = (day, weight) => makeSet({ profileId, day, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight, reps: 12 })
    document = withSet(document, bench(addDays(today, -3), 40))
    document = withSet(document, bench(today, 42.5))
    const html = render(h(DataPage, { onOpenBody: noop, onOpenBodyDetail: noop, onOpenHistory: noop, onOpenChart: noop }), document)
    expect(html).toContain('<span class="t-sub is-today">今天</span>')
    expect(html).not.toContain('mascot')
  })

  it('身体指标记录行：标签退为次级，只把数值加粗', () => {
    const openAll = { open: noop, close: noop, isOpen: () => true }
    const html = render(h(DataSheets, { layers: openAll, chart: null, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), seeded())
    expect(html).toContain('体重 <strong>70</strong>')
    expect(html).toContain('体脂率 <strong>15</strong>')
  })

  it('数据弹层渲染在轨道之外', () => {
    const openAll = { open: noop, close: noop, isOpen: () => true }
    const html = render(h(DataSheets, { layers: openAll, chart: { set: { id: 's1', movementId: 'preset:bench-press', day: '2026-12-10' } }, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), seeded())
    expect(html).toContain('全部身体指标')
    expect(html).toContain('训练历史')
    expect(html).not.toContain('class="track"')
  })

  it('训练历史与身体指标的日期用中文写法：今年不带年份，跨年补上', () => {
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

  it('训练历史：默认只渲染最近两天的记录，行内带器械编码', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    document = withSet(document, makeSet({ profileId, day: '2026-12-09', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight: 40, reps: 12 }))
    const openAll = { open: noop, close: noop, isOpen: () => true }
    const html = render(h(DataSheets, { layers: openAll, chart: null, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), document)
    const history = html.slice(html.indexOf('训练历史'))
    // 三天：12-10（2 组 + 1 项运动）、12-09（1 组）展开；12-08 只留标题，不渲染它的 3 组
    expect(history).toContain('12月8日')
    expect(history.match(/class="record"/g)).toHaveLength(4)
    expect(history).toContain('<span class="tag">F01</span>')
  })

  it('趋势图只画打开那条记录的计重方式，并说明其余的没画', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    document = withSet(document, makeSet({ profileId, day: '2026-12-12', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-28', mode: 'plates', weight: 20, reps: 12 }))
    const openAll = { open: noop, close: noop, isOpen: () => true }
    const chart = { set: { id: 's1', movementId: 'preset:bench-press', mode: 'total', day: '2026-12-10' } }
    const html = render(h(DataSheets, { layers: openAll, chart, onCloseChart: noop, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), document)
    expect(html).toContain('只画了计重方式为「重量」的记录，另有 1 组没画')
  })

  it('近期进步默认只列最近 5 条，其余折叠', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    for (const [index, movementId] of ['preset:lat-pulldown', 'preset:leg-press', 'preset:pec-deck-fly', 'preset:barbell-curl', 'preset:seated-leg-curl'].entries()) {
      document = withSet(document, makeSet({ profileId, day: '2026-12-01', movementId, movementName: movementId, equipmentId: 'eq-29', mode: 'total', weight: 40, reps: 12 }))
      document = withSet(document, makeSet({ profileId, day: '2026-12-14', movementId, movementName: movementId, equipmentId: 'eq-29', mode: 'total', weight: 40 + (index + 1) * 2.5, reps: 12 }))
    }
    const html = render(h(DataPage, { onOpenBody: noop, onOpenBodyDetail: noop, onOpenHistory: noop, onOpenChart: noop }), document)
    expect(html).toContain('展开全部 6 条')
    expect(html.match(/class="record"/g)).toHaveLength(5)
  })

  it('数据页空状态：不重复说「0 周 0 天 0 组」，空文案不与标题里的「近 30 天」重复', () => {
    const html = render(h(DataPage, { layers, onOpenSet: noop, onOpenSport: noop, onOpenBody: noop }), newDeviceDocument())
    expect(html).toContain('还没有新纪录')
    expect(html).not.toContain('近 30 天还没有新纪录')
    expect(html).not.toContain('累计 0 周')
  })
})

describe('弹层', () => {
  it('记组：今天第 1 组对齐上次第 1 组并预填', () => {
    const html = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, onClose: noop, onReplace: noop }), seeded())
    expect(html).toContain('平板杠铃卧推 · 第 1 组')
    expect(html).toContain('上次：42.5 kg × 12 次（12/10）')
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
    expect(html).toContain('平板杠铃卧推 · 第 2 组')
    expect(html).toContain('上次：45 kg × 10 次（12/10）')
  })

  it('记组：没有同条件记录时，给出别的器械上最近的一组做一键沿用', () => {
    // 卧推只在 eq-29 上练过；现在在 eq-28 上记，没有可对齐的记录
    const html = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-28', day: DAY }, onClose: noop, onReplace: noop }), seeded())
    expect(html).toContain('上次没有同条件记录')
    expect(html).toContain('沿用 12月10日 其它器械：45 kg × 10 次')
    expect(html).not.toContain('未标器械旧记录参考')
  })

  it('记组：有同条件记录时不给沿用', () => {
    const html = render(h(SetSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', day: DAY }, onClose: noop, onReplace: noop }), seeded())
    expect(html).toContain('上次：42.5 kg × 12 次（12/10）')
    expect(html).not.toContain('沿用')
  })

  it('记组：修改已有的一组', () => {
    const document = seeded()
    const html = render(h(SetSheet, { ctx: { editId: document.sets[2].id }, onClose: noop, onReplace: noop }), document)
    expect(html).toContain('平板杠铃卧推 · 第 2 组')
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
    expect(html).toContain('平板杠铃卧推 · 第 1 组')
    expect(html).toContain('上次：42.5 kg × 12 次（12/10）')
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

  it('换器械：候选带编码与原因', () => {
    const html = render(h(ReplaceSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', mode: 'total' }, onClose: noop, onPick: noop }), seeded())
    expect(html).toContain('换器械')
    expect(html).toContain('同动作')
    expect(html).toContain('当前：')
    expect(html).not.toContain('<span class="code">F01</span>')
  })

  it('换器械：位置只写编码没说清的地图方位，不再重复「X 区」', () => {
    const html = render(h(ReplaceSheet, { ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', mode: 'total' }, onClose: noop, onPick: noop }), seeded())
    // 编码首字母已经是分区（A09 = A 区），只有同名的三台坐姿推胸机才补一句方位
    expect(html).toContain('同部位 · 地图左侧')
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

  it('其它运动：8 种预设', () => {
    const html = render(h(SportSheet, { ctx: { day: DAY }, onClose: noop }), seeded())
    for (const name of ['羽毛球', '网球', '普拉提', '跑步', '游泳', '瑜伽', '骑行', '爬坡']) expect(html).toContain(name)
  })

  it('其它运动：名称必填，时长不能为负', () => {
    expect(sportError('', 30)).toBe('请填写运动名称')
    expect(sportError('   ', null)).toBe('请填写运动名称')
    expect(sportError('羽毛球', -45)).toBe('时长不能小于 0')
    expect(sportError('羽毛球', null)).toBe('')
    expect(sportError('羽毛球', 0)).toBe('')
  })

  it('身体指标：6 个手动字段', () => {
    const html = render(h(BodySheet, { ctx: { day: DAY }, onClose: noop }), seeded())
    for (const label of ['体重（kg）', '体脂率（%）', '骨骼肌量（kg）', '胸围（cm）', '腰围（cm）', '臀围（cm）']) expect(html).toContain(label)
  })

  it('身体指标：按日期载入那天已有的数值；全空与负数都不放行', () => {
    const html = render(h(BodySheet, { ctx: { day: '2026-12-10' }, onClose: noop }), seeded())
    expect(html).toContain('修改身体指标')
    expect(html).toContain('value="70"')
    const empty = { weight: '', bodyFat: '', skeletalMuscle: '', chest: '', waist: '', hips: '' }
    expect(bodyError(empty)).toBe('请至少填写一项')
    expect(bodyError({ ...empty, weight: '-70' })).toBe('数值不能小于 0')
    expect(bodyError({ ...empty, weight: '70' })).toBe('')
    expect(bodyError({ ...empty, weight: '0' })).toBe('')
  })

  it('器械详情卡：编码、要点、上次记录与开始记组', () => {
    const html = render(h(EquipmentCard, { item: EQUIPMENT_BY_ID['eq-29'], pendingMoveId: '', onClose: noop, onStartSet: noop, onUseAsReplacement: noop }), seeded())
    expect(html).toContain('F01')
    expect(html).toContain('开始记组 · 平板杠铃卧推')
    expect(html).toContain('上次 12月10日：平板杠铃卧推 45 kg × 10 次')
    expect(html).toContain('检查安全杠高度')
  })

  it('器械详情卡：位置只补地图方位，不再重复编码里的分区', () => {
    const html = render(h(EquipmentCard, { item: EQUIPMENT_BY_ID['eq-43'], pendingMoveId: '', onClose: noop, onStartSet: noop, onUseAsReplacement: noop }), seeded())
    expect(html).toContain('A09')
    expect(html).toContain('地图左侧')
    expect(html).not.toContain('A 区')
  })

  it('器械详情卡：多动作器械按最近练过排序，主按钮钉在底部，其余动作只写名字', () => {
    let document = seeded()
    const profileId = document.profiles[0].id
    document = withSet(document, makeSet({ profileId, day: '2026-12-12', movementId: 'preset:dumbbell-curl', movementName: '哑铃弯举', equipmentId: 'eq-31', mode: 'dumbbell', weight: 12, reps: 10 }))
    const html = render(h(EquipmentCard, { item: EQUIPMENT_BY_ID['eq-31'], pendingMoveId: '', onClose: noop, onStartSet: noop, onUseAsReplacement: noop }), document)
    // 主按钮在卡片底部（eq-card-foot），其余 9 个动作是只写动作名的小胶囊
    const foot = html.slice(html.indexOf('eq-card-foot'))
    expect(foot).toContain('class="btn btn-primary">开始记组 · 哑铃弯举</button>')
    const chips = [...html.matchAll(/class="btn btn-sm btn-ghost"[^>]*>([^<]+)</g)].map((match) => match[1])
    expect(chips).toHaveLength(9)
    expect(chips).not.toContain('哑铃弯举')
    expect(html.match(/开始记组 · /g)).toHaveLength(10)
    // 要点换成主动作自己的（哑铃弯举），不再是器械第一个动作（坐姿哑铃推肩）的
    expect(html).toContain('保持上臂稳定，弯肘提起再控制下降。')
    expect(html).not.toContain('调稳靠背，脚踩地')
  })
})

describe('设置抽屉与折线图', () => {
  it('档案、备份、自动云同步、主题与版本', () => {
    const html = render(h(SettingsDrawer, { onClose: noop }), seeded())
    for (const text of ['设置', '当前训练人', '数据与同步', '外观', '备份与恢复', '关于 Easy Pro', 'v1.0.3']) {
      expect(html).toContain(text)
    }
    // 状态摘要的着色类必须来自真实的 sync.status，不能是拼错的 is-undefined。
    expect(html).not.toContain('is-undefined')
  })

  it('停用云同步时显示本机模式并可一键恢复', () => {
    const storage = memoryStorage()
    saveDocument(storage, seeded())
    storage.setItem('easy-pro-cloud-v1', JSON.stringify({ offline: true }))
    const html = renderToStaticMarkup(h(StoreProvider, { storage }, h(SettingsDrawer, { onClose: noop })))
    expect(html).toContain('本机模式')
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
