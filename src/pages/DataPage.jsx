import { useMemo } from 'react'

import { BODY_FIELDS } from '../components/BodySheet.jsx'
import Icon from '../components/Icon.jsx'
import MotionCollapse from '../components/MotionCollapse.jsx'
import MascotIllustration from '../components/MascotIllustration.jsx'
import { addDays, listDate, localDate, shortDate } from '../core/date.js'
import { growthSummary } from '../core/growth.js'
import { isTimed, movementName } from '../core/movements.js'
import { historyDays, totalStats, weekStats } from '../core/stats.js'
import useProfileScoped from '../hooks/useProfileScoped.js'
import { useStore } from '../state/StoreContext.jsx'

const unitOf = (label) => label.match(/（(.+)）/)?.[1] || ''
const DIMENSION = { weight: '同次数重量提升', reps: '同重量次数提升', duration: '时长提升', assistance: '助力减少' }
// 进步数值拆成数字与单位两段：数字右对齐成列、单位从同一处起头，行与行之间不再各错各的。
const deltaParts = (entry) => ({ value: `${entry.type === 'assistance' ? '−' : '+'}${entry.delta}`, unit: entry.unit.trim() })
// 进步清单默认只列最近 5 条：记录多时一屏全是「+1 次」，身体数据和训练历史会被挤出首屏。
const GROWTH_PREVIEW = 5

/** 「数据」页首屏：坚持度、近期进步、身体数据概览、训练历史入口。三个弹层由 App 在轨道外渲染。 */
export default function DataPage({ onOpenBody, onOpenBodyDetail, onOpenHistory, onOpenChart }) {
  const { document, profile } = useStore()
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
  // 「展开全部」跟着训练人走：上一个人展开的列表不能原样摊在下一个人面前。
  const [showAll, setShowAll] = useProfileScoped(profile.id, false)
  const visibleGrowth = showAll ? growth : growth.slice(0, GROWTH_PREVIEW)
  const dimensions = [...new Set(visibleGrowth.map((entry) => DIMENSION[entry.type]).filter(Boolean))].join(' · ')

  const renderGrowth = (entry, index) => {
    const delta = deltaParts(entry)
    return (
      <li key={`${entry.set.id}-${entry.type}`} className={index >= GROWTH_PREVIEW ? 'growth-reveal' : undefined}>
        <button type="button" className="record" onClick={() => onOpenChart(entry)}>
          <span className="list-main">
            <span className="list-title">{movementName(entry.set.movementId, document.movements)}</span>
            {/* 今天刚刷新的纪录写「今天」：原来只有今天那几行挂个吉祥物头像，规则没人看得懂，行与行也对不齐。 */}
            <span className={entry.set.day === today ? 't-sub growth-date is-today' : 't-sub growth-date'}>{entry.set.day === today ? '今天' : shortDate(entry.set.day)}</span>
          </span>
          <span className="delta"><span className="delta-num">{delta.value}</span><span className="delta-unit">{delta.unit}</span></span>
        </button>
      </li>
    )
  }

  return (
    <div className="page-inner stack data-page">
      <section className="card">
        <p className="hero-line">
          <span className="t-sub">本周训练</span>
          <strong className="t-display">{week.days}</strong><span className="unit">天</span>
          <span className="hero-dot">·</span>
          <strong className="t-display">{week.sets}</strong><span className="unit">组</span>
        </p>
        {/* 一条记录都没有时不重复说一遍「0 周 0 天 0 组」。数字加粗提亮，单位与说明留在灰字里。 */}
        {total.days > 0 && <p className="t-sub stat-line">累计 <strong>{total.weeks}</strong> 周 · <strong>{total.days}</strong> 天 · <strong>{total.sets}</strong> 组{total.sports > 0 && <> · 其它运动 <strong>{total.sports}</strong> 项</>}</p>}
      </section>

      <section className="card">
        <div className="card-head"><h3 className="t-head">近期进步</h3><span className="t-cap">近 30 天</span></div>
        {growth.length === 0 ? (
          <div className="empty-state">
            <MascotIllustration mood="empty" size={72} />
            <p>还没有新纪录</p>
          </div>
        ) : (
          <>
            <ul className="record-list data-growth-list">
              {growth.slice(0, GROWTH_PREVIEW).map(renderGrowth)}
            </ul>
            {growth.length > GROWTH_PREVIEW && (
              <MotionCollapse key={profile.id} open={showAll}>
                <ul className="record-list data-growth-list data-growth-extra">{growth.slice(GROWTH_PREVIEW).map((entry, index) => renderGrowth(entry, index + GROWTH_PREVIEW))}</ul>
              </MotionCollapse>
            )}
            {growth.length > GROWTH_PREVIEW && (
              <button type="button" className="text-btn growth-more" onClick={() => setShowAll((open) => !open)}>{showAll ? '收起' : `展开全部 ${growth.length} 条`}</button>
            )}
            {dimensions && <p className="t-sub stat-line">{dimensions}</p>}
          </>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h3 className="t-head">身体数据</h3>
          <button type="button" className="btn btn-sm data-body-record" onClick={() => onOpenBody({ day: today })}><Icon name="plus" size={14} /> 记录</button>
        </div>
        <div className="body-grid">
          {BODY_FIELDS.slice(0, 3).map(({ key, label }) => {
            const stat = bodyStats.find((entry) => Number.isFinite(entry[key]))
            return (
              <div className="body-cell" key={key}>
                <span>{label.replace(/（.*）/, '')}</span>
                {/* 没记录过就只写一个「—」：空值后面再挂个单位，读起来像「— kg」这种不存在的数。 */}
                <p className="body-value"><strong>{stat ? stat[key] : '—'}</strong>{stat && <span>{unitOf(label)}</span>}</p>
                {stat && <span className="body-date">{stat.day === today ? '今天' : listDate(stat.day, today)}</span>}
              </div>
            )
          })}
        </div>
        <button type="button" className="entry-row" onClick={onOpenBodyDetail}>
          <span>全部身体指标</span>
          <Icon name="chevron" size={16} />
        </button>
      </section>

      <section className="card">
        <button type="button" className="entry-row" style={{ marginTop: 0 }} onClick={onOpenHistory}>
          <span>训练历史</span>
          <small>{days.length ? `${days.length} 天` : '暂无'}</small>
          <Icon name="chevron" size={16} />
        </button>
      </section>
    </div>
  )
}
