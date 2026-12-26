// Non-identifying weekly experience diagnostics. This store is independent
// of training documents, cloud sync and owner/profile selection. It counts
// only after a plain-language notice is shown and while reporting is not
// explicitly stopped. No historical usage becomes reportable.
import { version } from '../../package.json'

const STORAGE_KEY = 'easypro.experience.v1'
const CONSENT_KEY = 'easypro.experience.consent.v1'
const NOTICED_KEY = 'easypro.experience.noticed.v1'
const COUNT_CAP = 10000
const SECONDS_CAP = 604800
const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const MAX_WEEKS = 8
const MAX_STORED_CHARS = 32768
const KEYS = new Set([
  'training_open', 'map_open', 'data_open', 'plan_open',
  'set_open', 'set_save_ok', 'set_save_fail', 'set_save_cancel',
  'set_clicks', 'set_seconds', 'set_timed_ok', 'storage_error', 'sync_error',
])
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const cap = key => key === 'set_seconds' ? SECONDS_CAP : COUNT_CAP
const empty = (generation = null) => ({ v: 1, generation, weeks: [] })
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
let revoked = false // Fail closed in this page even if persisting revocation fails.
let inFlight = null
let activeAbort = null

function monday(now = Date.now()) {
  try {
    const date = new Date(now)
    date.setUTCHours(0, 0, 0, 0)
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
    const result = date.toISOString().slice(0, 10)
    return date.getUTCFullYear() >= 2020 && date.getUTCFullYear() <= 2100 ? result : null
  } catch { return null }
}

function validWeek(value, now) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !now) return false
  const timestamp = Date.parse(value + 'T00:00:00Z')
  return Number.isFinite(timestamp) && monday(timestamp) === value &&
    value <= now && timestamp >= Date.parse(now + 'T00:00:00Z') - MAX_WEEKS * WEEK_MS
}

function validateMetrics(input) {
  if (!isObject(input)) return null
  const entries = Object.entries(input)
  if (!entries.length || entries.length > KEYS.size) return null
  const clean = {}
  for (const [key, val] of entries) {
    if (!KEYS.has(key) || !Number.isSafeInteger(val) || val < 0 || val > cap(key)) return null
    if (val > 0) clean[key] = val
  }
  return Object.keys(clean).length ? clean : null
}

function cleanWeeks(weeks, sharing, now) {
  if (!Array.isArray(weeks)) return []
  const seenWeeks = new Set()
  const seenIds = new Set()
  const clean = []
  for (const entry of weeks) {
    if (!isObject(entry) || !validWeek(entry.week_start, now) || typeof entry.app_version !== 'string' ||
      !VERSION.test(entry.app_version)) continue
    const metrics = validateMetrics(entry.metrics)
    if (!metrics) continue
    const key = entry.week_start + '/' + entry.app_version
    if (seenWeeks.has(key)) continue
    if (sharing) {
      if (typeof entry.report_id !== 'string' || !UUID.test(entry.report_id) ||
        seenIds.has(entry.report_id) || typeof entry.sealed !== 'boolean') continue
      seenIds.add(entry.report_id)
      clean.push({ week_start: entry.week_start, app_version: entry.app_version, metrics,
        report_id: entry.report_id, sealed: entry.sealed })
    } else {
      // Keep only the current week's local aggregates; never retain a report
      // identifier or an outbox item on a non-sharing installation.
      if (entry.week_start !== now) continue
      clean.push({ week_start: entry.week_start, app_version: entry.app_version, metrics })
    }
    seenWeeks.add(key)
  }
  return clean.sort((a, b) => a.week_start.localeCompare(b.week_start)).slice(-MAX_WEEKS)
}

function parse(raw, now, generation) {
  if (raw == null) return empty(generation)
  if (typeof raw !== 'string' || raw.length > MAX_STORED_CHARS) return empty(generation)
  try {
    const data = JSON.parse(raw)
    if (!isObject(data) || data.v !== 1 || data.generation !== generation ||
      !Array.isArray(data.weeks)) return empty(generation)
    return { v: 1, generation, weeks: cleanWeeks(data.weeks, Boolean(generation), now) }
  } catch { return empty(generation) }
}

function storage() {
  try { return typeof window === 'undefined' ? null : window.localStorage ?? null }
  catch { return null }
}

const validGeneration = value => typeof value === 'string' && UUID.test(value) ? value : null

function readConsent() {
  try {
    const store = storage()
    if (!store) return null
    // An explicit preference ALWAYS takes precedence, including a durable
    // stop ('off'). Automatic initialization writes only the other key, so
    // even a stale tab cannot overwrite an explicit stop.
    const explicit = store.getItem(CONSENT_KEY)
    const generation = validGeneration(explicit === null ? store.getItem(NOTICED_KEY) : explicit)
    return { store, generation: revoked ? null : generation, explicit }
  } catch { return null }
}

function read(now = monday()) {
  try {
    const consent = readConsent()
    if (!consent || !now) return null
    // The authoritative consent lives in a different key. A stale write to
    // the queue may lose diagnostic counts, but can never grant itself
    // upload permission or move counts across consent generations.
    const state = parse(consent.store.getItem(STORAGE_KEY), now, consent.generation)
    return readConsent()?.generation === consent.generation ? state : null
  } catch { return null }
}

function write(state) {
  try {
    const consent = readConsent()
    if (!consent || consent.generation !== state.generation) return false
    consent.store.setItem(STORAGE_KEY, JSON.stringify(state))
    return readConsent()?.generation === state.generation
  } catch { return false }
}

function randomReportId() {
  // A random, one-report identifier is for idempotent delivery only. There
  // is no persistent installation, profile, owner or session identifier.
  try {
    const id = globalThis.crypto?.randomUUID?.()
    return typeof id === 'string' && UUID.test(id) ? id : null
  } catch { return null }
}

export function readUsageSharing() {
  return Boolean(readConsent()?.generation)
}

// Call only once the notice has actually been displayed in the ordinary
// onboarding/update/feedback settings context. No acknowledgement tap is
// needed. Returns the effective reporting state, not a user consent claim.
export function markUsageNoticeShown() {
  const before = readConsent()
  if (!before || revoked) return false
  if (before.explicit !== null || before.generation) return Boolean(before.generation)
  const generation = randomReportId()
  if (!generation) return false
  try {
    // A concurrent explicit stop is still authoritative. Don't ever touch
    // CONSENT_KEY from this automatic path.
    before.store.setItem(NOTICED_KEY, generation)
    return readUsageSharing()
  } catch { return false }
}

export function setUsageSharing(enabled) {
  if (typeof enabled !== 'boolean') return false
  const store = storage()
  if (!enabled) {
    revoked = true
    if (!store) { activeAbort?.abort(); return false }
    // A missing preference is eligible for initialization after a notice,
    // so removing it is NOT a valid opt-out. Persist a stop sentinel first.
    let persisted = false
    try {
      store.setItem(CONSENT_KEY, 'off')
      persisted = store.getItem(CONSENT_KEY) === 'off'
    } catch {}
    if (!persisted) {
      // A zero-length value is also an explicit, durable stop and may
      // succeed when storage quota prevents writing the longer sentinel.
      try {
        store.setItem(CONSENT_KEY, '')
        persisted = store.getItem(CONSENT_KEY) === ''
      } catch {}
    }
    activeAbort?.abort()
    // Make a best-effort queue cleanup even if writing the explicit stop
    // failed. On failure reporting stays off in this page, and the caller
    // receives false so it can report that the preference wasn't saved.
    try { store.removeItem(STORAGE_KEY) }
    catch { try { store.setItem(STORAGE_KEY, JSON.stringify(empty())) } catch {} }
    if (persisted) revoked = false
    return persisted
  }
  const before = readConsent()
  if (!store || !before) return false
  if (before.generation) return true
  // Deliberate re-activation creates a new LOCAL generation. It is not an
  // installation or tracking identifier and is never included in reports.
  const generation = randomReportId()
  if (!generation) return false
  try {
    store.setItem(CONSENT_KEY, generation)
    if (store.getItem(CONSENT_KEY) !== generation) return false
    revoked = false
    return true
  } catch { return false }
}

export function recordUsage(key, increment = 1) {
  if (typeof key !== 'string' || !KEYS.has(key) || !Number.isSafeInteger(increment) || increment <= 0) return false
  const week = monday()
  const state = read(week)
  if (!state?.generation || !week || !VERSION.test(version)) return false
  let entry = state.weeks.find(item => item.week_start === week && item.app_version === version)
  if (entry?.sealed) return false // A backward clock change cannot mutate a submitted report.
  if (!entry) {
    entry = { week_start: week, app_version: version, metrics: {} }
    if (state.generation) {
      const reportId = randomReportId()
      if (!reportId) return false
      entry.report_id = reportId
      entry.sealed = false
    }
    state.weeks.push(entry)
  }
  entry.metrics[key] = Math.min(cap(key), (entry.metrics[key] ?? 0) + Math.min(cap(key), increment))
  state.weeks = cleanWeeks(state.weeks, Boolean(state.generation), week)
  return write(state)
}

function payload(entry) {
  return { report_id: entry.report_id, app_version: entry.app_version, week_start: entry.week_start,
    metrics: { ...entry.metrics } }
}

async function flush(sendReport) {
  if (typeof sendReport !== 'function') return 0
  const week = monday()
  const state = read(week)
  if (!state?.generation || !week) return 0
  const eligible = state.weeks.filter(entry => entry.week_start < week)
  if (!eligible.length) return 0
  // Seal immutable payloads durably BEFORE any request can escape this
  // device. On failed/lost ACK the original random report_id is retried.
  eligible.forEach(entry => { entry.sealed = true })
  if (!write(state)) return 0
  let acked = 0
  for (const entry of eligible) {
    const current = read()
    if (current?.generation !== state.generation || !current.weeks.some(row => row.report_id === entry.report_id && row.sealed)) break
    const controller = new AbortController()
    activeAbort = controller
    const browser = typeof window === 'undefined' ? null : window
    const onStorage = event => {
      if (event.key === null ||
        (event.key === CONSENT_KEY || event.key === NOTICED_KEY) &&
        readConsent()?.generation !== state.generation) controller.abort()
    }
    try { browser?.addEventListener?.('storage', onStorage) } catch {}
    try {
      if (readConsent()?.generation !== state.generation || controller.signal.aborted) break
      const report = current.weeks.find(row => row.report_id === entry.report_id)
      const result = await sendReport(payload(report), { signal: controller.signal })
      if (result !== true || controller.signal.aborted) break
      // Merge acknowledgements into the freshest local state rather than
      // overwriting counts collected while a request was in progress.
      const latest = read()
      if (latest?.generation !== state.generation) break
      const index = latest.weeks.findIndex(row => row.report_id === entry.report_id)
      if (index === -1) break
      latest.weeks.splice(index, 1)
      if (!write(latest)) break
      acked++
    } catch { break }
    finally {
      try { browser?.removeEventListener?.('storage', onStorage) } catch {}
      if (activeAbort === controller) activeAbort = null
    }
  }
  return acked
}

export function flushUsageReports(sendReport) {
  if (inFlight) return inFlight
  // Deferring one microtask sets the lock before any caller-supplied
  // transport can re-enter the flush function.
  inFlight = Promise.resolve().then(() => flush(sendReport)).catch(() => 0)
    .finally(() => { inFlight = null })
  return inFlight
}
