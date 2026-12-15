import { useEffect, useMemo, useRef, useState } from 'react'

import { listDate, localDate, shortDate } from '../core/date.js'
import { movementSeries } from '../core/growth.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, describeSet, isTimed, modeLabel, movementName } from '../core/movements.js'
import { withoutRecord } from '../core/schema.js'
import { historyDays } from '../core/stats.js'
import { useStore } from '../state/StoreContext.jsx'
import { BODY_FIELDS } from './BodySheet.jsx'
import Icon from './Icon.jsx'
import LineChart from './LineChart.jsx'
import MascotIllustration from './MascotIllustration.jsx'
import { Sheet } from './Sheet.jsx'

const bodyParts = (stat) =>
  BODY_FIELDS.filter(({ key }) => Number.isFinite(stat[key])).map(({ key, label }) => [label.replace(/（.*）/, ''), stat[key]])

/** 一行身体指标：标签退成次级，只把数值加粗；六项填满时自然换行，不截断。 */
function BodyValues({ stat }) {
  const parts = bodyParts(stat)
  if (!parts.length) return '未填数值'
  // 分隔点跟在上一项后面、下一项前面补一个空格：行中读作「体重 72 · 体脂率 16」，换行时点不会跑到行首。
  return parts.map(([label, value], index) => (
    <span key={label}>
      {index ? ' ' : ''}
      {label} <strong>{value}</strong>
      {index < parts.length - 1 ? ' ·' : ''}
    </span>
  ))
}

const unitOf = (label) => label.match(/（(.+)）/)?.[1] || ''

/** 重量曲线的单位跟着计重方式走：挂片按每侧、哑铃按每只，和记组弹层、进步列表的写法一致。 */
export const weightUnit = (mode) => (mode === 'plates' ? ' kg/侧' : mode === 'dumbbell' ? ' kg/只' : ' kg')

/** 选中的指标记着是谁选的：换了训练人，旧选择作废，回到默认的体重。 */
export const metricFor = (state, profileId) => (state.profileId === profileId ? state.value : 'weight')

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

/** 某个月的日历格（周一起始）：前面补空格，后面是 'YYYY-MM-DD'。 */
export function monthCells(month) {
  const [year, m] = month.split('-').map(Number)
  const leading = (new Date(year, m - 1, 1).getDay() + 6) % 7
  const total = new Date(year, m, 0).getDate()
  const cells = Array.from({ length: leading }, () => '')
  for (let day = 1; day <= total; day += 1) cells.push(`${month}-${String(day).padStart(2, '0')}`)
  return cells
}

export function shiftMonth(month, delta) {
  const [year, m] = month.split('-').map(Number)
  const date = new Date(year, m - 1 + delta, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

const monthLabel = (month) => {
  const [year, m] = month.split('-')
  return `${year}年${Number(m)}月`
}

/**
 * 数据页的三个弹层：全部身体指标、训练历史、趋势图。
 * 由 App 在轨道之外渲染：`.track` 带 transform，position: fixed 的弹层落在里面会被甩到视口外。
 */
export default function DataSheets({ layers, chart, onCloseChart, onOpenSet, onOpenSport, onOpenBody }) {
  const { document, profile, commit } = useStore()
  const { close, isOpen } = layers
  // 挂载看 isMounted（关掉后还要留一小会儿播退场动画），逻辑开关仍然看 isOpen；单测的假 layers 没有 isMounted 就退回 isOpen。
  const shown = (id) => (layers.isMounted ? layers.isMounted(id) : isOpen(id))
  const bodyShown = shown('bodyDetail')
  const historyShown = shown('history')
  const chartShown = Boolean(chart) && shown('chart')
  // 三个弹层都没打开时不算这些：历史要扫全部记录、身体指标要排序，没开时纯白算。
  const sets = useMemo(() => (chartShown ? document.sets.filter((set) => set.profileId === profile.id) : []), [chartShown, document.sets, profile.id])
  const days = useMemo(() => (historyShown ? historyDays(document, profile.id) : []), [historyShown, document, profile.id])
  const bodyStats = useMemo(
    () => (bodyShown ? document.bodyStats.filter((stat) => stat.profileId === profile.id).sort((a, b) => b.day.localeCompare(a.day)) : []),
    [bodyShown, document.bodyStats, profile.id],
  )
  // 选中项都记着是谁选的：换训练人后旧选择作废（指标回到体重、删除确认清掉、月历回到最近有记录的那个月）。
  const [metricState, setMetricState] = useState({ profileId: profile.id, value: 'weight' })
  const metric = metricFor(metricState, profile.id)
  const setMetric = (value) => setMetricState({ profileId: profile.id, value })
  const [weightState, setWeightState] = useState({ profileId: profile.id, value: 'weight' })
  const weightMetric = metricFor(weightState, profile.id)
  const setWeightMetric = (value) => setWeightState({ profileId: profile.id, value })
  const [confirmState, setConfirmState] = useState({ profileId: profile.id, id: '' })
  const confirmId = confirmState.profileId === profile.id ? confirmState.id : ''
  const setConfirmId = (id) => setConfirmState({ profileId: profile.id, id })
  // 历史默认只展开最近两天；其余的天只渲染标题，点开才渲染记录——240 天一次全渲染是 8000 多个节点。
  const [openDays, setOpenDays] = useState(() => new Set(days.slice(0, 2).map((entry) => entry.day)))
  const toggleDay = (day, open) =>
    setOpenDays((current) => {
      const next = new Set(current)
      if (open) next.add(day)
      else next.delete(day)
      return next
    })
  const dayIndex = useMemo(() => new Map(days.map((entry) => [entry.day, entry])), [days])
  const today = localDate()
  const defaultMonth = (days[0]?.day || today).slice(0, 7)
  const [monthState, setMonthState] = useState({ profileId: profile.id, value: defaultMonth })
  const month = monthState.profileId === profile.id ? monthState.value : defaultMonth
  const setMonth = (value) => setMonthState({ profileId: profile.id, value })
  // 换了训练人就是另一份历史：展开状态与月历跟着回到新历史的前两天、最近有记录的那个月。
  // 弹层关着的时候 days 是空的，所以只在「这个人第一次打开历史」时初始化，不能拿空数组把展开状态清掉。
  const primed = useRef('')
  useEffect(() => {
    if (!historyShown || primed.current === profile.id) return
    primed.current = profile.id
    setOpenDays(new Set(days.slice(0, 2).map((entry) => entry.day)))
    setMonthState({ profileId: profile.id, value: defaultMonth })
  }, [historyShown, profile.id, days, defaultMonth])
  // 点月历上的某一天：展开它并滚过去。记录是点开才渲染的，等这一帧渲染完再滚。
  const jumpTo = (day) => {
    toggleDay(day, true)
    window.requestAnimationFrame(() => window.document.querySelector(`.day[data-day="${day}"]`)?.scrollIntoView({ block: 'start' }))
  }

  const metricLabel = BODY_FIELDS.find((field) => field.key === metric).label
  const latest = bodyStats.find((stat) => Number.isFinite(stat[metric]))
  const bodyPoints = bodyStats
    .filter((stat) => Number.isFinite(stat[metric]))
    .slice()
    .reverse()
    .map((stat) => ({ label: shortDate(stat.day), value: stat[metric] }))

  const timed = chart ? isTimed(chart.set.movementId) : false
  const chartKey = timed ? 'reps' : weightMetric
  // 只画打开这条记录的计重方式：同一动作换了计重方式就是另一条曲线（杠铃 60 kg 与哑铃 20 kg/只混画会像暴跌）。
  const chartMode = chart?.set.mode || ''
  const chartPoints = chart
    ? movementSeries(sets, { profileId: profile.id, movementId: chart.set.movementId, mode: chartMode, metric: chartKey }).map((point) => ({
        label: shortDate(point.day),
        value: point.value,
        unmarked: point.unmarked,
      }))
    : []
  const otherModeCount = chart
    ? sets.filter((set) => canonicalMovementId(set.movementId) === canonicalMovementId(chart.set.movementId) && chartMode && set.mode !== chartMode).length
    : 0

  const removeBody = (id) => {
    if (confirmId !== id) {
      setConfirmId(id)
      return
    }
    setConfirmId('')
    commit(withoutRecord(document, 'body', id))
  }

  return (
    <>
      {bodyShown && (
        <Sheet open={isOpen('bodyDetail')} onClose={() => close('bodyDetail')} label="全部身体指标">
          <header className="sheet-head">
            <h2 className="t-head">全部身体指标</h2>
            <button type="button" className="icon-btn" onClick={() => close('bodyDetail')} aria-label="关闭"><Icon name="close" size={18} /></button>
          </header>
          <div className="sheet-body">
            <div className="chips">
              {BODY_FIELDS.map((field) => (
                <button key={field.key} type="button" className={metric === field.key ? 'chip is-active' : 'chip'} onClick={() => setMetric(field.key)}>{field.label.replace(/（.*）/, '')}</button>
              ))}
            </div>
            {latest && (
              <p className="metric-latest">
                <strong className="t-display">{latest[metric]}</strong><span className="unit">{unitOf(metricLabel)}</span>
                <span className="t-sub">{shortDate(latest.day)}</span>
              </p>
            )}
            {/* 最新值已经在上方用大数字写着，图上不再重复标一遍。 */}
            <LineChart points={bodyPoints} emptyText={`还没有${metricLabel}记录`} markLast={false} />
            {bodyStats.length > 0 && (
              <ul className="record-list">
                {bodyStats.map((stat) => (
                  <li key={stat.id}>
                    <button type="button" className="record" onClick={() => onOpenBody({ id: stat.id, day: stat.day })}>
                      <span>{listDate(stat.day)}</span>
                      <span className="t-sub record-values"><BodyValues stat={stat} /></span>
                    </button>
                    <button type="button" className={confirmId === stat.id ? 'icon-btn is-danger is-confirm' : 'icon-btn is-danger'} onClick={() => removeBody(stat.id)} aria-label={`删除 ${stat.day} 的身体指标`}>{confirmId === stat.id ? '确认' : <Icon name="close" size={18} />}</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Sheet>
      )}

      {historyShown && (
        <Sheet open={isOpen('history')} onClose={() => close('history')} label="训练历史">
          <header className="sheet-head">
            <h2 className="t-head">训练历史</h2>
            <button type="button" className="icon-btn" onClick={() => close('history')} aria-label="关闭"><Icon name="close" size={18} /></button>
          </header>
          <div className="sheet-body">
            {days.length === 0 ? (
              <div className="empty-state">
                <MascotIllustration mood="empty" size={72} />
                <p>还没有训练记录</p>
              </div>
            ) : (
              <>
                <div className="cal" role="group" aria-label="打卡月历">
                  <div className="cal-head">
                    <button type="button" className="icon-btn is-quiet" aria-label="上个月" onClick={() => setMonth(shiftMonth(month, -1))}><Icon name="back" size={16} /></button>
                    <strong className="cal-title">{monthLabel(month)}</strong>
                    <button type="button" className="icon-btn is-quiet" aria-label="下个月" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(shiftMonth(month, 1))}><Icon name="chevron" size={16} /></button>
                  </div>
                  <div className="cal-grid">
                    {WEEKDAYS.map((name) => <span key={name} className="cal-weekday">{name}</span>)}
                    {monthCells(month).map((day, index) => {
                      if (!day) return <span key={`blank-${index}`} className="cal-cell" />
                      const entry = dayIndex.get(day)
                      const kind = entry ? (entry.sets.length ? 'sets' : 'sports') : ''
                      const isToday = day === today
                      if (!kind) return <span key={day} className={isToday ? 'cal-cell is-today' : 'cal-cell'}>{Number(day.slice(8))}</span>
                      return (
                        <button key={day} type="button" className={`cal-cell is-${kind}${isToday ? ' is-today' : ''}`} onClick={() => jumpTo(day)} aria-label={`${listDate(day)}，${entry.sets.length ? `力量训练 ${entry.sets.length} 组` : '只有其它运动'}`}>
                          {Number(day.slice(8))}
                          <i className="cal-dot" />
                        </button>
                      )
                    })}
                  </div>
                </div>
                {days.map((entry) => (
                  <details className="day" key={entry.day} data-day={entry.day} open={openDays.has(entry.day)} onToggle={(event) => toggleDay(entry.day, event.currentTarget.open)}>
                    <summary>
                      <Icon name="chevron" size={16} />
                      <strong>{listDate(entry.day)}</strong>
                      <span className="t-sub">{entry.sets.length} 组{entry.sports.length ? ` · ${entry.sports.length} 项其它运动` : ''}</span>
                    </summary>
                    {openDays.has(entry.day) && (
                      <ul className="record-list">
                        {entry.sets.map((set) => {
                          const item = EQUIPMENT_BY_ID[set.equipmentId]
                          return (
                            <li key={set.id}>
                              <button type="button" className="record" onClick={() => onOpenSet({ editId: set.id })}>
                                {/* 带上器械编码：同一个动作在两台器械上练过，行长得一模一样就分不出是哪台。 */}
                                <span>{movementName(set.movementId, document.movements)}{item && <span className="tag">{item.displayCode}</span>}</span>
                                <span className="t-sub">{describeSet(set)}</span>
                              </button>
                            </li>
                          )
                        })}
                        {entry.sports.map((sport) => (
                          <li key={sport.id}>
                            <button type="button" className="record" onClick={() => onOpenSport({ id: sport.id })}>
                              <span>{sport.sportName}</span>
                              <span className="t-sub">{[sport.duration ? `${sport.duration} 分钟` : '', sport.note].filter(Boolean).join(' · ') || '已记录'}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </details>
                ))}
              </>
            )}
          </div>
        </Sheet>
      )}

      {chartShown && (
        <Sheet open={isOpen('chart')} onClose={onCloseChart} label={`${movementName(chart.set.movementId, document.movements)} 趋势`}>
          <header className="sheet-head">
            <h2 className="t-head">{movementName(chart.set.movementId, document.movements)}</h2>
            <button type="button" className="icon-btn" onClick={onCloseChart} aria-label="关闭"><Icon name="close" size={18} /></button>
          </header>
          <div className="sheet-body">
            {!timed && (
              <div className="segmented">
                <button type="button" className={chartKey === 'weight' ? 'is-active' : ''} onClick={() => setWeightMetric('weight')}>重量</button>
                <button type="button" className={chartKey === 'reps' ? 'is-active' : ''} onClick={() => setWeightMetric('reps')}>次数</button>
              </div>
            )}
            <LineChart points={chartPoints} unit={chartKey === 'weight' ? weightUnit(chartMode) : timed ? ' 秒' : ' 次'} emptyText="没有可画的记录" />
            {/* 图上真有空心点才解释它是什么，别在正常的图下面挂一句用不上的说明。 */}
            {chartPoints.some((point) => point.unmarked) && <p className="t-sub">空心点是未标器械的历史记录，只作参考，不参与进步对比。</p>}
            {otherModeCount > 0 && <p className="t-sub">只画了计重方式为「{modeLabel(chartMode)}」的记录，另有 {otherModeCount} 组没画。</p>}
          </div>
        </Sheet>
      )}
    </>
  )
}
