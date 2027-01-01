import { shortDate, addDays } from '../core/date.js'
import { growthSummary } from '../core/growth.js'
import { isTimed, movementName } from '../core/movements.js'
import { movementContextText } from './recordPresentation.js'

const DIMENSION = { weight: '同次数重量提升', reps: '同重量次数提升', duration: '时长提升', assistance: '助力减少' }

export const GROWTH_PREVIEW = 5

/** 首页及全部详情共用同一范围与计算口径，避免两个入口数据不同。 */
export function recentGrowth(sets, today) {
  return growthSummary(sets, { start: addDays(today, -29), end: today, isTimed: (set) => isTimed(set.movementId) })
}

export const growthDimensionsText = (entries) => [...new Set(entries.map((entry) => entry.type === 'reps' && entry.basis === null ? '次数提升' : DIMENSION[entry.type]).filter(Boolean))].join(' · ')

export default function GrowthList({ entries, today, movements, onOpenChart }) {
  return (
    <ul className="record-list data-growth-list">
      {entries.map((entry) => (
        <li key={`${entry.set.id}-${entry.type}`}>
          <button type="button" className="record" onClick={() => onOpenChart?.(entry)}>
            <span className="list-main">
              <span className="list-title">{movementName(entry.set.movementId, movements)}</span>
              <span className="t-sub growth-date">{entry.set.day === today ? '今天' : shortDate(entry.set.day)} · {movementContextText(entry.set)}</span>
            </span>
            <span className="delta"><span className="delta-num">{`${entry.type === 'assistance' ? '−' : '+'}${entry.delta}`}</span><span className="delta-unit">{entry.unit.trim()}</span></span>
          </button>
        </li>
      ))}
    </ul>
  )
}
