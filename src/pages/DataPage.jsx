import { useLayoutEffect, useMemo, useRef, useState } from 'react'

import { BODY_FIELDS, EXTRA_BODY_NUMERIC_FIELDS } from '../components/BodySheet.jsx'
import GrowthList, { GROWTH_PREVIEW, recentGrowth } from '../components/GrowthList.jsx'
import Icon from '../components/Icon.jsx'
import MascotIllustration from '../components/MascotIllustration.jsx'
import { listDate, localDate } from '../core/date.js'
import { datedProfileRows } from '../core/dataDates.js'
import { effectiveTrainingSummary } from '../core/dataProgress.js'
import '../ux-data.css'
import { movementListLabels, displayNumber, trendHistoryGroups } from '../components/recordPresentation.js'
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

function DataPageContent({ document, profile, today, onOpenBody, onOpenBodyDetail, onOpenHistory, onOpenGrowth, onOpenChart, onOpenHealth }) {
  const datedSets = useMemo(() => datedProfileRows(document.sets, profile.id), [document.sets, profile.id])
  const datedSports = useMemo(() => datedProfileRows(document.sports, profile.id), [document.sports, profile.id])
  const recorded = useMemo(() => ({ sets: datedSets.valid, sports: datedSports.valid }), [datedSets, datedSports])
  const summary = useMemo(() => effectiveTrainingSummary(recorded, profile.id, today), [recorded, profile.id, today])
  // Only complete measurements and real sports qualify as activity. Warmups
  // remain activity rather than work sets; archived partial rows stay in history.
  const { week, total } = summary.activity
  const growth = useMemo(() => recentGrowth(datedSets.valid, today), [datedSets, today])
  const datedBody = useMemo(() => datedProfileRows(document.bodyStats, profile.id), [document.bodyStats, profile.id])
  const bodyStats = useMemo(() => datedBody.valid.filter(stat => stat.day <= today).sort((a,b) => b.day.localeCompare(a.day)), [datedBody, today])
  const futureBodyCount = datedBody.valid.length - bodyStats.length
  const invalidTrainingCount = datedSets.invalid.length + datedSports.invalid.length

  const allCells = [...BODY_FIELDS, ...EXTRA_BODY_NUMERIC_FIELDS].map(field => ({ ...field, stat: bodyStats.find(entry => Number.isFinite(entry[field.key])) }))
  const primary = allCells.slice(0, 3).filter(cell => cell.stat)
  const bodyCells = primary.length ? primary : allCells.filter(cell => cell.stat).slice(0, 3)
  const dates = new Set(bodyCells.map(cell => cell.stat?.day).filter(Boolean))
  const sharedDate = dates.size === 1 && bodyCells.filter(cell => cell.stat).length > 1 ? [...dates][0] : ''
  const formatDate = day => day === today ? '今天' : listDate(day, today)
  const [historyExpanded, setHistoryExpanded] = useState(false)
  const [searchState, setSearchState] = useState({ owner: profile.id, query: '' })
  const query = searchState.owner === profile.id ? searchState.query : ''
  const movementHistory = useMemo(() => historyExpanded ? trendHistoryGroups(datedSets.valid, profile.id, today) : [], [historyExpanded, datedSets, profile.id, today])

  const historyLabels = useMemo(() => movementListLabels(movementHistory, document.movements, {distinguishUnit:true}), [movementHistory, document.movements])
  const visibleHistory = movementHistory.map((set,index) => ({set,...historyLabels[index]})).filter(entry => movementHistory.length < 9 || !query.trim() || `${entry.name} ${entry.context} ${entry.set.movementName || ''}`.toLowerCase().includes(query.trim().toLowerCase()))

  return (
    <div className="page-inner stack data-page">
      <div className="data-summary-grid">
        <section className="card data-summary-card" aria-label="本周训练">
          <p className="t-sub">本周训练</p>
          <p className="data-summary-value"><strong className="t-display">{week.days}</strong><span className="unit">天</span></p>
          <p className="t-sub data-summary-meta">{summary.week.sets} 组</p>
        </section>
        <section className="card data-summary-card" aria-label="累计训练">
          <p className="t-sub">累计训练</p>
          <p className="data-summary-value"><strong className="t-display">{total.days}</strong><span className="unit">天</span></p>
          <p className="t-sub data-summary-meta">{summary.total.sets} 组{total.weeks > 0 && ` · ${total.weeks} 周`}</p>
          {total.sports > 0 && <p className="t-cap data-summary-sports">其他运动 {total.sports} 项</p>}
        </section>
      </div>

      {invalidTrainingCount > 0 && <p className="t-cap" role="status">{invalidTrainingCount} 条日期异常记录未计入统计，可导出核对。</p>}

      <section className="card data-growth-card">
        <div className="card-head">
          <h3 className="t-head">近期进步</h3>
          {growth.length > GROWTH_PREVIEW && <button type="button" className="data-growth-all" onClick={onOpenGrowth} aria-haspopup="dialog">全部 <Icon name="chevron" size={14} /></button>}
        </div>
        {growth.length === 0 ? (
          <div className="empty-state">
            <MascotIllustration mood="empty" size={44} />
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
        {dates.size ? <div className="body-grid" data-count={bodyCells.length}>
          {bodyCells.map(({ key, label, stat }) => {
            return (
              <div className="body-cell" key={key}>
                <span>{label.replace(/（.*）/, '')}</span>
                <p className="body-value"><strong>{stat ? displayNumber(stat[key]) : '—'}</strong>{stat && <span>{unitOf(label)}</span>}</p>
                {stat && !sharedDate && <span className="body-date">{formatDate(stat.day)}</span>}
              </div>
            )
          })}
        </div> : <p className="t-sub body-empty">还没有手动记录</p>}
        {(futureBodyCount > 0 || datedBody.invalid.length > 0) && <p className="t-cap" role="status">{futureBodyCount + datedBody.invalid.length} 条未来或异常日期记录未计入统计。</p>}
        <button type="button" className="entry-row" onClick={onOpenBodyDetail}>
          <span>全部身体数据</span>
          <Icon name="chevron" size={16} />
        </button>
      </section>

      <section className="card data-history-card">
        <button type="button" className="entry-row" onClick={onOpenHistory}>
          <span>训练历史</span>
          <Icon name="chevron" size={16} />
        </button>
        {summary.saved > 0 && <details className="more" onToggle={event => setHistoryExpanded(event.currentTarget.open)}>
          <summary><span>动作趋势</span><Icon name="chevronDown" size={16} /></summary>
          {historyExpanded && (movementHistory.length ? <>
            {movementHistory.length >= 9 && <input type="search" className="input movement-trend-search" aria-label="搜索动作趋势" placeholder="搜索动作" value={query} onChange={event => setSearchState({owner:profile.id,query:event.target.value})}/>}
            {visibleHistory.length ? <ul className="record-list">
            {visibleHistory.map(({set,name,context}) => {
              return <li key={set.id}><button type="button" className="record" onClick={() => onOpenChart?.({ set })}>
                <span className="list-main"><span className="list-title">{name}</span>{context && <span className="t-cap data-context-label">{context}</span>}</span>
                <Icon name="chevron" size={16} />
              </button></li>
            })}
          </ul> : <p className="t-sub">没有匹配动作</p>}
          </> : <p className="t-sub">还没有动作记录</p>)}
        </details>}
      </section>

      {onOpenHealth && <section className="card data-infra-card" aria-label="进阶数据与导出">
        <button type="button" className="entry-row" onClick={() => onOpenHealth('recovery')}>
          <span>肌群与恢复</span>
          <Icon name="chevron" size={16} />
        </button>
        <button type="button" className="entry-row" onClick={() => onOpenHealth('import')}>
          <span>健康数据与导入</span>
          <Icon name="chevron" size={16} />
        </button>
        <button type="button" className="entry-row" onClick={() => onOpenHealth('export')}>
          <span>AI 分析导出</span>
          <Icon name="chevron" size={16} />
        </button>
      </section>}
    </div>
  )
}
