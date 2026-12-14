// 第 N 组严格对齐上一次的第 N 组。
// 对齐范围：同人 + 同动作（归一化后）+ 同器械 + 同计重方式 + 同 perSide；组序 = 数组顺序。

import { canonicalMovementId } from './movements.js'

const keyOf = (profileId, movementId, equipmentId, mode, perSide) =>
  JSON.stringify([profileId, canonicalMovementId(movementId), equipmentId || '', mode, Boolean(perSide)])

const setKey = (set) => keyOf(set.profileId, set.movementId, set.equipmentId, set.mode, set.perSide)

const latestDay = (rows) => rows.reduce((latest, set) => (set.day > latest ? set.day : latest), '')

const rowsOfDay = (rows, day) => (day ? rows.filter((set) => set.day === day) : [])

/** 当前器械下没有历史时，退而参考「同动作同计重方式但未标器械」的旧记录（只读提示，不预填）。 */
function unmarkedReference(sets, ctx) {
  const key = keyOf(ctx.profileId, ctx.movementId, '', ctx.mode, ctx.perSide)
  const prior = sets.filter((set) => setKey(set) === key && set.day < ctx.day && set.id !== ctx.excludeId)
  const day = latestDay(prior)
  return day ? { day, rows: rowsOfDay(prior, day) } : null
}

/**
 * ctx: { profileId, movementId, equipmentId, mode, perSide, day, excludeId }
 * 返回 ordinal（今天第几组）、rows（上次各组）、aligned（对齐的那一组，超出则顺延最后一组）、
 * exact（是否严格对齐）、unmarked（未标器械的旧记录参考）。
 */
export function setReference(sets, ctx) {
  const { profileId, movementId, equipmentId = '', mode, perSide = false, day, excludeId = '' } = ctx
  const key = keyOf(profileId, movementId, equipmentId, mode, perSide)
  const scoped = sets.filter((set) => setKey(set) === key && set.id !== excludeId)
  const today = scoped.filter((set) => set.day === day)
  const prior = scoped.filter((set) => set.day < day)
  const lastDay = latestDay(prior)
  const rows = rowsOfDay(prior, lastDay)
  // 修改已有的一组：组序按它在当天同条件记录里的位置算，不能因为排除了自身就顺延，
  // 否则改第 1 组会被标成「第 N 组」，对到的上次参考与差值也跟着错位。
  const own = excludeId ? sets.find((set) => set.id === excludeId) : null
  const ownIndex = own && own.day === day && setKey(own) === key ? sets.filter((set) => setKey(set) === key && set.day === day).indexOf(own) : -1
  const ordinal = ownIndex >= 0 ? ownIndex + 1 : today.length + 1
  const aligned = rows[ordinal - 1] ?? rows[rows.length - 1] ?? null
  return {
    ordinal,
    today,
    lastDay,
    rows,
    aligned,
    exact: Boolean(rows[ordinal - 1]),
    unmarked: rows.length || !equipmentId ? null : unmarkedReference(sets, ctx),
  }
}

/**
 * 某一组在当天同条件记录里的组序（1 起；找不到返回 0）。
 * 列表展示用它，才和记组弹层标题的「第 N 组」对得上：中途换了器械或计重方式，就是另一条对齐序列，组序从头数。
 */
export function ordinalOnDay(sets, set) {
  const key = setKey(set)
  const index = sets.filter((row) => setKey(row) === key && row.day === set.day).indexOf(set)
  return index < 0 ? 0 : index + 1
}

/** 该人该动作该器械最近用过的计重方式（记录日之前或当天），用于记组页默认方式。 */
export function preferredMode(sets, { profileId, movementId, equipmentId = '', day = '' }) {
  const key = JSON.stringify([profileId, canonicalMovementId(movementId), equipmentId || ''])
  let best = null
  for (const set of sets) {
    if (JSON.stringify([set.profileId, canonicalMovementId(set.movementId), set.equipmentId || '']) !== key) continue
    if (day && set.day > day) continue
    if (!best || set.day >= best.day) best = set
  }
  return best?.mode || ''
}

/** 与对齐组相比的差值：重量、次数各自变化；null 表示无法比较。 */
export function compareToAligned(aligned, draft) {
  if (!aligned) return null
  const weight =
    Number.isFinite(aligned.weight) && Number.isFinite(draft.weight) ? Math.round((draft.weight - aligned.weight) * 100) / 100 : null
  const reps = Number.isInteger(aligned.reps) && Number.isInteger(draft.reps) ? draft.reps - aligned.reps : null
  return { weight, reps }
}
