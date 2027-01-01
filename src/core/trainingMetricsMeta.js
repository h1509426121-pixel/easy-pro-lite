// Shared metadata constants and pure normalization helpers for v2 set capture.
// Legacy records omit newer fields; unknown values stay null/'unknown' and are
// never coerced to 0, RIR 2, or midnight timestamps.

export const SET_SCHEMA_VERSION = 2

export const SET_TYPES = Object.freeze(['warmup', 'work', 'unknown'])
export const RECORD_SOURCES = Object.freeze(['live', 'backfill', 'buddy'])
export const TIME_ACCURACIES = Object.freeze(['exact', 'estimated', 'unknown'])

// Optional text is a reason for caution only. Never infer poor performance
// from a lighter session or require a note to use the recovery model.
export function mentionsDeload(set) {
  return /减量|降重|恢复周|轻松练|deload/i.test(set?.note || '')
}

export const RIR_OPTIONS = Object.freeze([
  Object.freeze({ value: 0, capped: false, label: '力竭', shortLabel: '力竭' }),
  Object.freeze({ value: 1, capped: false, label: '1次', shortLabel: '余1' }),
  Object.freeze({ value: 2, capped: false, label: '2次', shortLabel: '余2' }),
  Object.freeze({ value: 3, capped: false, label: '3次', shortLabel: '余3' }),
  Object.freeze({ value: 4, capped: true, label: '4+', shortLabel: '余4+' }),
])

export const WEIGHT_UNIT_FACTORS_TO_KG = Object.freeze({
  kg: 1,
  lb: 0.45359237,
  jin: 0.5,
})

export function normalizeWeightUnit(unit) {
  if (unit === 'kg' || unit === 'lb' || unit === 'jin') return unit
  return null
}

/** Convert only finite non-negative weights between kg, lb, and jin. */
export function convertWeight(value, fromUnit, toUnit = 'kg') {
  if (!Number.isFinite(value) || value < 0) return null
  const from = WEIGHT_UNIT_FACTORS_TO_KG[fromUnit]
  const to = WEIGHT_UNIT_FACTORS_TO_KG[toUnit]
  if (!from || !to) return null
  if (fromUnit === toUnit) return value
  return Math.round(((value * from) / to) * 10000) / 10000
}

/**
 * Normalize set classification without altering legacy meaning.
 * Missing setType stays 'unknown' in v2 analytics while callers needing
 * historical compatibility continue using isCountablePlanSet.
 */
export function normalizeSetType(set) {
  if (set?.setType === 'warmup') return 'warmup'
  if (set?.setType === 'work') return 'work'
  return 'unknown'
}

export function isValidRirValue(value) {
  return Number.isInteger(value) && value >= 0 && value <= 4
}

export function normalizeRir(set) {
  const raw = set?.rir
  if (!isValidRirValue(raw)) {
    return { rir: null, rirCapped: false, label: '', shortLabel: '', bucket: 'missing' }
  }
  const capped = raw === 4 ? (set?.rirCapped !== false) : Boolean(set?.rirCapped)
  const bucket = raw === 0 ? 'failure' : raw === 1 ? 'near-failure' : 'reserve'
  const label = raw === 0 ? '力竭' : capped ? `${raw}+次` : `${raw}次`
  const shortLabel = raw === 0 ? '力竭' : capped ? `余${raw}+` : `余${raw}`
  return { rir: raw, rirCapped: capped, label, shortLabel, bucket }
}

/** Optional compact display suffix for set rows (only renders when explicitly recorded). */
export function setMetaSuffix(set) {
  const parts = []
  if (set?.setType === 'warmup') parts.push('热身')
  const rir = normalizeRir(set)
  if (rir.rir !== null) parts.push(rir.shortLabel)
  if (set?.recordSource === 'backfill') parts.push('补录')
  return parts.join(' · ')
}

/** Validate an ISO instant string (must parse cleanly). */
export function validIsoInstant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)) return false
  const ms = Date.parse(value)
  return Number.isFinite(ms)
}

/** Read current device IANA timezone safely; empty string if unavailable. */
export function localTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  } catch {
    return ''
  }
}

/** Format an ISO instant as local HH:mm in device timezone (or provided tz). */
export function formatClockTime(iso, timezone) {
  if (!validIsoInstant(iso)) return ''
  try {
    const opts = { hour: '2-digit', minute: '2-digit', hour12: false }
    if (timezone) opts.timeZone = timezone
    return new Intl.DateTimeFormat('zh-CN', opts).format(new Date(iso))
  } catch {
    return ''
  }
}

/** Return the local YYYY-MM-DD calendar date of an ISO instant. */
export function calendarDayOfInstant(iso, timezone, formatters) {
  if (!validIsoInstant(iso)) return ''
  try {
    const date = new Date(iso)
    if (timezone) {
      let formatter = formatters?.get(timezone)
      if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-CA', {
          timeZone: timezone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        })
        formatters?.set(timezone, formatter)
      }
      const parts = formatter.formatToParts(date)
      const map = Object.fromEntries(parts.map(p => [p.type, p.value]))
      if (map.year && map.month && map.day) return `${map.year}-${map.month}-${map.day}`
    }
    const y = date.getFullYear()
    const m = String(date.getMonth() + 1).padStart(2, '0')
    const d = String(date.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  } catch {
    return ''
  }
}

/** Filter optional set capture fields so invalid/unknown values are never persisted. */
export function sanitizeSetCaptureFields(input = {}) {
  const out = {}
  if (input.setType === 'warmup' || input.setType === 'work') out.setType = input.setType
  if (isValidRirValue(input.rir)) {
    out.rir = input.rir
    if (input.rir === 4 || input.rirCapped === true) out.rirCapped = true
  } else if (input.rir === null) {
    out.rir = null
    out.rirCapped = null
  }
  if (input.performedAt === null) out.performedAt = null
  else if (validIsoInstant(input.performedAt)) out.performedAt = input.performedAt
  if (validIsoInstant(input.recordedAt)) out.recordedAt = input.recordedAt
  if (RECORD_SOURCES.includes(input.recordSource)) out.recordSource = input.recordSource
  if (TIME_ACCURACIES.includes(input.timeAccuracy)) out.timeAccuracy = input.timeAccuracy
  if (typeof input.timezone === 'string' && input.timezone.length > 0 && input.timezone.length <= 64) {
    out.timezone = input.timezone
  }
  if (typeof input.recordedByProfileId === 'string' && input.recordedByProfileId.trim().length > 0 && input.recordedByProfileId.length <= 128) {
    out.recordedByProfileId = input.recordedByProfileId.trim()
  }
  if (typeof input.sessionId === 'string' && input.sessionId.trim().length > 0 && input.sessionId.length <= 128) {
    out.sessionId = input.sessionId.trim()
  }
  if (typeof input.gymId === 'string' && input.gymId.trim().length > 0 && input.gymId.length <= 128) {
    out.gymId = input.gymId.trim()
  }
  if (Number.isInteger(input.setIndex) && input.setIndex > 0) out.setIndex = input.setIndex
  const unit = normalizeWeightUnit(input.weightUnit)
  if (unit) out.weightUnit = unit
  if (input.loadSnapshot && typeof input.loadSnapshot === 'object' && !Array.isArray(input.loadSnapshot)) {
    out.loadSnapshot = sanitizeLoadSnapshot(input.loadSnapshot)
  }
  if (input.schemaVersion === SET_SCHEMA_VERSION) out.schemaVersion = SET_SCHEMA_VERSION
  return out
}

export function sanitizeLoadSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const num = v => (Number.isFinite(v) && v >= 0 ? v : null)
  const out = {}
  for (const key of ['equipmentCategory', 'manufacturer', 'model']) {
    if (typeof raw[key] === 'string' && raw[key].trim()) out[key] = raw[key].trim().slice(0, 64)
  }
  for (const key of ['barWeightKg', 'baseWeightKg', 'startingResistanceKg', 'minimumIncrementKg']) {
    const val = num(raw[key])
    if (val !== null) out[key] = val
  }
  if (typeof raw.isPerSide === 'boolean') out.isPerSide = raw.isPerSide
  if (typeof raw.isAssisted === 'boolean') out.isAssisted = raw.isAssisted
  if (typeof raw.loadVerified === 'boolean') out.loadVerified = raw.loadVerified
  if (Number.isInteger(raw.loadContextVersion) && raw.loadContextVersion > 0) {
    out.loadContextVersion = raw.loadContextVersion
  }
  const unit = normalizeWeightUnit(raw.weightUnit)
  if (unit) out.weightUnit = unit
  return Object.keys(out).length ? out : undefined
}
