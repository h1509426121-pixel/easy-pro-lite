import { useLayoutEffect, useMemo, useRef, useState } from 'react'

import { BODY_FIELDS } from '../components/BodySheet.jsx'
import GrowthList, { GROWTH_PREVIEW, recentGrowth } from '../components/GrowthList.jsx'
import Icon from '../components/Icon.jsx'
import MascotIllustration from '../components/MascotIllustration.jsx'
import { listDate, localDate } from '../core/date.js'
import { datedProfileRows } from '../core/dataDates.js'
import { effectiveTrainingSummary, pendingTrainingRecords } from '../core/dataProgress.js'
import '../ux-data.css'
import { movementHistoryGroups } from '../core/growth.js'
import { equipmentLabel } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, describeSet, modeLabel, movementName } from '../core/movements.js'
import { loadContextLabel } from '../core/loadContext.js'
import { useStore } from '../state/StoreContext.jsx'

const unitOf = (label) => label.match(/（(.+)）/)?.[1] || ''

/** 数据页：两个等宽统计卡；近期进步仅预览，全部详情走 App 的弹层栈。 */
export default function DataPage({ active = true, ...actions }) {
  const { document, profile } = useStore()
  const today = localDate()
  const lastVisible = useRef(null)
  useLayoutEffect(() => {
    if (active) lastVisible.current = { document, profile, today }
  }, [active, document, profile, today])
  // Keep the already-rendered page and its scroll position while another tab is
  // active; do not repeatedly scan a growing history during every saved set.
  const snapshot = active ? { document, profile, today } : lastVisible.current
  if (!snapshot) return null
  return <DataPageContent {...actions} {...snapshot} />
}

function DataPageContent({ document, profile, today, onOpenBody, onOpenBodyDetail, onOpenHistory, onOpenGrowth, onOpenChart, onOpenSet }) {
  const datedSets = useMemo(() => datedProfileRows(document.sets, profile.id), [document.sets, profile.id])
  const datedSports = useMemo(() => datedProfileRows(document.sports, profile.id), [document.sports, profile.id])
  const recorded = useMemo(() => ({ sets: datedSets.valid, sports: datedSports.valid }), [datedSets, datedSports])
  const summary = useMemo(() => effectiveTrainingSummary(recorded, profile.id, today), [recorded, profile.id, today])
  // The headline is activity, not plan completion: a saved warm-up or a set
  // whose weight is still missing must not make an old day disappear.
  const { week, total } = summary.recorded
  const growth = useMemo(() => recentGrowth(datedSets.valid, today), [datedSets, today])
  const datedBody = useMemo(() => datedProfileRows(document.bodyStats, profile.id), [document.bodyStats, profile.id])
  const bodyStats = useMemo(() => datedBody.valid.filter(stat => stat.day <= today).sort((a,b) => b.day.localeCompare(a.day)), [datedBody, today])
  const futureBodyCount = datedBody.valid.length - bodyStats.length
  const invalidTrainingCount = datedSets.invalid.length + datedSports.invalid.length

  const allCells = BODY_FIELDS.map(field => ({ ...field, stat: bodyStats.find(entry => Number.isFinite(entry[field.key])) }))
  const bodyCells = allCells.slice(0, 3).some(cell => cell.stat) ? allCells.slice(0, 3) : allCells.filter(cell => cell.stat).slice(0, 3)
  const dates = new Set(bodyCells.map(cell => cell.stat?.day).filter(Boolean))
  const sharedDate = dates.size === 1 && bodyCells.filter(cell => cell.stat).length > 1 ? [...dates][0] : ''
  const formatDate = day => day === today ? '今天' : listDate(day, today)
  const [historyExpanded, setHistoryExpanded] = useState(false)
  const movementHistory = useMemo(() => historyExpanded ? movementHistoryGroups(datedSets.valid, profile.id, today) : [], [historyExpanded, datedSets, profile.id, today])

  return (
    <div className="page-inner stack data-page">
      <div className="data-summary-grid">
        <section className="card data-summary-card" aria-label="本周训练">
          <p className="t-sub">本周训练</p>
          <p className="data-summary-value"><strong className="t-display">{week.days}</strong><span className="unit">天</span></p>
          <p className="t-sub data-summary-meta">{week.sets === summary.week.sets ? `${week.sets} 组` : [`${summary.week.sets}组完成`, summary.pendingWeek ? `${summary.pendingWeek}组待补` : '', summary.completeWarmupsWeek ? `${summary.completeWarmupsWeek}组热身` : ''].filter(Boolean).join(' · ')}</p>
        </section>
        <section className="card data-summary-card" aria-label="累计训练">
          <p className="t-sub">累计训练</p>
          <p className="data-summary-value"><strong className="t-display">{total.days}</strong><span className="unit">天</span></p>
          <p className="t-sub data-summary-meta">{total.sets === summary.total.sets ? `${total.sets} 组${total.weeks > 0 ? ` · ${total.weeks} 周` : ''}` : [`${summary.total.sets}组完成`,summary.pending ? `${summary.pending}组待补` : '',summary.completeWarmups ? `${summary.completeWarmups}组热身` : ''].filter(Boolean).join(' · ')}</p>
          {total.sets !== summary.total.sets && total.weeks > 0 && <p className="t-cap">累计 {total.weeks} 周</p>}
          {total.sports > 0 && <p className="t-cap data-summary-sports">其他运动 {total.sports} 项</p>}
        </section>
      </div>

      {summary.pending > 0 && <PendingTraining key={profile.id} sets={datedSets.valid} profileId={profile.id} today={today} summary={summary} onOpenSet={onOpenSet} movements={document.movements} />}

      {invalidTrainingCount > 0 && <p className="t-cap" role="status">有 {invalidTrainingCount} 条训练记录日期异常，未计入统计，原始记录仍可导出。</p>}

      <section className="card data-growth-card">
        <div className="card-head">
          <h3 className="t-head">近期进步</h3>
          {growth.length > GROWTH_PREVIEW && <button type="button" className="data-growth-all" onClick={onOpenGrowth} aria-haspopup="dialog">全部 <Icon name="chevron" size={14} /></button>}
        </div>
        {growth.length === 0 ? (
          <div className="empty-state">
            <MascotIllustration mood="empty" size={72} />
            <p>还没有新纪录</p>
          </div>
        ) : (
          <GrowthList entries={growth.slice(0, GROWTH_PREVIEW)} today={today} movements={document.movements} onOpenChart={onOpenChart} />
        )}
      </section>

      <section className="card data-body-card">
        <div className="card-head">
          <h3 className="t-head">身体数据</h3>
          <button type="button" className="btn btn-sm data-body-record" onClick={() => onOpenBody({ day: today })}><Icon name="plus" size={14} /> 记录</button>
        </div>
        {sharedDate && <p className="t-cap body-shared-date">{formatDate(sharedDate)}</p>}
        {dates.size ? <div className="body-grid">
          {bodyCells.map(({ key, label, stat }) => {
            return (
              <div className="body-cell" key={key}>
                <span>{label.replace(/（.*）/, '')}</span>
                <p className="body-value"><strong>{stat ? stat[key] : '—'}</strong>{stat && <span>{unitOf(label)}</span>}</p>
                {stat && !sharedDate && <span className="body-date">{formatDate(stat.day)}</span>}
              </div>
            )
          })}
        </div> : <p className="t-sub body-empty">还没有身体数据</p>}
        {(futureBodyCount > 0 || datedBody.invalid.length > 0) && <p className="t-cap" role="status">有 {futureBodyCount + datedBody.invalid.length} 条未来或日期异常记录，未计入统计，可在全部身体数据中核对。</p>}
        {(datedBody.valid.length > 0 || datedBody.invalid.length > 0) && <button type="button" className="entry-row" onClick={onOpenBodyDetail}>
          <span>全部身体数据</span>
          <Icon name="chevron" size={16} />
        </button>}
      </section>

      <section className="card data-history-card">
        <button type="button" className="entry-row" onClick={onOpenHistory}>
          <span>训练历史</span>
          <Icon name="chevron" size={16} />
        </button>
        {summary.saved > 0 && <details className="more" onToggle={event => setHistoryExpanded(event.currentTarget.open)}>
          <summary><span>动作趋势</span><Icon name="chevronDown" size={16} /></summary>
          {historyExpanded && (movementHistory.length ? <ul className="record-list">
            {movementHistory.map(set => {
              const currentName = movementName(set.movementId, document.movements)
              const display = ['自定义动作','未命名动作',''].includes(currentName) ? set.movementName || currentName : currentName
              const station = EQUIPMENT_BY_ID[set.equipmentId] ? equipmentLabel(EQUIPMENT_BY_ID[set.equipmentId]) : loadContextLabel(set) || (set.mode === 'body' ? '自重' : '未区分器械')
              return <li key={set.id}><button type="button" className="record" onClick={() => onOpenChart?.({ set })}>
                <span className="list-main"><span className="list-title">{display}</span><span className="t-sub">{station} · {modeLabel(set.mode)}</span></span>
                <Icon name="chevron" size={16} />
              </button></li>
            })}
          </ul> : <p className="t-sub">还没有动作记录</p>)}
        </details>}
      </section>
    </div>
  )
}

/** Keep the primary view compact and only render a bounded number of rows.
 * More records are reachable by date even in large histories. */
function PendingTraining({ sets, profileId, today, summary, onOpenSet, movements }) {
  const [expanded, setExpanded] = useState(false)
  const [limit, setLimit] = useState(30)
  const pending = useMemo(() => expanded ? pendingTrainingRecords(sets, profileId, today) : [], [expanded, sets, profileId, today])
  const shown = pending.slice(0, limit)
  return <section className="card data-pending-card">
    <details className="more" onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary><span>{summary.pending} 组待补</span><Icon name="chevronDown" size={16} /></summary>
      {expanded && <>
        <p className="t-cap">补齐后，正式组计入完成量。</p>
        <ul className="record-list">
          {shown.map(({ set, ordinal }) => {
            const validMovement = typeof set.movementId === 'string' && Boolean(set.movementId.trim())
            const name = validMovement ? movementName(set.movementId, movements) : '未识别动作'
            const display = ['自定义动作','未命名动作',''].includes(name) ? set.movementName || name : name
            const station = EQUIPMENT_BY_ID[set.equipmentId] ? equipmentLabel(EQUIPMENT_BY_ID[set.equipmentId]) :
              typeof set.loadContext === 'string' && set.loadContext.startsWith('machine:') ? loadContextLabel(set) : ''
            return <li key={set.id}>
              <button type="button" className="record" disabled={!validMovement || !onOpenSet} onClick={() => onOpenSet?.({ editId: set.id, profileId })} aria-label={`编辑 ${set.day} 第 ${ordinal} 组，${display}${station ? `，${station}` : ''}，${describeSet(set)}`}>
                <span className="list-main"><span className="list-title">{display}</span><span className="t-sub">{set.day}{station && ` · ${station}`} · 第 {ordinal} 组 · {describeSet(set)}{set.setType === 'warmup' && ' · 热身'}</span></span>
                {validMovement && <Icon name="chevron" size={16} />}
              </button>
            </li>
          })}
        </ul>
        {shown.length < pending.length && <button type="button" className="entry-row" onClick={() => setLimit(n => n + 30)}>查看更多待补 <Icon name="chevronDown" size={16} /></button>}
      </>}
    </details>
  </section>
}
