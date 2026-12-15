import { useEffect, useMemo, useState } from 'react'

import { listDate, shortDate } from '../core/date.js'
import { movementSeries } from '../core/growth.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, describeSet, isTimed, modeLabel, movementName } from '../core/movements.js'
import { withoutRecord } from '../core/schema.js'
import { historyDays } from '../core/stats.js'
import { useKeyboardInset } from '../hooks/useKeyboardInset.js'
import { useStore } from '../state/StoreContext.jsx'
import { BODY_FIELDS } from './BodySheet.jsx'
import Icon from './Icon.jsx'
import LineChart from './LineChart.jsx'
import MascotIllustration from './MascotIllustration.jsx'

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

/**
 * 数据页的三个弹层：全部身体指标、训练历史、趋势图。
 * 由 App 在轨道之外渲染：`.track` 带 transform，position: fixed 的弹层落在里面会被甩到视口外。
 */
export default function DataSheets({ layers, chart, onCloseChart, onOpenSet, onOpenSport, onOpenBody }) {
  const { document, profile, commit } = useStore()
  const { close, isOpen } = layers
  const inset = useKeyboardInset()
  const sets = useMemo(() => document.sets.filter((set) => set.profileId === profile.id), [document.sets, profile.id])
  const days = useMemo(() => historyDays(document, profile.id), [document, profile.id])
  const bodyStats = useMemo(
    () => document.bodyStats.filter((stat) => stat.profileId === profile.id).sort((a, b) => b.day.localeCompare(a.day)),
    [document.bodyStats, profile.id],
  )
  const [metric, setMetric] = useState('weight')
  const [weightMetric, setWeightMetric] = useState('weight')
  const [confirmId, setConfirmId] = useState('')
  // 历史默认只展开最近两天；其余的天只渲染标题，点开才渲染记录——240 天一次全渲染是 8000 多个节点。
  const [openDays, setOpenDays] = useState(() => new Set(days.slice(0, 2).map((entry) => entry.day)))
  // 换了训练人就是另一份历史：展开状态跟着回到新历史的前两天。
  useEffect(() => {
    setOpenDays(new Set(days.slice(0, 2).map((entry) => entry.day)))
  }, [profile.id])
  const toggleDay = (day, open) =>
    setOpenDays((current) => {
      const next = new Set(current)
      if (open) next.add(day)
      else next.delete(day)
      return next
    })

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
                  <MascotIllustration mood="empty" size={72} />
                  <p>还没有训练记录</p>
                </div>
              ) : (
                days.map((entry) => (
                  <details className="day" key={entry.day} open={openDays.has(entry.day)} onToggle={(event) => toggleDay(entry.day, event.currentTarget.open)}>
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
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {chart && isOpen('chart') && (
        <div className="sheet-backdrop">
          <section className="sheet" style={{ '--kb': `${inset}px` }} role="dialog" aria-modal="true" aria-label={`${movementName(chart.set.movementId, document.movements)} 趋势`}>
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
              <LineChart points={chartPoints} unit={chartKey === 'weight' ? ' kg' : timed ? ' 秒' : ' 次'} emptyText="没有可画的记录" />
              {/* 图上真有空心点才解释它是什么，别在正常的图下面挂一句用不上的说明。 */}
              {chartPoints.some((point) => point.unmarked) && <p className="t-sub">空心点是未标器械的历史记录，只作参考，不参与进步对比。</p>}
              {otherModeCount > 0 && <p className="t-sub">只画了计重方式为「{modeLabel(chartMode)}」的记录，另有 {otherModeCount} 组没画。</p>}
            </div>
          </section>
        </div>
      )}
    </>
  )
}
