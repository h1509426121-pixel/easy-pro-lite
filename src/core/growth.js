import { isDistance, isTimed } from "./movements.js"
// 同条件进步对比。口径沿用旧版：必须标了器械、备注不含「估计/待确认/待核/重量待补」，
// 且重量与次数都是有效数值；对比键 = 人 + 动作（归一化）+ 器械 + 计重方式 + perSide。

import { canonicalMovementId } from './movements.js'
import { normalizeWeightUnit } from './trainingMetricsMeta.js'
import { isDataDay } from './dataDates.js'
import { comparableLoad, equipmentContextKey, loadContextOf, hasUncertainLoadNote } from './loadContext.js'

const WEIGHTED = ['total', 'plates', 'dumbbell', 'assisted']
const UNWEIGHTED = ['body','bar']

export function growthEligible(set, { timed = false } = {}) {
  return Boolean(
    set?.profileId && !isDistance(set.movementId) &&
      set.movementId && set.setType !== 'warmup' && !set.deleted &&
      comparableLoad(set) &&
      !hasUncertainLoadNote(set) &&
      Number.isInteger(set.reps) &&
      set.reps > 0 &&
      (timed || set.reps <= 999) &&
      (!WEIGHTED.includes(set.mode) || (Number.isFinite(set.weight) && set.weight >= 0)) &&
      (timed || (UNWEIGHTED.includes(set.mode) && (set.weight == null || set.weight === 0)) || (WEIGHTED.includes(set.mode) && Number.isFinite(set.weight) && set.weight >= 0)),
  )
}

// Legacy weight records without an explicit unit were entered in kilograms.
export const comparableWeightUnit = set => WEIGHTED.includes(set?.mode) && !isTimed(set.movementId)
  ? normalizeWeightUnit(set.weightUnit) || 'kg' : ''
export const growthWeightLabel = set => {
  const raw = comparableWeightUnit(set) || 'kg'
  return ' ' + (raw === 'jin' ? '斤' : raw) + (set.mode === 'plates' ? '/侧' : set.mode === 'dumbbell' ? '/只' : '')
}
export const growthKey = (set) =>
  JSON.stringify([set.profileId, canonicalMovementId(set.movementId), equipmentContextKey(set) || null, set.mode, Boolean(set.perSide), comparableWeightUnit(set)])

export function growthDimensions(set, timed = false) {
  if (timed) return [{ type: 'duration', metric: 'reps', basis: null, unit: ' 秒', lower: false }]
  if (UNWEIGHTED.includes(set.mode)) return [{ type: 'reps', metric: 'reps', basis: null, unit: set.perSide ? ' 次/侧' : ' 次', lower: false }]
  const lower = set.mode === 'assisted'
  const unit = growthWeightLabel(set)
  return [
    { type: lower ? 'assistance' : 'weight', metric: 'weight', basis: set.reps, unit, lower },
    { type: 'reps', metric: 'reps', basis: set.weight, unit: set.perSide ? ' 次/侧' : ' 次', lower: false },
  ]
}

const better = (dimension, x, y) => (dimension.lower ? x < y : x > y)

function describeGrowth(dimension, from, to) {
  const delta = Math.round(Math.abs(to - from) * 100) / 100
  const label =
    dimension.type === 'assistance'
      ? '新纪录 · 助力 −'
      : dimension.type === 'duration'
        ? '新纪录 · 时长 +'
        : dimension.type === 'reps'
          ? (dimension.basis === null ? '新纪录 · 次数 +' : '新纪录 · 同重量次数 +')
          : '新纪录 · 同次数重量 +'
  return { from, to, delta, type: dimension.type, unit: dimension.unit, basis: dimension.basis, message: label + delta + dimension.unit }
}

/** 单组写入时即时判断是否刷新了同条件纪录。 */
export function growthDelta(set, history, { timed = false } = {}) {
  if (!isDataDay(set?.day) || !growthEligible(set, { timed })) return null
  const key = growthKey(set)
  const rows = history.filter((s) => s.id !== set.id && isDataDay(s.day) && s.day <= set.day && growthEligible(s, { timed }) && growthKey(s) === key)
  for (const dimension of growthDimensions(set, timed)) {
    const same = (s) => dimension.type === 'duration' || dimension.basis === null || (dimension.metric === 'weight' ? s.reps : s.weight) === dimension.basis
    const candidates = rows.filter(same)
    if (!candidates.some((s) => s.day < set.day)) continue
    const prior = candidates.reduce((value, s) => (better(dimension, s[dimension.metric], value) ? s[dimension.metric] : value), candidates[0][dimension.metric])
    if (better(dimension, set[dimension.metric], prior)) {
      const result = describeGrowth(dimension, prior, set[dimension.metric])
      if (result.delta > 0) return result
    }
  }
  return null
}

/** 近期进步列表：每个对比键每个维度只留一条，必须有更早一天的真实基线。 */
export function growthSummary(rows, { start, end, isTimed = () => false } = {}) {
  const groups = new Map()
  for (const set of rows) {
    if (!isDataDay(set.day) || set.day > end) continue
    const timed = isTimed(set)
    if (!growthEligible(set, { timed })) continue
    const group = growthKey(set)
    for (const dimension of growthDimensions(set, timed)) {
      const key = JSON.stringify([group, dimension.type, dimension.basis])
      let bucket = groups.get(key)
      if (!bucket) {
        bucket = { group, dimension, days: new Map() }
        groups.set(key, bucket)
      }
      const prior = bucket.days.get(set.day)
      if (!prior || better(dimension, set[dimension.metric], prior[dimension.metric])) bucket.days.set(set.day, set)
    }
  }
  const unique = new Map()
  for (const { group, dimension, days } of groups.values()) {
    let best = null
    let from = null
    let latest = null
    for (const [, set] of [...days].sort((a, b) => a[0].localeCompare(b[0]))) {
      const value = set[dimension.metric]
      if (best === null) {
        best = value
        continue
      }
      if (!better(dimension, value, best)) continue
      if (set.day >= start) {
        if (from === null) from = best
        latest = set
      }
      best = value
    }
    if (!latest || from === null) continue
    const result = { ...describeGrowth(dimension, from, latest[dimension.metric]), set: latest }
    if (!result.delta) continue
    const key = JSON.stringify([group, dimension.type])
    const old = unique.get(key)
    if (!old || result.delta > old.delta || (result.delta === old.delta && result.set.day > old.set.day)) unique.set(key, result)
  }
  return [...unique.values()].sort((a, b) => b.set.day.localeCompare(a.set.day) || a.type.localeCompare(b.type))
}

/**
 * 单动作历史序列：每天只留「最好的一组」，包含未标器械的记录点（unmarked），供折线图标注「未标器械」。
 * 同一天的几组全画出来，折线会在一天之内上下锯齿，完全看不出趋势。
 * metric: 'weight' | 'reps'；助力（assisted）模式下重量越小越好。
 */
export function movementSeries(sets, { profileId, movementId, mode = '', metric = 'weight', equipmentId, loadContext, perSide, basis = null, eligibleOnly = false, timed = false, end = '' }) {
  const target = canonicalMovementId(movementId)
  const byDay = new Map()
  sets.forEach((set, index) => {
    if (set.deleted || !isDataDay(set.day) || (end && set.day > end)) return
    if (set.profileId !== profileId || canonicalMovementId(set.movementId) !== target) return
    if (mode && set.mode !== mode) return
    if (equipmentId !== undefined && (set.equipmentId || '') !== equipmentId) return
    if (loadContext !== undefined && loadContextOf(set) !== loadContext) return
    if (perSide !== undefined && Boolean(set.perSide) !== perSide) return
    if (basis !== null && (metric === 'reps' ? set.weight : set.reps) !== basis) return
    if (eligibleOnly && !growthEligible(set, { timed })) return
    const value = metric === 'weight' ? set.weight : set.reps
    const usable = metric === 'weight' ? Number.isFinite(value) && value >= 0 : Number.isInteger(value) && value > 0
    if (!usable) return
    const complete = Number.isInteger(set.reps) && set.reps > 0 && (WEIGHTED.includes(set.mode) ? Number.isFinite(set.weight) && set.weight >= 0 : UNWEIGHTED.includes(set.mode) && (set.weight == null || set.weight === 0))
    const point = { index, day: set.day, value, mode: set.mode, equipmentId: set.equipmentId || '', unmarked: !comparableLoad(set), setId: set.id, ...(!complete || hasUncertainLoadNote(set) || set.setType === 'warmup' ? {uncertain:true} : {}), ...(set.setType === 'warmup' ? {warmup:true} : {}) }
    const current = byDay.get(set.day)
    if (!current) {
      byDay.set(set.day, point)
      return
    }
    const better = metric === 'weight' && set.mode === 'assisted' ? value < current.value : value > current.value
    // Never let a larger estimated number hide that day's verified measurement.
    if ((!point.uncertain && current.uncertain) || (!!point.uncertain === !!current.uncertain && better)) byDay.set(set.day, point)
  })
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day) || a.index - b.index)
}

/** Independent history entry, including groups without a new record. */
export function movementHistoryGroups(sets, profileId, today = '') {
  const byContext = new Map()
  for (const row of sets) {
    if (row.profileId !== profileId || !isDataDay(row.day) || (today && row.day > today) || !row.movementId || (!Number.isFinite(row.weight) && !Number.isInteger(row.reps))) continue
    const key = growthKey(row), prior = byContext.get(key)
    if (!prior || row.day > prior.day || row.day === prior.day && (row.createdAt || '') >= (prior.createdAt || '')) byContext.set(key, row)
  }
  return [...byContext.values()].sort((a,b)=>b.day.localeCompare(a.day))
}
