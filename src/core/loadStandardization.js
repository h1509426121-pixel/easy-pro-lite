// Unified equipment load description and standardization engine.
// Never assumes an unverified barbell weight or converts machine stacks into
// free-weight equivalents. Raw input weight and mode are always preserved.
import { EQUIPMENT_BY_ID, canonicalMovementId, isDistance, isTimed } from './movements.js'
import { convertWeight, normalizeWeightUnit, sanitizeLoadSnapshot } from './trainingMetricsMeta.js'

export const LOAD_ALGORITHM_VERSION = 'load-std-v1'

export const EQUIPMENT_CATEGORIES = Object.freeze([
  'barbell',
  'smith',
  'dumbbell',
  'plate-loaded',
  'selectorized',
  'cable',
  'weight-stack',
  'assisted-pullup',
  'assisted-dip',
  'bodyweight',
  'weighted-bodyweight',
  'unilateral',
  'timed',
  'distance',
])

export const EQUIPMENT_CATEGORY_LABELS = Object.freeze({
  barbell: '自由杠铃',
  smith: '史密斯机',
  dumbbell: '哑铃',
  'plate-loaded': '双侧加片器械',
  selectorized: '固定器械',
  cable: '绳索器械',
  'weight-stack': '配重片器械',
  'assisted-pullup': '辅助引体向上',
  'assisted-dip': '辅助双杠臂屈伸',
  bodyweight: '自重训练',
  'weighted-bodyweight': '自重加负重',
  unilateral: '单侧训练动作',
  timed: '计时训练',
  distance: '距离训练',
})

const FREE_BARBELL_SLUGS = new Set([
  'bench-press', 'barbell-curl', 'barbell-row', 'barbell-overhead-press',
  'deadlift', 'barbell-squat', 'barbell-incline-press', 'barbell-hip-thrust',
  'barbell-romanian-deadlift', 'barbell-decline-press', 'barbell-close-grip-press',
  'barbell-skull-crusher', 'sumo-deadlift',
])

/** Infer equipment load category without guessing weights. */
export function equipmentCategoryFor(equipmentOrId, movementId = '', mode = '', perSide = false) {
  const canonical = canonicalMovementId(movementId)
  if (isTimed(canonical)) return 'timed'
  if (isDistance(canonical)) return 'distance'
  if (canonical === 'preset:assisted-pull-up') return 'assisted-pullup'
  if (canonical === 'preset:assisted-dip') return 'assisted-dip'
  if (mode === 'assisted') return 'assisted-pullup'
  if (mode === 'dumbbell') return 'dumbbell'
  if (mode === 'body') return 'bodyweight'

  const item = typeof equipmentOrId === 'string' ? EQUIPMENT_BY_ID[equipmentOrId] : equipmentOrId
  const name = `${item?.name || ''} ${item?.actionName || ''} ${item?.category || ''}`
  if (/史密斯/.test(name) || canonical.startsWith('preset:smith-')) return 'smith'
  if (/绳索|飞鸟架|龙门架|下拉|划船/.test(name) && /绳索|龙门架|下拉/.test(name)) return 'cable'
  if (/辅助/.test(name) && /双杠/.test(name)) return 'assisted-dip'
  if (/辅助/.test(name)) return 'assisted-pullup'
  if (/哑铃/.test(name)) return 'dumbbell'
  if (item?.category === '自由' || (canonical.startsWith('preset:') && FREE_BARBELL_SLUGS.has(canonical.slice(7)))) {
    if (mode === 'total' || mode === 'plates' || mode === 'bar') return 'barbell'
  }
  if (mode === 'plates') return 'plate-loaded'
  if (perSide) return 'unilateral'
  if (item?.id) return /插销|配重/.test(name) ? 'weight-stack' : 'selectorized'
  return ''
}

/** Freeze verified equipment spec onto a new set snapshot so future edits never rewrite history. */
export function buildLoadSnapshot(spec, { equipmentId = '', movementId = '', mode = '', perSide = false } = {}) {
  const category = spec?.equipmentCategory || equipmentCategoryFor(equipmentId, movementId, mode, perSide)
  const raw = {
    ...(category ? { equipmentCategory: category } : {}),
    ...(spec?.manufacturer ? { manufacturer: spec.manufacturer } : {}),
    ...(spec?.model ? { model: spec.model } : {}),
    ...(Number.isFinite(spec?.barWeightKg) && spec.barWeightKg >= 0 ? { barWeightKg: spec.barWeightKg } : {}),
    ...(Number.isFinite(spec?.baseWeightKg) && spec.baseWeightKg >= 0 ? { baseWeightKg: spec.baseWeightKg } : {}),
    ...(Number.isFinite(spec?.startingResistanceKg) && spec.startingResistanceKg >= 0 ? { startingResistanceKg: spec.startingResistanceKg } : {}),
    ...(Number.isFinite(spec?.minimumIncrementKg) && spec.minimumIncrementKg > 0 ? { minimumIncrementKg: spec.minimumIncrementKg } : {}),
    ...(spec?.weightUnit ? { weightUnit: spec.weightUnit } : {}),
    ...(typeof spec?.isPerSide === 'boolean' ? { isPerSide: spec.isPerSide } : {}),
    ...(mode === 'assisted' || spec?.isAssisted === true ? { isAssisted: true } : {}),
    loadVerified: Boolean(spec?.loadVerified),
    loadContextVersion: Number.isInteger(spec?.loadContextVersion) && spec.loadContextVersion > 0 ? spec.loadContextVersion : 1,
  }
  // Only persist snapshot if user actually verified specs (avoid bloat on unverified legacy saves).
  if (!spec || (!spec.loadVerified && !Number.isFinite(spec.barWeightKg) && !Number.isFinite(spec.baseWeightKg) && !Number.isFinite(spec.startingResistanceKg))) {
    return undefined
  }
  return sanitizeLoadSnapshot(raw)
}

/**
 * Standardize a set's load strictly from raw record + its frozen snapshot (or optional
 * explicitly passed verified spec for read-time preview). Never mutates input or assumes
 * an unverified 20kg barbell.
 */
export function standardizeSetLoad(set, { specOverride = null, bodyWeightKg = null } = {}) {
  const rawWeight = Number.isFinite(set?.weight) ? set.weight : null
  const rawUnit = normalizeWeightUnit(set?.weightUnit) || 'kg'
  const weightKg = rawWeight === null ? null : convertWeight(rawWeight, rawUnit, 'kg')
  const mode = set?.mode || ''
  const snapshot = set?.loadSnapshot || specOverride || null
  const category = snapshot?.equipmentCategory || equipmentCategoryFor(set?.equipmentId, set?.movementId, mode, Boolean(set?.perSide))
  const perSide = Boolean(set?.perSide)
  const verifiedSpec = Boolean(snapshot?.loadVerified)
  const base = {
    algorithmVersion: LOAD_ALGORITHM_VERSION,
    rawWeight,
    rawUnit,
    mode,
    perSide,
    equipmentCategory: category || null,
    standardizedKg: null,
    comparableKey: set?.equipmentId ? `eq:${set.equipmentId}` : set?.loadContext ? `ctx:${set.loadContext}` : mode === 'body' ? 'body' : 'unmarked',
    isAssisted: mode === 'assisted' || category === 'assisted-pullup' || category === 'assisted-dip',
    isDumbbellPerHand: mode === 'dumbbell',
    verified: false,
    reason: '',
  }

  if (isTimed(set?.movementId) || isDistance(set?.movementId)) {
    return { ...base, reason: 'non_load_metric' }
  }
  if (mode === 'body' || mode === 'bar') {
    const bw = Number.isFinite(bodyWeightKg) && bodyWeightKg > 0 ? bodyWeightKg : null
    if (mode === 'bar') {
      const bar = verifiedSpec && Number.isFinite(snapshot?.barWeightKg) ? snapshot.barWeightKg : null
      if (bar === null) return { ...base, reason: 'bar_weight_unverified' }
      return { ...base, standardizedKg: bar, verified: true, reason: 'verified_empty_bar' }
    }
    return { ...base, standardizedKg: bw, verified: bw !== null, reason: bw !== null ? 'bodyweight_same_day' : 'bodyweight_only' }
  }
  if (weightKg === null) return { ...base, reason: 'missing_weight' }

  if (mode === 'assisted' || base.isAssisted) {
    // Keep assistance separate; effective resistance requires verified same-day bodyweight.
    const bw = Number.isFinite(bodyWeightKg) && bodyWeightKg > 0 ? bodyWeightKg : null
    const netKg = bw !== null ? Math.max(0, Math.round((bw - weightKg) * 100) / 100) : null
    return {
      ...base,
      assistanceKg: weightKg,
      effectiveBodyweightKg: netKg,
      standardizedKg: netKg,
      verified: bw !== null,
      reason: bw !== null ? 'assisted_with_bodyweight' : 'assistance_only',
    }
  }

  if (mode === 'dumbbell') {
    // Never silently double dumbbell weights; standardize per single dumbbell.
    return { ...base, standardizedKg: weightKg, verified: true, reason: 'per_dumbbell' }
  }

  if (mode === 'total') {
    // Total weight explicitly includes bar/machine base when user entered total load.
    return { ...base, standardizedKg: weightKg, verified: true, reason: 'entered_total' }
  }

  if (mode === 'plates') {
    const plateTotalKg = perSide ? weightKg * 2 : weightKg
    const baseKg = verifiedSpec
      ? (Number.isFinite(snapshot?.barWeightKg) ? snapshot.barWeightKg
        : Number.isFinite(snapshot?.baseWeightKg) ? snapshot.baseWeightKg
          : Number.isFinite(snapshot?.startingResistanceKg) ? snapshot.startingResistanceKg : null)
      : null
    if (baseKg === null) {
      return {
        ...base,
        addedPlateKg: plateTotalKg,
        standardizedKg: null,
        verified: false,
        reason: category === 'barbell' ? 'bar_weight_unverified' : 'base_weight_unverified',
      }
    }
    return {
      ...base,
      addedPlateKg: plateTotalKg,
      baseWeightKg: baseKg,
      standardizedKg: Math.round((baseKg + plateTotalKg) * 100) / 100,
      verified: true,
      reason: perSide ? 'base_plus_both_sides' : 'base_plus_plates_total',
    }
  }

  return { ...base, reason: 'unsupported_mode' }
}
