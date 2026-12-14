import { useMemo, useState } from 'react'

import { BODY_FIELDS } from '../components/BodySheet.jsx'
import Icon from '../components/Icon.jsx'
import LineChart from '../components/LineChart.jsx'
import MascotIllustration from '../components/MascotIllustration.jsx'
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

const unitOf = (label) => label.match(/（(.+)）/)?.[1] || ''
const DIMENSION = { weight: '同次数重量提升', reps: '同重量次数提升', duration: '时长提升', assistance: '助力减少' }
const deltaOf = (entry) => `${entry.type === 'assistance' ? '−' : '+'}${entry.delta}${entry.unit}`

/** 「数据」页：坚持度、近期进步（点开折线图）、身体数据概览（详情在二级弹层）、训练历史（二级弹层）。 */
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
  const latest = bodyStats.find((stat) => Number.isFinite(stat[metric]))
  const dimensions = [...new Set(growth.map((entry) => DIMENSION[entry.type]).filter(Boolean))].join(' · ')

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
        <p className="hero-line">
          <span className="t-sub">本周训练</span>
          <strong className="t-display">{week.days}</strong><span className="unit">天</span>
          <span className="hero-dot">·</span>
          <strong className="t-display">{week.sets}</strong><span className="unit">组</span>
        </p>
        <p className="t-sub stat-line">{`累计 ${total.weeks} 周 · ${total.days} 天 · ${total.sets} 组 · 其它运动 ${total.sports} 项`}</p>
      </section>

      <section className="card">
        <h3 className="t-head">近期进步 <span className="t-cap">近 30 天</span></h3>
        {growth.length === 0 ? (
          <div className="empty-state">
            <MascotIllustration mood="empty" size={88} />
            <p>近 30 天还没有新纪录</p>
          </div>
        ) : (
          <>
            <ul className="record-list">
              {growth.map((entry) => (
                <li key={`${entry.set.id}-${entry.type}`}>
                  <button type="button" className="record" onClick={() => openChart(entry)}>
                    <span className="list-main">
                      <span className="list-title">{movementName(entry.set.movementId, document.movements)}</span>
                      <span className="t-sub">{shortDate(entry.set.day)}</span>
                    </span>
                    {entry.set.day === today && <MascotIllustration mood="pr" size={32} />}
                    <span className="delta">{deltaOf(entry)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {dimensions && <p className="t-sub stat-line">{dimensions}</p>}
          </>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h3 className="t-head">身体数据</h3>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onOpenBody({ day: today })}><Icon name="plus" size={14} /> 记录</button>
        </div>
        <div className="body-grid">
          {BODY_FIELDS.slice(0, 3).map(({ key, label }) => {
            const stat = bodyStats.find((entry) => Number.isFinite(entry[key]))
            return (
              <div className="body-cell" key={key}>
                <span>{label.replace(/（.*）/, '')}</span>
                <strong>{stat ? stat[key] : '—'}</strong>
                <span>{unitOf(label)}</span>
              </div>
            )
          })}
        </div>
        <button type="button" className="entry-row" onClick={() => open('bodyDetail')}>
          <span>全部身体指标</span>
          <Icon name="chevron" size={16} />
        </button>
      </section>

      <section className="card">
        <button type="button" className="entry-row" style={{ marginTop: 0 }} onClick={() => open('history')}>
          <span>训练历史</span>
          <small>{days.length ? `${days.length} 天` : '暂无'}</small>
          <Icon name="chevron" size={16} />
        </button>
      </section>

      {isOpen('bodyDetail') && (
        <div className="sheet-backdrop">
          <section className="sheet" style={{ '--kb': `${inset}px` }} role="dialog" aria-modal="true" aria-label="全部身体指标">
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
              <LineChart points={bodyPoints} emptyText={`还没有${metricLabel}记录`} />
              {bodyStats.length > 0 && (
                <ul className="record-list">
                  {bodyStats.map((stat) => (
                    <li key={stat.id}>
                      <button type="button" className="record" onClick={() => onOpenBody({ id: stat.id })}>
                        <span>{stat.day}</span>
                        <span className="t-sub record-values">{bodyText(stat) || '未填数值'}</span>
                      </button>
                      <button type="button" className={confirmId === stat.id ? 'icon-btn is-danger is-confirm' : 'icon-btn is-danger'} onClick={() => removeBody(stat.id)} aria-label={`删除 ${stat.day} 的身体指标`}>{confirmId === stat.id ? '确认' : <Icon name="close" size={18} />}</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      )}

      {isOpen('history') && (
        <div className="sheet-backdrop">
          <section className="sheet" style={{ '--kb': `${inset}px` }} role="dialog" aria-modal="true" aria-label="训练历史">
            <header className="sheet-head">
              <h2 className="t-head">训练历史</h2>
              <button type="button" className="icon-btn" onClick={() => close('history')} aria-label="关闭"><Icon name="close" size={18} /></button>
            </header>
            <div className="sheet-body">
              {days.length === 0 ? (
                <div className="empty-state">
                  <MascotIllustration mood="empty" size={88} />
                  <p>还没有训练记录</p>
                </div>
              ) : (
                days.map((entry, index) => (
                  <details className="day" key={entry.day} open={index < 2}>
                    <summary>
                      <Icon name="chevron" size={16} />
                      <strong>{entry.day}</strong>
                      <span className="t-sub">{entry.sets.length} 组{entry.sports.length ? ` · ${entry.sports.length} 项其它运动` : ''}</span>
                    </summary>
                    <ul className="record-list">
                      {entry.sets.map((set) => (
                        <li key={set.id}>
                          <button type="button" className="record" onClick={() => onOpenSet({ editId: set.id })}>
                            <span>{movementName(set.movementId, document.movements)}</span>
                            <span className="t-sub">{describeSet(set)}</span>
                          </button>
                        </li>
                      ))}
                      {entry.sports.map((sport) => (
                        <li key={sport.id}>
                          <button type="button" className="record" onClick={() => onOpenSport({ id: sport.id })}>
                            <span>{sport.sportName}</span>
                            <span className="t-sub">{[sport.duration ? `${sport.duration} 分钟` : '', sport.note].filter(Boolean).join(' · ') || '已记录'}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {chart && isOpen('chart') && (
        <div className="sheet-backdrop">
          <section className="sheet" style={{ '--kb': `${inset}px` }} role="dialog" aria-modal="true" aria-label={`${chart.name} 趋势`}>
            <header className="sheet-head">
              <h2 className="t-head">{chart.name}</h2>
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
              <p className="t-sub">空心点是未标器械的历史记录，只作参考，不参与进步对比。</p>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
