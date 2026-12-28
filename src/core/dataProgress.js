// Saved activity (including warm-ups and pending weights) and completed work
// measure different things. Neither depends on the map or profile origin.
import { datedProfileRows } from './dataDates.js'
import { isCountablePlanSet } from './plans.js'
import { orderedSetOrdinals } from './setReference.js'
import { totalStats, weekStats } from './stats.js'

// Warm-up exclusions are intentional, not missing measurements. Test the
// underlying measurements without changing the record or its set classification.
export const isPendingTrainingSet = set => !isCountablePlanSet(
  set?.setType === 'warmup' ? { ...set, setType: 'work' } : set
)

// New manual entries must have real measurements; old imported or synced
// partial rows remain valid archival data, not completed work.
export function completeMeasurementError({mode, weight, reps}) {
  if (!Number.isSafeInteger(reps) || reps <= 0) return '请填写有效的次数、时长或距离'
  if (isPendingTrainingSet({mode, weight, reps})) return '请填写有效的重量和计重方式'
  return ''
}

const throughToday = (rows, profileId, today) =>
  datedProfileRows(rows, profileId).valid.filter(row => row.day <= today)

export function effectiveTrainingSummary(document, profileId, today) {
  const sets = throughToday(document.sets, profileId, today)
  const sports = throughToday(document.sports, profileId, today)
  const effective = { sets: sets.filter(isCountablePlanSet), sports }
  const counts = source => ({ week: weekStats(source, profileId, today), total: totalStats(source, profileId, today) })
  const completed = counts(effective)
  const pending = sets.filter(isPendingTrainingSet)
  const completeWarmups = sets.filter(set => set.setType === "warmup" && !isPendingTrainingSet(set))
  return {
    ...completed,
    recorded: sets.length === effective.sets.length ? completed : counts({ sets, sports }),
    activity: pending.length ? counts({ sets: sets.filter(set => !isPendingTrainingSet(set)), sports }) : counts({ sets, sports }),
    saved: sets.length,
    pending: pending.length,
    pendingWeek: weekStats({sets:pending,sports:[]},profileId,today).sets,
    completeWarmups: completeWarmups.length,
    completeWarmupsWeek: weekStats({sets:completeWarmups,sports:[]},profileId,today).sets,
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
