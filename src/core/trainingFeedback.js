import { isDistance } from "./movements.js"
// 只由本机新记组成功触发，不从渲染、历史修改或同步数据推断奖励。
import { localDate } from './date.js'
import { growthDelta, growthEligible, growthKey } from './growth.js'
import { isTimed, isWeightedMode } from './movements.js'
import { dayPlan } from './plans.js'
import { comparableLoad } from './loadContext.js'

const uncertain = /估计|回忆为|待确认|待核|重量待补/
const validReps = (set) => Number.isInteger(set?.reps) && set.reps > 0 && set.reps <= 999
const usable = (set) => validReps(set) && set.setType !== 'warmup' && !uncertain.test(set.note || '') &&
  (!isWeightedMode(set.mode) || (Number.isFinite(set.weight) && set.weight >= 0))
const amount = (n) => Math.round(n * 100) / 100
const weightUnit = (mode) => mode === 'plates' ? ' kg/侧' : mode === 'dumbbell' ? ' kg/只' : ' kg'
const repsUnit = (set) => isDistance(set.movementId) ? " 米" : isTimed(set.movementId) ? ' 秒' : set.perSide ? ' 次/侧' : ' 次'

/** 同一历史组且另一项不退步，才给正向比较；不把重量换次数的取舍包装成进步。 */
export function alignedGain(set, reference) {
  const old = reference?.aligned
  if (!reference?.exact || !old || old.day >= set.day || growthKey(old) !== growthKey(set) || !usable(old) || !usable(set)) return ''
  const timed = isTimed(set.movementId)
  // 非计时动作未标器械时无法保证阻力一致；自重/空杆同样要求明确的计重条件。
  if (!timed && !comparableLoad(set) && isWeightedMode(set.mode)) return ''
  const reps = set.reps - old.reps
  const weighted = isWeightedMode(set.mode) && !timed
  const weight = weighted ? amount(set.weight - old.weight) : 0
  const goodWeight = set.mode === 'assisted' ? -weight : weight
  if (goodWeight < 0 || reps < 0) return ''
  if (goodWeight > 0) return (weight < 0 ? '−' : '+') + Math.abs(weight) + weightUnit(set.mode)
  if (reps > 0) return '+' + reps + repsUnit(set)
  return ''
}

export function createTrainingFeedback({ document, next, device, set, reference, today = localDate() }) {
  if (!set || set.day !== today || document.sets.some((row) => row.id === set.id) || !next.sets.some((row) => row.id === set.id)) return null
  const override = device.dayOverrides?.[set.profileId]?.[set.day]
  const skipped = device.skipped?.[set.profileId]?.[set.day] ?? {}
  const beforePlan = dayPlan(document, set.profileId, set.day, override)
  const afterPlan = dayPlan(next, set.profileId, set.day, override)
  const owner = afterPlan.moves.find((entry) => entry.rows.some((row) => row.id === set.id))
  const active = (plan) => plan.day.isFreeDay ? [] : plan.moves.filter((entry) => !skipped[entry.move.id] && entry.target > 0)
  const complete = (entries) => entries.length > 0 && entries.every((entry) => entry.done >= entry.target)
  const prior = owner && beforePlan.moves.find((entry) => entry.move.id === owner.move.id)
  const actionComplete = Boolean(owner && prior && !afterPlan.day.isFreeDay && !skipped[owner.move.id] && owner.target > 0 && prior.done < owner.target && owner.done >= owner.target)
  const dayComplete = !complete(active(beforePlan)) && complete(active(afterPlan))
  const timed = isTimed(set.movementId)
  const record = growthEligible(set, { timed }) ? growthDelta(set, document.sets, { timed }) : null
  const gain = record ? '' : alignedGain(set, reference)
  const recordUnit = record?.type === 'reps' ? repsUnit(set) : record?.unit
  const label = record ? '新纪录 ' + (record.type === 'assistance' ? '−' : '+') + record.delta + recordUnit : gain
  return {
    setId: set.id, profileId: set.profileId, day: set.day,
    kind: record ? 'record' : gain ? 'gain' : 'normal',
    label, actionComplete, dayComplete,
    // 跳过的计划动作没有显示行，走现有轻提示兜底。
    rowVisible: !owner || !skipped[owner.move.id],
  }
}

/** 设备不支持震动时静默降级，不影响保存和关闭弹层。 */
export function trainingHaptic(event, env = globalThis) {
  if (!event) return
  try {
    if (env.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return
    if (typeof env.navigator?.vibrate !== 'function') return
    env.navigator.vibrate(event.kind === 'record' || event.dayComplete ? [18, 35, 18] : event.actionComplete ? 25 : 12)
  } catch { /* 可选反馈不能影响记组 */ }
}

export function feedbackForRows(event, rows, { profileId, day }) {
  if (!event || event.profileId !== profileId || event.day !== day) return null
  return rows.some((row) => row.id === event.setId) ? event : null
}
