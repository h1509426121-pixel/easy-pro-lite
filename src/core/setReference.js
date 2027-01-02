// 第 N 组严格对齐上一次的第 N 组。
// 对齐范围：同人 + 同动作（归一化后）+ 同器械 + 同计重方式 + 同 perSide；组序 = 数组顺序。

import { canonicalMovementId, MODE_ORDER, isWeightedMode } from './movements.js'
import { trialSessionFresh } from './trainingSessionTiming.js'
import { normalizeWeightUnit } from './trainingMetricsMeta.js'
import { comparableLoad, equipmentContextKey, loadContextOf, hasUncertainLoadNote } from './loadContext.js'

const keyOf = (record) => JSON.stringify([record.profileId, canonicalMovementId(record.movementId), equipmentContextKey(record), record.mode, Boolean(record.perSide)])

const setKey = keyOf

/** 新组按不可变的创建时间排序，旧备份保持原始数组顺序。 */
export function orderedSets(sets) {
  const legacy = []
  const timed = []
  for (const set of sets) {
    const timestamp = typeof set.createdAt === 'string' ? Date.parse(set.createdAt) : NaN
    if (Number.isFinite(timestamp)) timed.push({set,timestamp})
    else legacy.push(set)
  }
  timed.sort((a, b) => a.timestamp - b.timestamp || (a.set.id < b.set.id ? -1 : a.set.id > b.set.id ? 1 : 0))
  return [...legacy, ...timed.map(entry=>entry.set)]
}

const latestDay = (rows) => rows.reduce((latest, set) => (set.day > latest ? set.day : latest), '')

const rowsOfDay = (rows, day) => (day ? orderedSets(rows.filter((set) => set.day === day)) : [])

/**
 * 当前器械下没有同条件历史时，退而给「同动作、同计重方式、别的器械（含未标器械）」最近一天的最后一组。
 * 记组页用它做一键沿用：重量、次数留空、步进从 0 起算，单手要点十几次。
 */
export function fallbackReference(sets, ctx) {
  // A generic load must never be inherited from a different or unknown station.
  // Keep explicitly labelled cross-station legacy references in mapped mode only.
  if (!ctx.equipmentId || ctx.generic) return null
  const { profileId, movementId, equipmentId = '', mode, perSide = false, day, excludeId = '' } = ctx
  const target = canonicalMovementId(movementId)
  const rows = sets.filter(
    (set) =>
      set.profileId === profileId &&
      canonicalMovementId(set.movementId) === target &&
      set.mode === mode &&
      Boolean(set.perSide) === Boolean(perSide) &&
      (set.equipmentId || '') !== equipmentId &&
      set.day <= day &&
      set.id !== excludeId &&
      (Number.isFinite(set.weight) || Number.isInteger(set.reps)),
  )
  if (!rows.length) return null
  const latest = rowsOfDay(rows, latestDay(rows))
  return latest[latest.length - 1]
}

/** A history hint is not a match. Show the latest same-person, same-action,
 * same-unit measurement for reading only when its resistance scale is unknown
 * or explicitly different. It cannot feed prefill, quick-repeat or growth. */
export function readOnlyLoadReference(sets, ctx) {
  const target = canonicalMovementId(ctx.movementId)
  const key = equipmentContextKey(ctx)
  const activeIds = new Set(ctx.activeIds || [])
  const rows = sets.filter(set =>
    set.profileId === ctx.profileId && canonicalMovementId(set.movementId) === target &&
    set.mode === ctx.mode && Boolean(set.perSide) === Boolean(ctx.perSide) &&
    set.day <= ctx.day && set.id !== ctx.excludeId && !activeIds.has(set.id) &&
    (!comparableLoad(set) || !comparableLoad(ctx) || equipmentContextKey(set) !== key) &&
    (Number.isFinite(set.weight) || Number.isInteger(set.reps)))
  return rowsOfDay(rows, latestDay(rows)).at(-1) || null
}

/**
 * ctx: { profileId, movementId, equipmentId, mode, perSide, day, excludeId }
 * 返回 ordinal（今天第几组）、rows（上次各组）、aligned（对齐的那一组，超出则顺延最后一组）、
 * exact（是否严格对齐）。
 */
export function setReference(sets, ctx) {
  const { profileId, movementId, equipmentId = '', mode, perSide = false, day, excludeId = '' } = ctx
  const key = keyOf(ctx)
  const unconfirmed = !comparableLoad(ctx)
  const target=canonicalMovementId(movementId)
  const matches=set=>set.profileId===profileId && canonicalMovementId(set.movementId)===target && set.mode===mode && Boolean(set.perSide)===Boolean(perSide) && setKey(set)===key
  const scoped = sets.filter((set) => matches(set) && set.id !== excludeId)
  const today = rowsOfDay(scoped, day)
  const prior = unconfirmed ? [] : scoped.filter((set) => set.day < day)
  const lastDay = latestDay(prior)
  const rows = rowsOfDay(prior, lastDay)
  // 修改已有的一组：组序按它在当天同条件记录里的位置算，不能因为排除了自身就顺延，
  // 否则改第 1 组会被标成「第 N 组」，对到的上次参考与差值也跟着错位。
  const own = excludeId ? sets.find((set) => set.id === excludeId) : null
  // patchSet preserves createdAt and the row's array position, even on another
  // day/equipment. Include it at that position before ordering, just like a save.
  const ownIndex = own ? orderedSets(sets.filter(set => set === own || (set.day === day && matches(set)))).indexOf(own) : -1
  const ordinal = ownIndex >= 0 ? ownIndex + 1 : today.length + 1
  const aligned = rows[ordinal - 1] ?? rows[rows.length - 1] ?? null
  return {
    ordinal,
    today,
    lastDay,
    rows,
    aligned,
    exact: Boolean(rows[ordinal - 1]),
    ...(unconfirmed ? { unconfirmed: true } : {}),
  }
}

/**
 * 某一组在当天同条件记录里的组序（1 起；找不到返回 0）。
 * 列表展示用它，才和记组弹层标题的「第 N 组」对得上：中途换了器械或计重方式，就是另一条对齐序列，组序从头数。
 */
export function ordinalOnDay(sets, set) {
  const key = setKey(set)
  const index = rowsOfDay(sets.filter((row) => setKey(row) === key), set.day).indexOf(set)
  return index < 0 ? 0 : index + 1
}

/** Batch version of ordinalOnDay: divide by exactly the same series key
 * and day, then count in orderedSets order. O(n log n) worst case (sort),
 * not one full scan per history row. Works across users and dates. */
export function orderedSetOrdinals(sets) {
  const counts = new Map()
  return orderedSets(sets).map(set => {
    const key = JSON.stringify([set.day, setKey(set)])
    const ordinal = (counts.get(key) || 0) + 1
    counts.set(key, ordinal)
    return { set, ordinal }
  })
}

/** 该人该动作该器械最近用过的计重方式（记录日之前或当天），用于记组页默认方式。 */
export function preferredSet(sets, ctx) {
  const { profileId, movementId, day = '', mode = '' } = ctx
  // Initial selection may carry a known default mode with context. The caller
  // may still ask for the latest mode; never infer settings from unknown machines.
  if (!comparableLoad({...ctx,mode:ctx.mode || ctx.contextMode})) return null
  const key = JSON.stringify([profileId, canonicalMovementId(movementId), equipmentContextKey({...ctx,mode:ctx.mode || ctx.contextMode})])
  let best = null
  for (const set of orderedSets(sets)) {
    if (JSON.stringify([set.profileId, canonicalMovementId(set.movementId), equipmentContextKey(set)]) !== key) continue
    if (day && set.day > day || hasUncertainLoadNote(set)) continue
    if (mode && set.mode !== mode) continue
    if (!best || set.day >= best.day) best = set
  }
  return best
}

export const preferredMode = (sets, ctx) => preferredSet(sets, ctx)?.mode || ''

/** 只使用同人、同动作、同器械、同计重方式且不晚于记录日的真实设置。 */
export const preferredPerSide = (sets, ctx, fallback = false) => {
  const value = preferredSet(sets, ctx)?.perSide
  return typeof value === 'boolean' ? value : fallback
}

/** 与对齐组相比的差值：重量、次数各自变化；null 表示无法比较。 */
export function compareToAligned(aligned, draft) {
  if (!aligned || hasUncertainLoadNote(aligned) || hasUncertainLoadNote(draft)) return null
  if (isWeightedMode(aligned.mode) && (normalizeWeightUnit(aligned.weightUnit) || 'kg') !== (normalizeWeightUnit(draft.weightUnit) || 'kg')) return null
  const weight =
    Number.isFinite(aligned.weight) && Number.isFinite(draft.weight) ? Math.round((draft.weight - aligned.weight) * 100) / 100 : null
  const reps = Number.isInteger(aligned.reps) && Number.isInteger(draft.reps) ? draft.reps - aligned.reps : null
  return { weight, reps }
}

/** A deliberate one-tap repeat uses an exact current-day record, never an
 * older session or another person's data. Optional context/mode constraints
 * preserve an explicit machine, counting mode or rep convention. The new
 * record must be made with makeSet, not a clone of the previous record ID. */
export { hasUncertainLoadNote } from './loadContext.js'

export function quickRepeatDraft(document, ctx) {
  const { profileId, movementId, day, equipmentId = '', planSlotId = null } = ctx
  if (!document.profiles?.some(p => p.id === profileId)) return null
  const source = orderedSets(document.sets.filter(set =>
    set.profileId === profileId && set.day === day &&
    canonicalMovementId(set.movementId) === canonicalMovementId(movementId) &&
    (set.equipmentId || '') === equipmentId &&
    (set.planSlotId ?? null) === planSlotId &&
    (!Object.hasOwn(ctx,'loadContext') || equipmentContextKey(set) === equipmentContextKey({...ctx,mode:ctx.mode || set.mode})) &&
    (!ctx.mode || set.mode === ctx.mode) &&
    (!Object.hasOwn(ctx,'perSide') || Boolean(set.perSide) === Boolean(ctx.perSide))
  )).at(-1)
  if (!source || hasUncertainLoadNote(source) || !MODE_ORDER.includes(source.mode) ||
      !Number.isSafeInteger(source.reps) || source.reps <= 0 ||
      (isWeightedMode(source.mode) && (!Number.isFinite(source.weight) || source.weight < 0 || (normalizeWeightUnit(source.weightUnit) || 'kg') !== 'kg'))) return null
  return {profileId, day, movementId:source.movementId, movementName:source.movementName,
    equipmentId, mode:source.mode, weight:isWeightedMode(source.mode) ? source.weight : null,
    reps:source.reps, perSide:Boolean(source.perSide), note:'',planSlotId,
    ...(loadContextOf(source) ? {loadContext:loadContextOf(source)} : {})}
}

/** Continuation is a deliberate action within one unfinished workout. Neither
 * earlier workouts today nor prior dates may be used to infer an unknown
 * station's weight. Explicit equipment/mode/context still constrain copies. */
export function activeTrialRepeatDraft(document, ctx, active) {
  if (!active || active.day !== ctx.day || !Array.isArray(active.ids) || !active.ids.length || !trialSessionFresh(active)) return null
  const activeIds = new Set(active.ids)
  return quickRepeatDraft({...document,sets:document.sets.filter(set=>activeIds.has(set.id))},ctx)
}
