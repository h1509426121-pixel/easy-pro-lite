import { useMemo, useState } from 'react'

import { BODY_FIELDS } from '../components/BodySheet.jsx'
import Icon from '../components/Icon.jsx'
import LineChart from '../components/LineChart.jsx'
import { addDays, localDate, shortDate } from '../core/date.js'
import { growthSummary, movementSeries } from '../core/growth.js'
import { describeSet, isTimed, movementName } from '../core/movements.js'
import { withoutRecord } from '../core/schema.js'
import { historyDays, totalStats, weekStats } from '../core/stats.js'
import { useKeyboardInset } from '../hooks/useKeyboardInset.js'
import { useStore } from '../state/StoreContext.jsx'

const bodyText = (stat) =>
  BODY_FIELDS.filter(({ key }) => Number.isFinite(stat[key]))
    .map(({ key, label }) => `${label.replace(/（.*）/, '')} ${stat[key]}`)
    .join(' · ')

/** 「数据」页：坚持度总览、近期进步（可点开折线图）、训练历史、身体指标。 */
export default function DataPage({ layers, onOpenSet, onOpenSport, onOpenBody }) {
  const { document, profile, commit } = useStore()
  const { open, close, isOpen } = layers
  const inset = useKeyboardInset()
  const today = localDate()
  const sets = useMemo(() => document.sets.filter((set) => set.profileId === profile.id), [document.sets, profile.id])
  const week = weekStats(document, profile.id, today)
  const total = totalStats(document, profile.id)
  const growth = useMemo(
    () => growthSummary(sets, { start: addDays(today, -29), end: today, isTimed: (set) => isTimed(set.movementId) }),
    [sets, today],
  )
  const days = useMemo(() => historyDays(document, profile.id), [document, profile.id])
  const bodyStats = useMemo(
    () => document.bodyStats.filter((stat) => stat.profileId === profile.id).sort((a, b) => b.day.localeCompare(a.day)),
    [document.bodyStats, profile.id],
  )
  const [chart, setChart] = useState(null)
  const [chartMetric, setChartMetric] = useState('weight')
  const [metric, setMetric] = useState('weight')
  const [confirmId, setConfirmId] = useState('')

  const openChart = (entry) => {
    setChart({ movementId: entry.set.movementId, name: movementName(entry.set.movementId, document.movements), timed: isTimed(entry.set.movementId) })
    setChartMetric(isTimed(entry.set.movementId) ? 'reps' : 'weight')
    open('chart')
  }

  const chartPoints = chart
    ? movementSeries(sets, { profileId: profile.id, movementId: chart.movementId, metric: chartMetric }).map((point) => ({
        label: shortDate(point.day),
        value: point.value,
        unmarked: point.unmarked,
      }))
    : []
  const bodyPoints = bodyStats
    .filter((stat) => Number.isFinite(stat[metric]))
    .slice()
    .reverse()
    .map((stat) => ({ label: shortDate(stat.day), value: stat[metric] }))
  const metricLabel = BODY_FIELDS.find((field) => field.key === metric).label

  const removeBody = (id) => {
    if (confirmId !== id) {
      setConfirmId(id)
      return
    }
    setConfirmId('')
    commit(withoutRecord(document, 'body', id))
  }

  return (
    <div className="page-inner stack">
      <section className="card">
        <h3>坚持度</h3>
        <div className="stat-grid">
          <div><strong>{week.days}</strong><span>本周训练天数</span></div>
          <div><strong>{week.sets}</strong><span>本周组数</span></div>
          <div><strong>{total.weeks}</strong><span>累计训练周数</span></div>
          <div><strong>{total.days}</strong><span>累计训练天数</span></div>
          <div><strong>{total.sets}</strong><span>累计组数</span></div>
        </div>
        {total.sports > 0 && <p className="muted">本周另有 {week.sports} 项其它运动，累计 {total.sports} 项。</p>}
      </section>

      <section className="card">
        <h3>近期进步（近 30 天）</h3>
        {growth.length === 0 ? (
          <p className="muted">近 30 天还没有同条件的新纪录。</p>
        ) : (
          <ul className="record-list">
            {growth.map((entry) => (
              <li key={`${entry.set.id}-${entry.type}`}>
                <button type="button" className="record" onClick={() => openChart(entry)}>
                  <span>{movementName(entry.set.movementId, document.movements)}</span>
                  <span className="muted">{entry.message} · {shortDate(entry.set.day)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h3>身体指标</h3>
          <button type="button" className="btn btn-ghost" onClick={() => onOpenBody({ day: today })}><Icon name="plus" size={16} /> 记录</button>
        </div>
        <div className="chips">
          {BODY_FIELDS.map((field) => (
            <button key={field.key} type="button" className={metric === field.key ? 'chip is-active' : 'chip'} onClick={() => setMetric(field.key)}>{field.label.replace(/（.*）/, '')}</button>
          ))}
        </div>
        <LineChart points={bodyPoints} emptyText={`还没有${metricLabel}记录`} />
        {bodyStats.length > 0 && (
          <ul className="record-list">
            {bodyStats.map((stat) => (
              <li key={stat.id}>
                <button type="button" className="record" onClick={() => onOpenBody({ id: stat.id })}>
                  <span>{stat.day}</span>
                  <span className="muted">{bodyText(stat) || '未填数值'}</span>
                </button>
                <button type="button" className={confirmId === stat.id ? 'icon-btn is-danger' : 'icon-btn'} onClick={() => removeBody(stat.id)} aria-label={`删除 ${stat.day} 的身体指标`}>{confirmId === stat.id ? '确认' : <Icon name="close" size={18} />}</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h3>训练历史</h3>
        {days.length === 0 ? (
          <p className="muted">还没有训练记录。</p>
        ) : (
          days.map((entry, index) => (
            <details className="day" key={entry.day} open={index < 2}>
              <summary>
                <Icon name="chevron" size={16} />
                <strong>{entry.day}</strong>
                <span className="muted">{entry.sets.length} 组{entry.sports.length ? ` · ${entry.sports.length} 项其它运动` : ''}</span>
              </summary>
              <ul className="record-list">
                {entry.sets.map((set) => (
                  <li key={set.id}>
                    <button type="button" className="record" onClick={() => onOpenSet({ editId: set.id })}>
                      <span>{movementName(set.movementId, document.movements)}</span>
                      <span className="muted">{describeSet(set)}</span>
                    </button>
                  </li>
                ))}
                {entry.sports.map((sport) => (
                  <li key={sport.id}>
                    <button type="button" className="record" onClick={() => onOpenSport({ id: sport.id })}>
                      <span>{sport.sportName}</span>
                      <span className="muted">{[sport.duration ? `${sport.duration} 分钟` : '', sport.note].filter(Boolean).join(' · ') || '已记录'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          ))
        )}
      </section>

      {chart && isOpen('chart') && (
        <div className="sheet-backdrop">
          <section className="sheet" style={{ '--kb': `${inset}px` }} role="dialog" aria-modal="true" aria-label={`${chart.name} 趋势`}>
            <header className="sheet-head">
              <h2>{chart.name}</h2>
              <button type="button" className="icon-btn" onClick={() => close('chart')} aria-label="关闭"><Icon name="close" size={18} /></button>
            </header>
            <div className="sheet-body">
              {!chart.timed && (
                <div className="segmented">
                  <button type="button" className={chartMetric === 'weight' ? 'is-active' : ''} onClick={() => setChartMetric('weight')}>重量</button>
                  <button type="button" className={chartMetric === 'reps' ? 'is-active' : ''} onClick={() => setChartMetric('reps')}>次数</button>
                </div>
              )}
              <LineChart points={chartPoints} unit={chartMetric === 'weight' ? ' kg' : chart.timed ? ' 秒' : ' 次'} emptyText="没有可画的记录" />
              <p className="muted">空心点是未标器械的历史记录，只作参考，不参与进步对比。</p>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
