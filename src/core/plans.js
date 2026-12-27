// 多套周计划方案：存放在 schema-1 的 plans 数组里（entryType: 'planScheme'）。
// 当前生效方案用方案自身的 active 标记表示，不改动 profiles，保持导入原样。

import { FREE_DAY, TEMPLATES, cloneTemplateDays } from '../data/planTemplates.js'
import { DAY_NAMES, isoNow, weekdayNumber } from './date.js'
import { unifiedMovementCatalogEnabled, canonicalMovementId, trainingMovementKey, MODE_ORDER, isWeightedMode } from './movements.js'
import { makeScheme } from './schema.js'
import { orderedSets } from './setReference.js'

export const isScheme = (entry) => Boolean(entry && entry.entryType === 'planScheme')

export const schemesOf = (document, profileId) => document.plans.filter((entry) => isScheme(entry) && !entry.archived && entry.profileId === profileId)

export function activeScheme(document, profileId) {
  const schemes = schemesOf(document, profileId)
  // weekStart 只控制何时开始，方案之后持续生效，直到用户主动切换。
  return schemes.find((scheme) => scheme.active) || [...schemes].sort((a,b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0] || null
}

export function addScheme(document, profileId, templateKey, name = '') {
  const template = TEMPLATES[templateKey] || TEMPLATES.balanced
  const scheme = makeScheme({
    profileId,
    name: name || template.name,
    days: cloneTemplateDays(template.key),
    source: template.key,
    active: false,
  })
  return { document: { ...document, plans: [...document.plans, scheme] }, scheme }
}

export function activateScheme(document, schemeId) {
  const target = document.plans.find((entry) => isScheme(entry) && !entry.archived && entry.id === schemeId)
  if (!target) return document
  // 已在用或预定生效的同一方案再次被点选，不是提前启用：不能清掉日期与历史引用。
  if (target.active && schemesOf(document, target.profileId).filter(entry => entry.active).length === 1) return document
  const plans = document.plans.map((entry) =>
    isScheme(entry) && entry.profileId === target.profileId ? { ...entry, active: entry.id === schemeId, ...(entry.id === schemeId && entry.weekStart ? {weekStart: null, previousSchemeId: null} : {}) } : entry,
  )
  return { ...document, plans }
}

export function renameScheme(document, schemeId, name) {
  const text = String(name ?? '').trim()
  if (!text) return document
  const plans = document.plans.map((entry) => (entry.id === schemeId ? { ...entry, name: text, updatedAt: isoNow() } : entry))
  return { ...document, plans }
}

export function saveSchemeDay(document, schemeId, weekday, day) {
  const plans = document.plans.map((entry) =>
    isScheme(entry) && !entry.archived && entry.id === schemeId ? { ...entry, days: { ...entry.days, [weekday]: day }, updatedAt: isoNow() } : entry,
  )
  return { ...document, plans }
}

export function deleteScheme(document, schemeId) {
  const target = document.plans.find((entry) => isScheme(entry) && !entry.archived && entry.id === schemeId)
  if (!target) return document
  let plans = document.plans.filter((entry) => entry.id !== schemeId)
  if (target.active) {
    const rest = plans.filter((entry) => isScheme(entry) && !entry.archived && entry.profileId === target.profileId)
    if (rest.length) plans = plans.map((entry) => (entry.id === rest[0].id ? { ...entry, active: true } : entry))
  }
  const tombstones = { ...(document._tombstones ?? {}), [schemeId]: { kind: 'scheme', deleted: true, updatedAt: isoNow() } }
  return { ...document, plans, _tombstones: tombstones }
}

export function dayOfWeek(scheme, weekday) {
  const day = scheme?.days?.[weekday]
  if (!day) return { ...FREE_DAY, moves: [] }
  return { ...day, moves: (day.moves || []).map(move => move.id === 'equipment:eq-12' && move.name === '提踵' ? { ...move, name: '器械提踵' } : move) }
}

/** 目标组数：优先 targetSets，其次从「N 组…」文本解析。 */
export function targetSets(move) {
  const explicit = move?.targetSets
  if (Number.isInteger(explicit) && explicit > 0 && explicit <= 99) return explicit
  const matched = String(move?.target ?? '').match(/^(\d+)\s*组/)
  return matched && Number(matched[1]) > 0 && Number(matched[1]) <= 99 ? Number(matched[1]) : null
}

/** Identify an untouched default, never turn someone’s chosen rest week into onboarding. */
export const needsInitialPlan = (scheme, eligible) => eligible === true && scheme?.source === 'blank'
  && Object.values(scheme.days || {}).every(day => day?.isFreeDay === true && !(day.moves || []).length)

/** 新用户明确完成计划设置，不能在以后真正安排休息时重新显示首次引导。 */
export function completePlanSetup(document, profileId) {
  if (!document.profiles?.some(profile => profile.id === profileId && profile.planSetupEligible === true)) return document
  return { ...document, profiles: document.profiles.map(profile => profile.id === profileId ? { ...profile, planSetupEligible: false } : profile) }
}

/** 明确记录所属的方案与计划日槽位，实际动作/器械独立，普通自由加练不会被事后归入临时替代。 */
export const planSlotId = (scheme, weekday, move) => JSON.stringify([scheme?.id, weekday, move.id])

// Validate the full captured slot before matching its canonical action. The
// scheme and weekday are deliberately not canonicalized or inferred.
function parsedPlanSlot(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 1024) return null
  let slot
  try { slot = JSON.parse(raw) } catch { return null }
  if (!Array.isArray(slot) || slot.length !== 3 || JSON.stringify(slot) !== raw || !Number.isInteger(slot[1]) || slot[1] < 1 || slot[1] > 7 ||
    typeof slot[0] !== 'string' || !slot[0] || typeof slot[2] !== 'string' || !slot[2]) return null
  return slot
}
const canonicalPlanSlot = (raw, document) => {
  const slot = parsedPlanSlot(raw)
  return slot ? JSON.stringify([slot[0], slot[1], canonicalMovementId(slot[2], document)]) : ''
}

/** Accounting is a stable profile property, not a map display preference. */
export const usesExplicitPlanIntent = profile => profile?.gymMode === 'generic'

/**
 * New generic entries record either the captured plan slot or explicit null
 * (free/unassigned). Missing property remains the legacy record format. Keep
 * saved attribution on same-day edits; changing date clears that attribution.
 */
export function planSetIntentFields({ document, profile, ctx = {}, day, editing }) {
  const generic = usesExplicitPlanIntent(profile)
  if (editing) return day !== editing.day && (generic || editing.planSlotId) ? { planSlotId: null } : {}
  // Legacy profiles that intentionally hide the map already support a
  // temporary plan-task substitution. Keep that explicit slot behavior while
  // normal mapped legacy entries keep their original movement fallback.
  const unassigned = generic ? { planSlotId: null } : {}
  const raw = ctx.planSlotId
  if (ctx.profileId !== profile.id || ctx.day !== day || typeof raw !== 'string' || !raw || raw.length > 1024) return unassigned
  const slot = parsedPlanSlot(raw)
  if (!slot) return unassigned
  const scheme = document.plans.find(entry => isScheme(entry) && entry.profileId === profile.id && entry.id === slot[0])
  const task = scheme && dayOfWeek(scheme, slot[1])
  // Do not infer a task from the actual movement: an explicit substitution
  // may intentionally be another movement. Verify the captured task belongs
  // to the record's owner, and never reassign to a different/current task.
  if (!task || task.isFreeDay) return unassigned
  if (task.moves.some(move => move.id === slot[2])) return { planSlotId: raw }
  const candidates = task.moves.filter(move => trainingMovementKey(move.id, document) === trainingMovementKey(slot[2], document))
  if (candidates.length !== 1) return unassigned
  // On older documents the reader matches raw slot IDs. Write the exact
  // existing slot key for this NEW explicitly targeted set, not the history.
  return { planSlotId: unifiedMovementCatalogEnabled(document) ? raw : planSlotId(scheme, slot[1], candidates[0]) }
}

/** 通用档案的计划完成度只统计有效正式组，待补信息仍保留在明细中。 */
export const isCountablePlanSet = (set) => Number.isInteger(set?.reps) && set.reps > 0 && MODE_ORDER.includes(set.mode) && set.setType !== 'warmup'
  && (!isWeightedMode(set.mode) || (Number.isFinite(set.weight) && set.weight >= 0))

/** 仅复用最近一次训练的动作 ID，不复制组数、成绩或历史记录。 */
export function lastSessionMovements(sets, profileId, day) {
  const prior = sets.filter(set => set.profileId === profileId && typeof set.day === 'string' && set.day < day
    && typeof set.movementId === 'string' && set.movementId.trim())
  const lastDay = prior.reduce((latest, set) => set.day > latest ? set.day : latest, '')
  const seen = new Set()
  return orderedSets(prior.filter(set => set.day === lastDay)).flatMap(set => {
    const id = canonicalMovementId(set.movementId)
    if (seen.has(id)) return []
    seen.add(id)
    return [id]
  })
}

/** 今日临时替代只保存选项。已完成组自身持有真实动作及计划槽位。 */
export function dayAlternative(device, profileId, day, slotId) {
  const value = device.planAlternatives?.[profileId]?.[day]?.[slotId]
  return typeof value === 'string' && value.trim() ? value : ''
}
export function rememberDayAlternative(device, profileId, day, slotId, movementId) {
  const mine = device.planAlternatives?.[profileId] || {}
  const choices = { ...(mine[day] || {}) }
  if (movementId) choices[slotId] = movementId
  else delete choices[slotId]
  // 日期变化时不复用旧选项；保留其他当天方案的设置，不触及档案。
  return { ...device.planAlternatives, [profileId]: { [day]: choices } }
}

/**
 * 某天的计划：默认按日历星期几取；overrideWeekday（1–7）有效时按它取——调休顺延用。
 * 覆盖值只决定「查方案里的哪一天」，记录与完成度仍然按 dayIso 本身统计。
 */
export function uniqueDayMoves(moves, document) {
  const seen = new Set()
  return (moves || []).filter((move) => {
    const key = canonicalMovementId(move.id, document)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 主动作优先，备选只在未被其它主动作占用时计入。 */
export function ownerForMovement(moves, movementId, document) {
  const key = canonicalMovementId(movementId, document)
  return moves.find((move) => canonicalMovementId(move.id, document) === key)
    || moves.find((move) => move.altId && canonicalMovementId(move.altId, document) === key)
}

export function dayPlan(document, profileId, dayIso, overrideWeekday) {
  const natural = weekdayNumber(dayIso)
  const weekday = Number.isInteger(overrideWeekday) && overrideWeekday >= 1 && overrideWeekday <= 7 ? overrideWeekday : natural
  let scheme = activeScheme(document, profileId)
  const visited = new Set()
  while (scheme?.weekStart && dayIso < scheme.weekStart && scheme.previousSchemeId) {
    visited.add(scheme.id)
    if (visited.has(scheme.previousSchemeId)) break
    const previous = document.plans.find(s => isScheme(s) && s.profileId === profileId && s.id === scheme.previousSchemeId)
    if (!previous) break
    scheme = previous
  }
  const day = scheme ? dayOfWeek(scheme, weekday) : { ...FREE_DAY, moves: [] }
  // 自由日只停用固定任务，不删除模板动作或实际训练记录。
  const distinct = day.isFreeDay ? [] : uniqueDayMoves(day.moves, document)
  const rows = orderedSets(document.sets.filter((set) => set.profileId === profileId && set.day === dayIso))
  const byMove = new Map(distinct.map((move) => [move.id, []]))
  const bySlot = new Map(distinct.map(move => [planSlotId(scheme, weekday, move), move]))
  const byCanonicalSlot = unifiedMovementCatalogEnabled(document) ? new Map(distinct.map(move => [canonicalPlanSlot(planSlotId(scheme, weekday, move), document), move]).filter(([key]) => key)) : null
  const generic = usesExplicitPlanIntent(document.profiles?.find(profile => profile.id === profileId))
  for (const set of rows) {
    const owner = typeof set.planSlotId === 'string' && set.planSlotId
      ? bySlot.get(set.planSlotId) || byCanonicalSlot?.get(canonicalPlanSlot(set.planSlotId, document))
      : generic && Object.hasOwn(set, 'planSlotId') ? undefined : ownerForMovement(distinct, set.movementId, document)
    if (owner) byMove.get(owner.id).push(set)
  }
  const moves = distinct.map((move) => ({
    move, done: generic ? byMove.get(move.id).filter(isCountablePlanSet).length : byMove.get(move.id).length, target: targetSets(move), rows: byMove.get(move.id),
    canAlt: Boolean(move.altId && ownerForMovement(distinct, move.altId, document) === move),
  }))
  return { weekday, naturalWeekday: natural, dayName: DAY_NAMES[weekday], scheme, day, moves }
}

/** 每个固定动作独立封顶，超额组不能填补另一个动作的缺口。 */
export function planCompletion(moves) {
  const counted = moves.filter((entry) => entry.target > 0)
  const total = counted.reduce((sum, entry) => sum + entry.target, 0)
  const done = counted.reduce((sum, entry) => sum + Math.min(entry.done, entry.target), 0)
  const extra = moves.reduce((sum, entry) => sum + Math.max(0, entry.done - (entry.target || 0)), 0)
  const allDone = total > 0 && done === total
  const percent = total ? (allDone ? 100 : Math.min(99, Math.floor(done / total * 100))) : 0
  return { total, done, extra, allDone, percent, full: allDone }
}
