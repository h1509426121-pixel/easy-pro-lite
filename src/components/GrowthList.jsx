import { shortDate, addDays } from '../core/date.js'
import { growthSummary } from '../core/growth.js'
import { isTimed, isWeightedMode } from '../core/movements.js'
import { movementListLabels, recordWeightUnit, rawWeightUnitLabel } from './recordPresentation.js'

const DIMENSION = { weight: '同次数重量提升', reps: '同重量次数提升', duration: '时长提升', assistance: '助力减少' }

export const GROWTH_PREVIEW = 5

/** 首页及全部详情共用同一范围与计算口径，避免两个入口数据不同。 */
export function recentGrowth(sets, today) {
  const options = { start: addDays(today, -29), end: today, isTimed: (set) => isTimed(set.movementId) }
  // A numeric lb reading is not a kg baseline. Reuse the same historical
  // comparison within each original unit; do not convert or rewrite any set.
  if (!sets.some(set => (set.weightUnit === 'lb' || set.weightUnit === 'jin') && isWeightedMode(set.mode) && !isTimed(set.movementId))) return growthSummary(sets, options)
  const byUnit = new Map()
  for (const set of sets) {
    const unit = isWeightedMode(set.mode) && !isTimed(set.movementId) ? recordWeightUnit(set) : 'kg'
    if (!byUnit.has(unit)) byUnit.set(unit, [])
    byUnit.get(unit).push(set)
  }
  return [...byUnit].flatMap(([unit, rows]) =>
    growthSummary(rows, options).map(entry =>
      unit !== 'kg' && (entry.type === 'weight' || entry.type === 'assistance')
        ? { ...entry, unit: entry.unit.replace('kg', rawWeightUnitLabel(unit)), message: entry.message.replace('kg', rawWeightUnitLabel(unit)) }
        : entry
    )
  ).sort((a, b) => b.set.day.localeCompare(a.set.day) || a.type.localeCompare(b.type))
}

export const growthDimensionsText = (entries) => [...new Set(entries.map((entry) => entry.type === 'reps' && entry.basis === null ? '次数提升' : DIMENSION[entry.type]).filter(Boolean))].join(' · ')

export default function GrowthList({ entries, today, movements, onOpenChart }) {
  const labels = movementListLabels(entries.map(entry=>entry.set), movements, { distinguishUnit: true }).map((label,index) => {
    const { type, set } = entries[index]
    // If the right-hand weight delta already states the only distinction,
    // leave the date alone. Repetition deltas need their load unit visible.
    return ['weight','assistance'].includes(type) && label.context === rawWeightUnitLabel(recordWeightUnit(set))
      ? { ...label, context: '' } : label
  })
  return (
    <ul className="record-list data-growth-list">
      {entries.map((entry,index) => (
        <li key={`${entry.set.id}-${entry.type}`}>
          <button type="button" className="record" onClick={() => onOpenChart?.(entry)}>
            <span className="list-main">
              <span className="list-title">{labels[index].name}</span>
              <span className="t-sub growth-date">{entry.set.day === today ? '今天' : shortDate(entry.set.day)}{labels[index].context && <> · {labels[index].context}</>}</span>
            </span>
            <span className="delta"><span className="delta-num">{`${entry.type === 'assistance' ? '−' : '+'}${entry.delta}`}</span><span className="delta-unit">{entry.unit.trim()}</span></span>
          </button>
        </li>
      ))}
    </ul>
  )
}
