// Generic dashboard only: preserve every saved row while using the same
// completion predicate as the generic weekly plan. Legacy stats stay untouched.
import { datedProfileRows } from './dataDates.js'
import { isCountablePlanSet } from './plans.js'
import { orderedSetOrdinals } from './setReference.js'
import { totalStats, weekStats } from './stats.js'

// Warm-up exclusions are intentional, not missing measurements. Test the
// underlying measurements without changing the record or its set classification.
export const isPendingTrainingSet = set => !isCountablePlanSet(
  set?.setType === 'warmup' ? { ...set, setType: 'work' } : set
)

const throughToday = (rows, profileId, today) =>
  datedProfileRows(rows, profileId).valid.filter(row => row.day <= today)

export function effectiveTrainingSummary(document, profileId, today) {
  const sets = throughToday(document.sets, profileId, today)
  const sports = throughToday(document.sports, profileId, today)
  const effective = { sets: sets.filter(isCountablePlanSet), sports }
  return {
    week: weekStats(effective, profileId, today),
    total: totalStats(effective, profileId, today),
    saved: sets.length,
    pending: sets.filter(isPendingTrainingSet).length,
    warmups: sets.filter(set => set.setType === 'warmup').length,
  }
}

/** Full selector, newest dates first. Ordinal follows the actual set form:
 * owner + date + movement + equipment/load context + mode + side. Include
 * every saved group (even completed/warmup) when counting each series. */
export function pendingTrainingRecords(sets, profileId, today) {
  return orderedSetOrdinals(throughToday(sets, profileId, today))
    .filter(({set})=>isPendingTrainingSet(set))
    .sort((a,b) => b.set.day.localeCompare(a.set.day))
}
export const pendingTrainingRows = (sets, profileId, today) => pendingTrainingRecords(sets, profileId, today).map(entry => entry.set)
