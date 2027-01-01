import { historyTitle } from '../core/trainingTitle.js'
import { useEffect, useMemo, useRef, useState } from 'react'

import { listDate, localDate, shortDate } from '../core/date.js'
import { datedProfileRows } from '../core/dataDates.js'
import { isPendingTrainingSet } from '../core/dataProgress.js'
import { sameEntry } from '../core/entryDraft.js'
import { equipmentLabel } from '../core/equipment.js'
import { movementSeries } from '../core/growth.js'
import { comparableLoad, equipmentContextKey, loadContextLabel, loadContextOf } from '../core/loadContext.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, describeSet, isDistance, isTimed, isWeightedMode, modeLabel, movementName } from '../core/movements.js'
import { withoutRecord } from '../core/schema.js'
import { historyDays } from '../core/stats.js'
import { orderedSetOrdinals } from '../core/setReference.js'
import { groupTrainingSessions } from '../core/trainingSessionTiming.js'
import { formatClockTime, setMetaSuffix } from '../core/trainingMetricsMeta.js'
import { useStore } from '../state/StoreContext.jsx'
import { BODY_FIELDS } from './BodySheet.jsx'
import ChipGroup from './ChipGroup.jsx'
import GrowthList, { recentGrowth, growthDimensionsText } from './GrowthList.jsx'
import Icon from './Icon.jsx'
import LineChart from './LineChart.jsx'
import MascotIllustration from './MascotIllustration.jsx'
import MonthCalendar, { MonthNavigation } from './MonthCalendar.jsx'
import { Sheet } from './Sheet.jsx'
import { movementContextText, movementListLabels, displayNumber } from './recordPresentation.js'

const bodyParts = (stat) =>
  BODY_FIELDS.filter(({ key }) => Number.isFinite(stat[key])).map(({ key, label }) => [label.replace(/（.*）/, ''), stat[key]])

/** 一行身体数据：标签退成次级，只把数值加粗；六项填满时自然换行，不截断。 */
function BodyValues({ stat, compact = false }) {
  const all = bodyParts(stat)
  const core = all.filter(([label])=>["体重","体脂率","骨骼肌量"].includes(label))
  const parts = compact && core.length ? core : all
  if (!parts.length) return '未填数值'
  // 分隔点跟在上一项后面、下一项前面补一个空格：行中读作「体重 72 · 体脂率 16」，换行时点不会跑到行首。
  return <>{parts.map(([label, value], index) => (
    <span key={label}>
      {index ? ' ' : ''}
      {label} <strong>{displayNumber(value)}</strong>
      {index < parts.length - 1 ? ' ·' : ''}
    </span>
  ))}{compact && all.length>parts.length && <span className="body-more-indicator">另 {all.length-parts.length} 项</span>}</>
}

const unitOf = (label) => label.match(/（(.+)）/)?.[1] || ''

/** 重量曲线的单位跟着计重方式走：挂片按每侧、哑铃按每只，和记组弹层、进步列表的写法一致。 */
export const weightUnit = (mode) => (mode === 'plates' ? ' kg/侧' : mode === 'dumbbell' ? ' kg/只' : ' kg')

/** 选中的指标记着是谁选的：换了训练人，旧选择作废，回到默认的体重。 */
export const metricFor = (state, profileId) => (state.profileId === profileId ? state.value : 'weight')

export const chartDefaultMetric = (entry) => entry?.type === 'reps' || entry?.type === 'duration' ? 'reps' : 'weight'
export const chartAllowsWeight = (set) => Boolean(set && !isTimed(set.movementId) && isWeightedMode(set.mode))

/** 月历范围覆盖全部已有记录（包括误填的未来记录，仍可进入修改），正常情况下止于本月。 */
export function historyMonthRange(days, today) {
  const defaultMonth = (days[0]?.day || today).slice(0, 7)
  const currentMonth = today.slice(0, 7)
  const firstMonth = (days.at(-1)?.day || today).slice(0, 7)
  return {
    defaultMonth,
    minMonth: firstMonth < currentMonth ? firstMonth : currentMonth,
    maxMonth: defaultMonth > currentMonth ? defaultMonth : currentMonth,
  }
}

export const daysInMonth = (days, month) => days.filter((entry) => entry.day.slice(0, 7) === month)

export function HistoryMonthPicker({ year, month, minMonth, maxMonth, recordedMonths, onPick }) {
  return (
    <div className="history-month-grid" role="group" aria-label={`${year}年月份`}>
      {Array.from({ length: 12 }, (_, i) => {
        const value = `${year}-${String(i + 1).padStart(2, '0')}`
        const isSelected = value === month
        const marked = recordedMonths.has(value)
        return (
          <button key={value} type="button" className={isSelected ? 'history-month-option is-selected' : 'history-month-option'} disabled={value < minMonth || value > maxMonth} aria-pressed={isSelected} aria-label={`${year}年${i + 1}月${marked ? '，有训练记录' : ''}`} onClick={() => onPick(value)}>
            {i + 1}月
            {marked && <i className="history-month-dot" />}
          </button>
        )
      })}
    </div>
  )
}

/**
 * 数据页弹层：全部进步、全部身体数据、训练历史、趋势图。
 * 由 App 在轨道之外渲染：`.track` 带 transform，position: fixed 的弹层落在里面会被甩到视口外。
 */
export default function DataSheets({ layers, chart, onCloseChart, onOpenChart, onOpenSet, onOpenSport, onOpenBody }) {
  const { document, profile, commit } = useStore()
  const { close, isOpen } = layers
  // 挂载看 isMounted（关掉后还要留一小会儿播退场动画），逻辑开关仍然看 isOpen；单测的假 layers 没有 isMounted 就退回 isOpen。
  const shown = (id) => (layers.isMounted ? layers.isMounted(id) : isOpen(id))
  const bodyShown = shown('bodyDetail')
  const bodyOpen = isOpen('bodyDetail')
  const historyShown = shown('history')
  const chartShown = Boolean(chart) && shown('chart')
  const growthShown = shown('growth')
  const today = localDate()
  // 弹层关闭时不扫描对应数据；全部进步打开才计算完整详情。
  const needsSets = chartShown || growthShown || historyShown
  const datedSets = useMemo(() => needsSets ? datedProfileRows(document.sets, profile.id) : { valid: [], invalid: [] }, [needsSets, document.sets, profile.id])
  const datedSports = useMemo(() => historyShown ? datedProfileRows(document.sports, profile.id) : { valid: [], invalid: [] }, [historyShown, document.sports, profile.id])
  const sets = datedSets.valid
  const growth = useMemo(() => growthShown ? recentGrowth(sets, today) : [], [growthShown, sets, today])
  const days = useMemo(() => historyShown ? historyDays({ sets, sports: datedSports.valid }, profile.id) : [], [historyShown, sets, datedSports, profile.id])
  const invalidTrainingCount = datedSets.invalid.length + datedSports.invalid.length
  const datedBody = useMemo(() => bodyShown ? datedProfileRows(document.bodyStats, profile.id) : { valid: [], invalid: [] }, [bodyShown, document.bodyStats, profile.id])
  const bodyStats = useMemo(() => datedBody.valid.slice().sort((a, b) => b.day.localeCompare(a.day)), [datedBody])
  const currentBodyStats = useMemo(() => bodyStats.filter(stat => stat.day <= today), [bodyStats, today])
  // 选中项都记着是谁选的：换训练人后旧选择作废（指标回到体重、删除确认清掉、月历回到最近有记录的那个月）。
  const [metricState, setMetricState] = useState({ profileId: profile.id, value: 'weight' })
  const metric = metricFor(metricState, profile.id)
  const setMetric = (value) => setMetricState({ profileId: profile.id, value })
  // 从次数进步进入时默认看次数，而非残留上一个动作的重量曲线。每次打开独立记住手动切换。
  const chartSelection = `${profile.id}:${chart?.nonce ?? ''}:${chart?.set.id ?? ''}:${chart?.type ?? ''}`
  const [weightState, setWeightState] = useState({ selection: '', value: 'weight' })
  const weightMetric = weightState.selection === chartSelection ? weightState.value : chartDefaultMetric(chart)
  const setWeightMetric = (value) => setWeightState({ selection: chartSelection, value })
  const [confirmState, setConfirmState] = useState(null)
  const [deleteError, setDeleteError] = useState('')
  const confirmId = bodyOpen && confirmState?.profileId === profile.id ? confirmState.row.id : ''
  const resetDelete = () => { setConfirmState(null); setDeleteError('') }
  // Closing by system back or swipe also disarms a previous confirmation.
  useEffect(() => { resetDelete() }, [bodyOpen, profile.id])
  // 历史默认只展开最近两天；其余的天只渲染标题，点开才渲染记录——240 天一次全渲染是 8000 多个节点。
  const [openDays, setOpenDays] = useState(() => new Set(daysInMonth(days, (days[0]?.day || today).slice(0, 7)).slice(0, 2).map((entry) => entry.day)))
  const toggleDay = (day, open) =>
    setOpenDays((current) => {
      const next = new Set(current)
      if (open) next.add(day)
      else next.delete(day)
      return next
    })
  const marks = useMemo(() => Object.fromEntries(days.map(entry => [entry.day,{...entry,sets:entry.sets.filter(set=>!isPendingTrainingSet(set))}])), [days])
  const { defaultMonth, minMonth, maxMonth } = historyMonthRange(days, today)
  const [monthState, setMonthState] = useState({ profileId: profile.id, value: defaultMonth })
  const storedMonth = monthState.profileId === profile.id ? monthState.value : defaultMonth
  const month = storedMonth < minMonth ? minMonth : storedMonth > maxMonth ? maxMonth : storedMonth
  const monthDays = useMemo(() => daysInMonth(days, month), [days, month])
  const recordedMonths = useMemo(() => new Set(days.map((entry) => entry.day.slice(0, 7))), [days])
  const historyBody = useRef(null)
  const [pickerState, setPickerState] = useState(null)
  const pickerYear = pickerState?.profileId === profile.id ? pickerState.year : null
  const setPickerYear = (year) => setPickerState({ profileId: profile.id, year })
  const minYear = Number(minMonth.slice(0, 4))
  const maxYear = Number(maxMonth.slice(0, 4))
  const year = pickerYear === null ? null : Math.max(minYear, Math.min(maxYear, pickerYear))
  const resetHistoryScroll = () => { if (historyBody.current) historyBody.current.scrollTop = 0 }
  const setMonth = (value) => {
    if (value < minMonth || value > maxMonth) return
    setPickerState(null)
    if (value !== month) setOpenDays(new Set())
    setMonthState({ profileId: profile.id, value })
    resetHistoryScroll()
  }
  const openMonthPicker = () => {
    setPickerYear(Number(month.slice(0, 4)))
    resetHistoryScroll()
  }
  const closeMonthPicker = () => {
    setPickerState(null)
    resetHistoryScroll()
  }
  // 换了训练人就是另一份历史：展开状态与月历跟着回到新历史的前两天、最近有记录的那个月。
  // 关掉后保留上次浏览月份，年月选择器则不应残留到下一次打开。
  const primed = useRef('')
  useEffect(() => {
    if (!historyShown) {
      setPickerState(null)
      return
    }
    if (primed.current === profile.id) return
    primed.current = profile.id
    setOpenDays(new Set(daysInMonth(days, defaultMonth).slice(0, 2).map((entry) => entry.day)))
    setMonthState({ profileId: profile.id, value: defaultMonth })
    setPickerState(null)
    resetHistoryScroll()
  }, [historyShown, profile.id, days, defaultMonth])
  // 只滚历史自己的正文；标题与月份导航保持可达，不误滚动页面或其他弹层。
  const jumpTo = (day) => {
    toggleDay(day, true)
    window.requestAnimationFrame(() => {
      const body = historyBody.current
      const target = body?.querySelector(`.day[data-day="${day}"]`)
      if (target) body.scrollTop += target.getBoundingClientRect().top - body.getBoundingClientRect().top
    })
  }

  const metricLabel = BODY_FIELDS.find((field) => field.key === metric).label
  const latest = currentBodyStats.find((stat) => Number.isFinite(stat[metric]))
  const bodyPoints = currentBodyStats
    .filter((stat) => Number.isFinite(stat[metric]))
    .slice()
    .reverse()
    .map((stat) => ({ day: stat.day, label: listDate(stat.day, today), value: stat[metric] }))

  const timed = chart ? isTimed(chart.set.movementId) : false
  const canChartWeight = chartAllowsWeight(chart?.set)
  const chartKey = canChartWeight ? weightMetric : 'reps'
  // 只画打开这条记录的计重方式：同一动作换了计重方式就是另一条曲线（杠铃 60 kg 与哑铃 20 kg/只混画会像暴跌）。
  const chartMode = chart?.set.mode || ''
  // 从进步卡进入时先显示与卡片相同的可比口径；切换指标仍可查看普通趋势。
  const comparison = chart?.type && chartKey === chartDefaultMetric(chart)
  // Comparable load is a property of the recorded context, not of the profile or map setting.
  const unknownLoad = Boolean(chart && !comparableLoad(chart.set))
  const displayChartName = chart ? (['自定义动作','未命名动作',''].includes(movementName(chart.set.movementId, document.movements)) ? chart.set.movementName || movementName(chart.set.movementId, document.movements) : movementName(chart.set.movementId, document.movements)) : ''
  const comparisonBasis = comparison ? chart.basis ?? null : null
  const chartPoints = chartShown
    ? movementSeries(sets, { profileId: profile.id, movementId: chart.set.movementId, mode: chartMode, metric: chartKey, equipmentId: chart.set.equipmentId || '', loadContext: loadContextOf(chart.set), perSide: Boolean(chart.set.perSide), basis: comparisonBasis, eligibleOnly: Boolean(comparison), end: chart.type ? today : '', timed }).map((point) => ({
        day: point.day,
        label: listDate(point.day, today),
        value: point.value,
        unmarked: point.unmarked,
        uncertain:point.uncertain,
      }))
    : []
  const otherModeCount = chartShown
    ? sets.filter((set) => (!chart.type || set.day <= today) && canonicalMovementId(set.movementId) === canonicalMovementId(chart.set.movementId) && (set.mode !== chartMode || equipmentContextKey(set) !== equipmentContextKey(chart.set) || Boolean(set.perSide) !== Boolean(chart.set.perSide))).length
    : 0

  const removeBody = (id) => {
    if (!bodyOpen) return
    const row = bodyStats.find(item => item.id === id)
    if (!row) { resetDelete(); setDeleteError('记录已更新，请重新核对。'); return }
    if (confirmId !== id) {
      setConfirmState({ profileId: profile.id, row })
      setDeleteError('')
      return
    }
    const unchanged = sameEntry(confirmState.row, row)
    resetDelete()
    if (!unchanged) { setDeleteError('这条记录已在其他设备修改，请核对更新后的内容再删除。'); return }
    commit(withoutRecord(document, 'body', id), { expectedDocument: document, onError: setDeleteError })
  }

  return (
    <>
      {bodyShown && (
        <Sheet open={bodyOpen} onClose={() => { resetDelete(); close('bodyDetail') }} label="全部身体数据">
          <header className="sheet-head">
            <h2 className="t-head">全部身体数据</h2>
            <button type="button" className="icon-btn" onClick={() => { resetDelete(); close('bodyDetail') }} aria-label="关闭"><Icon name="close" size={18} /></button>
          </header>
          <div className="sheet-body">
            <ChipGroup scrollFirst="auto" label="身体数据类型" variant="metrics" value={metric} onPick={setMetric}
              items={BODY_FIELDS.map(({ key, label }) => ({ value: key, label: label.replace(/（.*）/, ''), shortLabel: key === 'skeletalMuscle' ? '骨骼肌' : undefined }))} />
            {latest && (
              <p className="metric-latest">
                <strong className="t-display">{displayNumber(latest[metric])}</strong><span className="unit">{unitOf(metricLabel)}</span>
                <span className="t-sub">{shortDate(latest.day)}</span>
              </p>
            )}
            {/* 最新值已经在上方用大数字写着，图上不再重复标一遍。 */}
            <LineChart points={bodyPoints} emptyText={`还没有${metricLabel}记录`} markLast={false} />
            {deleteError && <p className="error" role="alert">{deleteError}</p>}
            {bodyStats.length !== currentBodyStats.length && <p className="t-cap" role="status">未来日期记录未计入当前数值和趋势，可在下面修改。</p>}
            {datedBody.invalid.length > 0 && <p className="t-cap" role="status">有 {datedBody.invalid.length} 条日期异常记录，未计入统计；保留原始内容，可导出备份核对。</p>}
            {bodyStats.length > 0 && (
              <ul className="record-list body-history-list">
                {bodyStats.map((stat) => (
                  <li key={stat.id}>
                    <button type="button" className="record" onClick={() => onOpenBody({ id: stat.id, day: stat.day })}>
                      <span>{listDate(stat.day)}{stat.day > today && <span className="tag">未来日期</span>}</span>
                      <span className="t-sub record-values"><BodyValues stat={stat} compact /></span>
                    </button>
                    <button type="button" className={confirmId === stat.id ? 'icon-btn is-danger is-confirm' : 'icon-btn is-danger'} onClick={() => removeBody(stat.id)} aria-label={`删除 ${stat.day} 的身体数据`}>{confirmId === stat.id ? '确认' : <Icon name="trash" size={18} />}</button>
                  </li>
                ))}
              </ul>
            )}
            {datedBody.invalid.length > 0 && <ul className="record-list">
              {datedBody.invalid.map((stat, index) => <li key={`invalid-${index}`}><div className="record">
                <span>日期异常 · 不参与统计</span>
                <span className="t-sub record-values"><BodyValues stat={stat} /></span>
              </div></li>)}
            </ul>}
          </div>
        </Sheet>
      )}

      {historyShown && (
        <Sheet open={isOpen('history')} onClose={() => close('history')} label="训练历史" className={days.length ? 'history-sheet' : ''}>
          <header className="sheet-head">
            <h2 className="t-head">训练历史</h2>
            <button type="button" className="icon-btn" onClick={() => close('history')} aria-label="关闭"><Icon name="close" size={18} /></button>
          </header>
          {days.length > 0 && (
            <div className="history-month-navigation">
              {year === null ? (
                <MonthNavigation month={month} onMonth={setMonth} minMonth={minMonth} maxMonth={maxMonth} onOpenMonthPicker={openMonthPicker} />
              ) : (
                <div className="cal-head">
                  <button type="button" className="icon-btn is-quiet" aria-label="上一年" disabled={year <= minYear} onClick={() => setPickerYear(year - 1)}><Icon name="back" size={16} /></button>
                  <button type="button" className="cal-title cal-title-btn" onClick={closeMonthPicker} aria-label={`${year}年，返回月历`} aria-expanded={true}>{year}年<Icon name="chevronDown" size={14} /></button>
                  <button type="button" className="icon-btn is-quiet" aria-label="下一年" disabled={year >= maxYear} onClick={() => setPickerYear(year + 1)}><Icon name="chevron" size={16} /></button>
                </div>
              )}
            </div>
          )}
          <div className={days.length ? 'sheet-body history-sheet-body' : 'sheet-body'} ref={historyBody}>
            {invalidTrainingCount > 0 && <p className="t-cap" role="status">有 {invalidTrainingCount} 条训练记录日期异常，未计入统计；原始记录仍可导出。</p>}
            {days.length === 0 ? (
              <div className="empty-state">
                <MascotIllustration mood="empty" size={72} />
                <p>还没有训练记录</p>
              </div>
            ) : year !== null ? (
              <HistoryMonthPicker year={year} month={month} minMonth={minMonth} maxMonth={maxMonth} recordedMonths={recordedMonths} onPick={setMonth} />
            ) : (
              <>
                <MonthCalendar month={month} onMonth={setMonth} minMonth={minMonth} maxMonth={maxMonth} onPick={jumpTo} marks={marks} today={today} onlyMarked showNavigation={false} />
                <div className="history-record-heading"><span>训练记录</span><span>{monthDays.filter(entry=>entry.sports.length || entry.sets.some(set=>!isPendingTrainingSet(set))).length}天</span></div>
                {monthDays.length === 0 && <p className="empty" role="status">本月还没有训练记录</p>}
                {monthDays.map((entry) => (
                  <details className="day" key={entry.day} data-day={entry.day} open={openDays.has(entry.day)} onToggle={(event) => toggleDay(entry.day, event.currentTarget.open)}>
                    <summary>
                      <div><strong>{Number(entry.day.slice(8))}日</strong><div className="t-cap">{historyTitle(entry)}</div></div>
                      <span className="t-sub">{entry.sets.filter(set=>!isPendingTrainingSet(set)&&set.setType!=='warmup').length} 组{entry.sports.length ? ` · ${entry.sports.length} 项其他运动` : ''}</span>
                      <Icon name="chevron" size={16} />
                    </summary>
                    {openDays.has(entry.day) && (() => {
                      const labels = movementListLabels(entry.sets, document.movements)
                      const labelById = new Map(entry.sets.map((set,index)=>[set.id,labels[index]]))
                      const daySessions = groupTrainingSessions(entry.sets, { profileId: profile.id }).filter(s => s.timeQuality !== 'unknown')
                      const timedSummary = daySessions.map(s => {
                        const start = formatClockTime(s.firstAt, s.timezone)
                        const end = formatClockTime(s.lastAt, s.timezone)
                        const span = s.spanMinutes !== null && s.spanMinutes > 0 ? `记录跨度约 ${Math.round(s.spanMinutes)} 分钟` : ''
                        const gap = s.medianIntervalSec !== null ? `中位组间间隔 ${s.medianIntervalSec} 秒` : ''
                        return [start && end ? `${start}–${end}` : '', span, gap].filter(Boolean).join(' · ')
                      }).filter(Boolean)
                      return (
                      <>
                        {timedSummary.length > 0 && <p className="t-cap" style={{ padding: '4px 12px 2px' }}>{timedSummary.join(' / ')}</p>}
                        <ul className="record-list">
                        {orderedSetOrdinals(entry.sets).map(({set, ordinal}) => {
                          const item = EQUIPMENT_BY_ID[set.equipmentId]
                          const knownMovement = typeof set.movementId === 'string' && Boolean(set.movementId.trim())
                          const {name,context} = labelById.get(set.id)
                          const station = item ? equipmentLabel(item) : loadContextLabel(set)
                          const namedStation = item || loadContextOf(set).startsWith('machine:') ? station : ''
                          const score = describeSet(set,{missingAsDash:true})
                          const meta = setMetaSuffix({...set,recordSource:undefined})
                          const editLabel = `编辑 ${set.day} 第 ${ordinal} 组，${name}，${score}${namedStation ? `，${namedStation}` : ''}`
                          return (
                            <li key={set.id}>
                              <button type="button" className="record" disabled={!knownMovement} onClick={knownMovement ? () => onOpenSet({ editId: set.id, profileId: profile.id }) : undefined} aria-label={knownMovement ? editLabel : undefined}>
                                <span className="list-main"><span className="list-title">{name}</span>{context && <span className="t-cap data-context-label">{context}</span>}</span>
                                <span className="t-sub history-score">{score}{meta && <span className="t-cap history-score-meta">{meta}</span>}</span>
                              </button>
                            </li>
                          )
                        })}
                        {entry.sports.map((sport) => (
                          <li key={sport.id}>
                            <button type="button" className="record" onClick={() => onOpenSport({ id: sport.id, profileId: profile.id })} aria-label={`编辑 ${sport.day} ${sport.sportName}`}>
                              <span>{sport.sportName}</span>
                              <span className="t-sub">{[sport.duration ? `${sport.duration} 分钟` : '', sport.note].filter(Boolean).join(' · ') || '已记录'}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      </>
                      )
                    })()}
                  </details>
                ))}
              </>
            )}
          </div>
        </Sheet>
      )}

      {growthShown && (
        <Sheet open={isOpen('growth')} onClose={() => close('growth')} label="全部进步">
          <header className="sheet-head">
            <h2 className="t-head">近期进步</h2>
            <button type="button" className="icon-btn" onClick={() => close('growth')} aria-label="关闭"><Icon name="close" size={18} /></button>
          </header>
          <div className="sheet-body growth-sheet-body">
            <p className="t-sub">近 30 天</p>
            {growth.length > 0 ? (
              <>
                <GrowthList entries={growth} today={today} movements={document.movements} onOpenChart={onOpenChart} />
                <p className="t-cap growth-criteria">{growthDimensionsText(growth)}</p>
              </>
            ) : <p className="empty">还没有新纪录</p>}
          </div>
        </Sheet>
      )}

      {chartShown && (
        <Sheet open={isOpen('chart')} onClose={onCloseChart} label={`${displayChartName} 趋势`}>
          <header className="sheet-head">
            <h2 className="t-head">{displayChartName}</h2>
            <button type="button" className="icon-btn" onClick={onCloseChart} aria-label="关闭"><Icon name="close" size={18} /></button>
          </header>
          <div className="sheet-body">
            <p className="t-sub chart-context">{movementContextText(chart.set,{source:true})}</p>
            {canChartWeight && (
              <ChipGroup label="趋势指标" variant="segmented" value={chartKey} onPick={setWeightMetric}
                items={[{ value: 'weight', label: '重量' }, { value: 'reps', label: isDistance(chart.set.movementId) ? '距离' : '次数' }]} />
            )}
            <LineChart points={chartPoints} connectPoints={!unknownLoad} unit={chartKey === 'weight' ? weightUnit(chartMode) : isDistance(chart.set.movementId) ? ' 米' : timed ? ' 秒' : chart.set.perSide ? ' 次/侧' : ' 次'} emptyText="没有可画的记录" />
            {/* 图上真有空心点才解释它是什么，别在正常的图下面挂一句用不上的说明。 */}
            {chartPoints.some((point) => point.unmarked) && <p className="t-sub">{unknownLoad ? '未区分机器的记录点只供查找历史，不连接成趋势或用于进步判断。' : '空心点是未标器械的历史记录，只作参考，不参与进步对比。'}</p>}
            {chartPoints.some(point=>point.uncertain) && <p className="t-sub">待确认记录只作参考，不用于趋势或进步对比。</p>}
            {comparisonBasis !== null && <p className="t-sub">{chartKey === 'reps' ? `同重量 ${comparisonBasis}${weightUnit(chartMode)}` : `同次数 ${comparisonBasis}${chart.set.perSide ? ' 次/侧' : ' 次'}`} · 进步对比口径</p>}
            {otherModeCount > 0 && <p className="t-sub">仅显示同器械、同计重方式的记录，另有 {otherModeCount} 组未合并。</p>}
          </div>
        </Sheet>
      )}
    </>
  )
}
