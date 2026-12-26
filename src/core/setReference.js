// 第 N 组严格对齐上一次的第 N 组。
// 对齐范围：同人 + 同动作（归一化后）+ 同器械 + 同计重方式 + 同 perSide；组序 = 数组顺序。

import { canonicalMovementId } from './movements.js'
import { comparableLoad, equipmentContextKey } from './loadContext.js'

const keyOf = (record) => JSON.stringify([record.profileId, canonicalMovementId(record.movementId), equipmentContextKey(record), record.mode, Boolean(record.perSide)])

const setKey = keyOf

/** 新组按不可变的创建时间排序，旧备份保持原始数组顺序。 */
export function orderedSets(sets) {
  const legacy = []
  const timed = []
  for (const set of sets) {
    if (typeof set.createdAt === 'string' && Number.isFinite(Date.parse(set.createdAt))) timed.push(set)
    else legacy.push(set)
  }
  timed.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return [...legacy, ...timed]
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
  if (ctx.generic) return null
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

/**
 * ctx: { profileId, movementId, equipmentId, mode, perSide, day, excludeId }
 * 返回 ordinal（今天第几组）、rows（上次各组）、aligned（对齐的那一组，超出则顺延最后一组）、
 * exact（是否严格对齐）。
 */
export function setReference(sets, ctx) {
  const { profileId, movementId, equipmentId = '', mode, perSide = false, day, excludeId = '' } = ctx
  const key = keyOf(ctx)
  const unconfirmed = Boolean(ctx.generic && !comparableLoad(ctx))
  const scoped = sets.filter((set) => setKey(set) === key && set.id !== excludeId)
  const today = rowsOfDay(scoped, day)
  const prior = unconfirmed ? [] : scoped.filter((set) => set.day < day)
  const lastDay = latestDay(prior)
  const rows = rowsOfDay(prior, lastDay)
  // 修改已有的一组：组序按它在当天同条件记录里的位置算，不能因为排除了自身就顺延，
  // 否则改第 1 组会被标成「第 N 组」，对到的上次参考与差值也跟着错位。
  const own = excludeId ? sets.find((set) => set.id === excludeId) : null
  // patchSet preserves createdAt and the row's array position, even on another
  // day/equipment. Include it at that position before ordering, just like a save.
  const ownIndex = own ? orderedSets(sets.filter(set => set === own || (set.day === day && setKey(set) === key))).indexOf(own) : -1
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
  if (ctx.generic && !comparableLoad(ctx)) return null
  const key = JSON.stringify([profileId, canonicalMovementId(movementId), equipmentContextKey(ctx)])
  let best = null
  for (const set of orderedSets(sets)) {
    if (JSON.stringify([set.profileId, canonicalMovementId(set.movementId), equipmentContextKey(set)]) !== key) continue
    if (day && set.day > day) continue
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
  if (!aligned) return null
  const weight =
    Number.isFinite(aligned.weight) && Number.isFinite(draft.weight) ? Math.round((draft.weight - aligned.weight) * 100) / 100 : null
  const reps = Number.isInteger(aligned.reps) && Number.isInteger(draft.reps) ? draft.reps - aligned.reps : null
  return { weight, reps }
}
