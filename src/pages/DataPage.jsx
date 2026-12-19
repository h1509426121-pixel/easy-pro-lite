import { useMemo } from 'react'

import { BODY_FIELDS } from '../components/BodySheet.jsx'
import GrowthList, { GROWTH_PREVIEW, recentGrowth } from '../components/GrowthList.jsx'
import Icon from '../components/Icon.jsx'
import MascotIllustration from '../components/MascotIllustration.jsx'
import { listDate, localDate } from '../core/date.js'
import { totalStats, weekStats } from '../core/stats.js'
import { useStore } from '../state/StoreContext.jsx'

const unitOf = (label) => label.match(/（(.+)）/)?.[1] || ''

/** 数据页：两个等宽统计卡；近期进步仅预览，全部详情走 App 的弹层栈。 */
export default function DataPage({ onOpenBody, onOpenBodyDetail, onOpenHistory, onOpenGrowth, onOpenChart }) {
  const { document, profile } = useStore()
  const today = localDate()
  const sets = useMemo(() => document.sets.filter((set) => set.profileId === profile.id), [document.sets, profile.id])
  const week = useMemo(() => weekStats(document, profile.id, today), [document, profile.id, today])
  const total = useMemo(() => totalStats(document, profile.id), [document, profile.id])
  const growth = useMemo(() => recentGrowth(sets, today), [sets, today])
  const bodyStats = useMemo(
    () => document.bodyStats.filter((stat) => stat.profileId === profile.id).sort((a, b) => b.day.localeCompare(a.day)),
    [document.bodyStats, profile.id],
  )

  const allCells = BODY_FIELDS.map(field => ({ ...field, stat: bodyStats.find(entry => Number.isFinite(entry[field.key])) }))
  const bodyCells = allCells.slice(0, 3).some(cell => cell.stat) ? allCells.slice(0, 3) : allCells.filter(cell => cell.stat).slice(0, 3)
  const dates = new Set(bodyCells.map(cell => cell.stat?.day).filter(Boolean))
  const sharedDate = dates.size === 1 && bodyCells.filter(cell => cell.stat).length > 1 ? [...dates][0] : ''
  const formatDate = day => day === today ? '今天' : listDate(day, today)

  return (
    <div className="page-inner stack data-page">
      <div className="data-summary-grid">
        <section className="card data-summary-card" aria-label="本周训练">
          <p className="t-sub">本周训练</p>
          <p className="data-summary-value"><strong className="t-display">{week.days}</strong><span className="unit">天</span></p>
          <p className="t-sub data-summary-meta">{week.sets} 组</p>
        </section>
        <section className="card data-summary-card" aria-label="累计训练">
          <p className="t-sub">累计训练</p>
          <p className="data-summary-value"><strong className="t-display">{total.days}</strong><span className="unit">天</span></p>
          <p className="t-sub data-summary-meta">{total.sets} 组{total.weeks > 0 && ` · ${total.weeks} 周`}</p>
          {total.sports > 0 && <p className="t-cap data-summary-sports">其它运动 {total.sports} 项</p>}
        </section>
      </div>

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
        <button type="button" className="entry-row" onClick={onOpenBodyDetail}>
          <span>全部身体指标</span>
          <Icon name="chevron" size={16} />
        </button>
      </section>

      <section className="card data-history-card">
        <button type="button" className="entry-row" onClick={onOpenHistory}>
          <span>训练历史</span>
          <Icon name="chevron" size={16} />
        </button>
      </section>
    </div>
  )
}
