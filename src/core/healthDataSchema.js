// Personal health time-series schema, metric definition table, deduplication rules,
// per-metric aggregation (NEVER averages intraday steps!), and non-overlapping baselines.
// Stored strictly per-profile outside the dual-user room sync table.
// Missing values stay null and are never coerced to 0 steps, 0kg, or rest heart rate.

export const HEALTH_SCHEMA_VERSION = 2
export const HEALTH_PARSER_VERSION = 'mi-parser-v2'

export const HEALTH_KINDS = Object.freeze([
  'sleep',
  'heart_rate',
  'resting_heart_rate',
  'hrv',
  'steps',
  'daily_activity',
  'workout',
  'weight',
  'body_comp',
  'spo2',
  'stress',
  'respiration',
  'blood_pressure',
])

export const HEALTH_SOURCES = Object.freeze([
  'manual',
  'health_connect',
  'mi_fitness_csv',
  'mi_fitness_json',
  'mi_scale',
  'google_drive_import',
  'easy_pro_live',
  'easy_pro_backfill',
  'ai_estimate',
])

// Higher priority wins when two sources cover the same day/overlapping interval.
export const SOURCE_PRIORITY = Object.freeze({
  manual: 100,
  easy_pro_live: 95,
  easy_pro_backfill: 90,
  health_connect: 80,
  mi_scale: 75,
  mi_fitness_csv: 70,
  mi_fitness_json: 70,
  google_drive_import: 60,
  ai_estimate: 10,
})

// Explicit per-metric definition table preventing cross-metric aggregation bugs.
export const METRIC_DEFINITIONS = Object.freeze({
  steps: Object.freeze({
    metricType: 'steps', unit: 'steps', granularity: 'point',
    aggregationMethod: 'sum_intraday_or_summary', deduplicationStrategy: 'source_record_id_then_timestamp',
    timestampPolicy: 'local_calendar_day', validRange: [0, 200000],
  }),
  calories: Object.freeze({
    metricType: 'calories', unit: 'kcal', granularity: 'point',
    aggregationMethod: 'sum_intraday_or_summary', deduplicationStrategy: 'source_record_id_then_timestamp',
    timestampPolicy: 'local_calendar_day', validRange: [0, 20000],
  }),
  daily_activity: Object.freeze({
    metricType: 'daily_activity', unit: 'unit', granularity: 'daily_summary',
    aggregationMethod: 'prefer_daily_summary', deduplicationStrategy: 'source_record_id',
    timestampPolicy: 'local_calendar_day', validRange: [0, 200000],
  }),
  heart_rate: Object.freeze({
    metricType: 'heart_rate', unit: 'bpm', granularity: 'point',
    aggregationMethod: 'time_weighted_mean', deduplicationStrategy: 'source_record_id_then_timestamp',
    timestampPolicy: 'instant_utc_to_local_day', validRange: [25, 250],
  }),
  resting_heart_rate: Object.freeze({
    metricType: 'resting_heart_rate', unit: 'bpm', granularity: 'daily_summary',
    aggregationMethod: 'prefer_daily_summary', deduplicationStrategy: 'source_record_id',
    timestampPolicy: 'local_calendar_day', validRange: [25, 160],
  }),
  hrv: Object.freeze({
    metricType: 'hrv', unit: 'ms', granularity: 'point',
    aggregationMethod: 'by_metric_type_mean', deduplicationStrategy: 'source_record_id_and_metric_type',
    timestampPolicy: 'local_calendar_day', validRange: [1, 300],
  }),
  sleep: Object.freeze({
    metricType: 'sleep', unit: 'min', granularity: 'interval',
    aggregationMethod: 'union_duration', deduplicationStrategy: 'overlap_merge',
    timestampPolicy: 'wake_up_local_day', validRange: [1, 1440],
  }),
  workout: Object.freeze({
    metricType: 'workout', unit: 'min', granularity: 'interval',
    aggregationMethod: 'union_duration', deduplicationStrategy: 'cross_source_overlap_80pct',
    timestampPolicy: 'start_local_day', validRange: [0.5, 1440],
  }),
  weight: Object.freeze({
    metricType: 'weight', unit: 'kg', granularity: 'point',
    aggregationMethod: 'representative_daily', deduplicationStrategy: 'keep_all_same_day_select_standard',
    timestampPolicy: 'local_calendar_day', validRange: [20, 300],
  }),
  body_comp: Object.freeze({
    metricType: 'body_comp', unit: 'kg', granularity: 'point',
    aggregationMethod: 'representative_daily', deduplicationStrategy: 'keep_all_same_day_select_standard',
    timestampPolicy: 'local_calendar_day', validRange: [0, 300],
  }),
  spo2: Object.freeze({
    metricType: 'spo2', unit: '%', granularity: 'point',
    aggregationMethod: 'distribution', deduplicationStrategy: 'source_record_id_then_timestamp',
    timestampPolicy: 'local_calendar_day', validRange: [50, 100],
  }),
  stress: Object.freeze({
    metricType: 'stress', unit: 'score', granularity: 'point',
    aggregationMethod: 'mean', deduplicationStrategy: 'source_record_id_then_timestamp',
    timestampPolicy: 'local_calendar_day', validRange: [0, 100],
  }),
  respiration: Object.freeze({
    metricType: 'respiration', unit: 'rpm', granularity: 'point',
    aggregationMethod: 'mean', deduplicationStrategy: 'source_record_id_then_timestamp',
    timestampPolicy: 'local_calendar_day', validRange: [4, 60],
  }),
  blood_pressure: Object.freeze({
    metricType: 'blood_pressure', unit: 'mmHg', granularity: 'point',
    aggregationMethod: 'distribution', deduplicationStrategy: 'source_record_id',
    timestampPolicy: 'local_calendar_day', validRange: [30, 300],
  }),
})

export const RECOVERY_TAGS = Object.freeze(['感冒/生病', '熬夜', '出差', '饮酒', '情绪压力', '月经期', '其他'])
export const JOINT_AREAS = Object.freeze(['肩关节', '肘关节', '手腕', '颈部', '腰部', '髋部', '膝关节', '脚踝', '其他'])
export const MEASURE_CONDITIONS = Object.freeze(['晨起空腹', '饭前', '饭后', '训练前', '训练后', '未知'])

export function healthRecordId({ profileId, source, sourceRecordId }) {
  return `${profileId}:${source}:${sourceRecordId}`
}

/** Build a normalized, traceable health record without dropping raw values/units. */
export function makeHealthRecord({
  profileId,
  kind,
  source,
  sourceId = '',
  sourceRecordId,
  sourceDeviceId = '',
  sourceDeviceModel = '',
  day,
  startTime = null,
  endTime = null,
  originalValue = null,
  originalUnit = '',
  normalizedValue = null,
  normalizedUnit = '',
  granularity = 'point', // 'point' | 'interval' | 'daily_summary'
  metricType = '', // e.g., 'RMSSD', 'SDNN', 'avg_hrv', 'hrv_median', 'vendor_unspecified', 'indoor_running'
  measureCondition = '',
  timezone = '',
  qualityFlags = [],
  meta = null,
  parserVersion = HEALTH_PARSER_VERSION,
  importedAt = new Date().toISOString(),
}) {
  if (!profileId || !HEALTH_KINDS.includes(kind) || !source || !sourceRecordId) return null
  const flags = [...new Set((Array.isArray(qualityFlags) ? qualityFlags : []).filter(Boolean))]
  return {
    id: healthRecordId({ profileId, source, sourceRecordId }),
    profileId,
    kind,
    source,
    sourceId: sourceId || `${source}:${day || 'batch'}`,
    sourceRecordId: String(sourceRecordId),
    sourceDeviceId: sourceDeviceId || '',
    sourceDeviceModel: sourceDeviceModel || '',
    day: typeof day === 'string' ? day : '',
    startTime: startTime || null,
    endTime: endTime || null,
    originalValue,
    originalUnit: originalUnit || '',
    normalizedValue,
    normalizedUnit: normalizedUnit || '',
    granularity,
    metricType: metricType || '',
    ...(measureCondition ? { measureCondition } : {}),
    timezone: timezone || '',
    qualityFlags: flags,
    ...(meta && typeof meta === 'object' ? { meta } : {}),
    parserVersion,
    importedAt,
    dataVersion: HEALTH_SCHEMA_VERSION,
  }
}

export const isAnomalyRecord = (r) => Boolean(r?.qualityFlags?.some(f => f.startsWith('anomaly_')))

/**
 * Deduplicate health records idempotently:
 * 1) Same id collapses to existing manual override or latest parsed version.
 * 2) Cross-source workouts overlapping >= 80% keep higher-priority source as primary while
 *    flagging the secondary raw record with 'cross_source_duplicate' (never dropped!).
 */
export function deduplicateHealthRecords(records) {
  const byId = new Map()
  let duplicateCount = 0
  for (const raw of records || []) {
    if (!raw?.id || !raw.profileId) continue
    const prev = byId.get(raw.id)
    if (!prev) {
      byId.set(raw.id, raw)
      continue
    }
    duplicateCount += 1
    if (prev.source === 'manual' && raw.source !== 'manual') continue
    if (raw.qualityFlags?.includes('manual_override') && !prev.qualityFlags?.includes('manual_override')) {
      byId.set(raw.id, raw)
      continue
    }
    // Allow newer parser version to replace older erroneous parsed values safely.
    if (raw.parserVersion && prev.parserVersion && raw.parserVersion !== prev.parserVersion && !prev.qualityFlags?.includes('manual_override')) {
      byId.set(raw.id, raw)
    }
  }

  const list = [...byId.values()]
  const workouts = list.filter(r => r.kind === 'workout' && r.startTime && r.endTime)
    .sort((a, b) => (SOURCE_PRIORITY[b.source] || 0) - (SOURCE_PRIORITY[a.source] || 0) || a.startTime.localeCompare(b.startTime))
  const accepted = []
  for (const w of workouts) {
    const s = Date.parse(w.startTime)
    const e = Date.parse(w.endTime)
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue
    const overlap = accepted.find(a => {
      if (a.profileId !== w.profileId || a.source === w.source) return false
      const as = Date.parse(a.startTime)
      const ae = Date.parse(a.endTime)
      const inter = Math.min(e, ae) - Math.max(s, as)
      const minLen = Math.min(e - s, ae - as)
      return inter > 0 && minLen > 0 && inter / minLen >= 0.8
    })
    if (overlap) {
      w.qualityFlags = [...new Set([...(w.qualityFlags || []), 'cross_source_duplicate'])]
    } else {
      accepted.push(w)
    }
  }
  return { records: list, duplicateCount }
}

const round2 = v => Math.round(v * 100) / 100
const median = arr => {
  if (!arr.length) return null
  const s = [...arr].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : round2((s[mid - 1] + s[mid]) / 2)
}
const mean = arr => arr.length ? round2(arr.reduce((a, b) => a + b, 0) / arr.length) : null
const stdDev = arr => {
  if (arr.length < 2) return null
  const avg = arr.reduce((a, b) => a + b, 0) / arr.length
  return round2(Math.sqrt(arr.reduce((s, v) => s + (v - avg) ** 2, 0) / (arr.length - 1)))
}
const dayOffset = (dayIso, days) => new Date(Date.parse(dayIso + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10)

/** Merge overlapping [startMs, endMs] intervals and return total duration in minutes. */
export function unionIntervalMinutes(items) {
  const intervals = []
  for (const r of items) {
    const s = r.startTime ? Date.parse(r.startTime) : NaN
    const e = r.endTime ? Date.parse(r.endTime) : NaN
    if (Number.isFinite(s) && Number.isFinite(e) && e > s) intervals.push([s, e])
  }
  if (!intervals.length) {
    // Fallback if records carry duration scalar without interval endpoints (take max to avoid double-summing dupes).
    const vals = items.map(r => r.normalizedValue).filter(Number.isFinite)
    return vals.length ? Math.max(...vals) : null
  }
  intervals.sort((a, b) => a[0] - b[0])
  const merged = [intervals[0]]
  for (let i = 1; i < intervals.length; i += 1) {
    const cur = intervals[i]
    const last = merged[merged.length - 1]
    if (cur[0] <= last[1]) last[1] = Math.max(last[1], cur[1])
    else merged.push(cur)
  }
  const totalMs = merged.reduce((sum, [s, e]) => sum + (e - s), 0)
  return Math.round((totalMs / 60000) * 10) / 10
}

/** Deduplicate intraday increment points inside the same source by timestamp (or sourceRecordId). */
function dedupSameSourcePoints(list) {
  const seen = new Map()
  for (const r of list) {
    const key = r.startTime ? `${r.sourceDeviceId || ''}:${r.startTime}:${r.metricType || ''}` : r.id
    if (!seen.has(key)) seen.set(key, r)
    else {
      const prev = seen.get(key)
      // Prefer larger non-negative value only if identical timestamp had updated partial bucket.
      if (Number.isFinite(r.normalizedValue) && Number.isFinite(prev.normalizedValue) && r.normalizedValue > prev.normalizedValue) {
        seen.set(key, r)
      }
    }
  }
  return [...seen.values()]
}

const conditionRank = (r) => {
  if (r.measureCondition === '晨起空腹') return 4
  if (r.measureCondition === '饭前') return 3
  if (r.source === 'manual') return 2
  return 1
}

/**
 * Aggregate a single day's records strictly following METRIC_DEFINITIONS.
 * - Intraday steps / calories -> SUM (NEVER mean!).
 * - Prefers daily_summary over raw points when both exist for same source/day (no double-counting!).
 * - Never sums different sources/devices together; tracks sourceConflict metadata transparently.
 * - Excludes anomaly records (e.g. weight === 0) from numeric aggregation.
 */
export function aggregateDayRecords(kind, dayRecords, { metricType = '' } = {}) {
  const valid = (dayRecords || []).filter(r => {
    if (!r || r.kind !== kind) return false
    if (r.qualityFlags?.includes('cross_source_duplicate')) return false
    if (isAnomalyRecord(r)) return false
    if (metricType && r.metricType !== metricType) return false
    return Number.isFinite(r.normalizedValue)
  })
  if (!valid.length) return null

  // Partition by source so two devices are never summed together!
  const bySource = new Map()
  for (const r of valid) {
    if (!bySource.has(r.source)) bySource.set(r.source, [])
    bySource.get(r.source).push(r)
  }
  const sourceSummaries = []
  for (const [source, list] of bySource) {
    const summaries = list.filter(r => r.granularity === 'daily_summary')
    const points = list.filter(r => r.granularity !== 'daily_summary')
    let value = null
    let method = ''
    let sampleCount = 0
    let extra = {}

    if (kind === 'steps' || (kind === 'daily_activity' && metricType === 'calories')) {
      if (summaries.length) {
        // Prefer highest/latest daily summary without adding raw intraday rows!
        value = Math.max(...summaries.map(r => r.normalizedValue))
        method = 'daily_summary'
        sampleCount = summaries.length
      } else {
        // Check if rows are cumulative counters vs intraday increments.
        const isCumulative = points.some(r => r.qualityFlags?.includes('cumulative_counter'))
        const deduped = dedupSameSourcePoints(points)
        if (isCumulative) {
          value = Math.round(Math.max(...deduped.map(r => r.normalizedValue)))
          method = 'cumulative_max'
        } else {
          value = Math.round(deduped.reduce((sum, r) => sum + r.normalizedValue, 0))
          method = 'sum_intraday'
        }
        sampleCount = deduped.length
      }
    } else if (kind === 'sleep' || kind === 'workout') {
      if (kind === 'sleep' && summaries.length && !summaries.some(r => r.startTime && r.endTime)) {
        value = Math.max(...summaries.map(r => r.normalizedValue))
        method = 'daily_summary'
        sampleCount = summaries.length
      } else {
        const target = summaries.length ? summaries : points
        value = unionIntervalMinutes(target)
        method = 'union_duration'
        sampleCount = target.length
      }
    } else if (kind === 'weight' || kind === 'body_comp') {
      const sorted = [...list].sort((a, b) => conditionRank(b) - conditionRank(a) || String(a.startTime || '').localeCompare(String(b.startTime || '')))
      value = sorted[0].normalizedValue
      method = 'representative_daily'
      sampleCount = list.length
      extra = { selectedId: sorted[0].id, measureCondition: sorted[0].measureCondition || '', deviceId: sorted[0].sourceDeviceId || '' }
    } else if (kind === 'resting_heart_rate' || (kind === 'daily_activity' && metricType !== 'calories')) {
      const pool = summaries.length ? summaries : points
      value = mean(pool.map(r => r.normalizedValue))
      method = summaries.length ? 'daily_summary' : 'mean'
      sampleCount = pool.length
    } else if (kind === 'heart_rate') {
      const pool = summaries.length ? summaries : dedupSameSourcePoints(points)
      const vals = pool.map(r => r.normalizedValue).sort((a, b) => a - b)
      value = mean(vals)
      method = 'sample_mean'
      sampleCount = vals.length
      extra = { min: vals[0], max: vals[vals.length - 1], median: median(vals) }
    } else if (kind === 'spo2') {
      const vals = list.map(r => r.normalizedValue).sort((a, b) => a - b)
      value = mean(vals)
      method = 'distribution'
      sampleCount = vals.length
      extra = { min: vals[0], max: vals[vals.length - 1], median: median(vals) }
    } else {
      // HRV (already filtered by metricType), stress, respiration, etc.
      const pool = summaries.length ? summaries : points
      value = mean(pool.map(r => r.normalizedValue))
      method = summaries.length ? 'daily_summary' : 'mean'
      sampleCount = pool.length
    }

    if (value !== null) {
      sourceSummaries.push({
        source,
        priority: SOURCE_PRIORITY[source] || 0,
        value,
        method,
        samples: sampleCount,
        unit: list[0].normalizedUnit || METRIC_DEFINITIONS[kind]?.unit || '',
        metricType: list[0].metricType || metricType || '',
        ...extra,
      })
    }
  }
  if (!sourceSummaries.length) return null
  // Prefer higher priority; when equal priority, prefer more complete coverage.
  sourceSummaries.sort((a, b) => b.priority - a.priority || b.samples - a.samples)
  const chosen = sourceSummaries[0]
  const conflicts = sourceSummaries.slice(1).filter(s => Math.abs(s.value - chosen.value) > 0.01)
  return {
    day: valid[0].day,
    value: chosen.value,
    samples: chosen.samples,
    source: chosen.source,
    method: chosen.method,
    unit: chosen.unit,
    metricType: chosen.metricType,
    ...(chosen.min !== undefined ? { min: chosen.min, max: chosen.max, median: chosen.median } : {}),
    ...(chosen.measureCondition ? { measureCondition: chosen.measureCondition } : {}),
    ...(chosen.deviceId ? { deviceId: chosen.deviceId } : {}),
    sourceConflict: conflicts.length > 0,
    alternateSources: conflicts.map(c => ({ source: c.source, value: c.value, samples: c.samples, method: c.method })),
  }
}

/** Pick primary per-day series respecting per-metric aggregation rules (SUM for steps!). */
export function dailySeries(records, { profileId, kind, metricType = '' } = {}) {
  const byDay = new Map()
  for (const r of records || []) {
    if (r?.profileId !== profileId || r.kind !== kind || !r.day) continue
    if (r.qualityFlags?.includes('cross_source_duplicate')) continue
    if (isAnomalyRecord(r)) continue
    if (metricType && r.metricType !== metricType) continue
    if (!Number.isFinite(r.normalizedValue)) continue
    if (!byDay.has(r.day)) byDay.set(r.day, [])
    byDay.get(r.day).push(r)
  }
  const rows = []
  for (const [, list] of byDay) {
    const agg = aggregateDayRecords(kind, list, { metricType })
    if (agg) rows.push(agg)
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day))
}

/**
 * Compute personal baseline stats using NON-OVERLAPPING windows:
 * recent 7d = [end-6 .. end], reference baseline = [end-days-6 .. end-7].
 * Strictly separates HRV metric types (RMSSD vs SDNN vs avg_hrv vs hrv_median vs vendor_unspecified).
 */
export function buildHealthBaselines(records, { profileId, today, days = 28, startDay = '', endDay = '' } = {}) {
  const end = endDay || today
  const refEnd = dayOffset(end, -7)
  const refStart = startDay && startDay <= refEnd ? startDay : dayOffset(refEnd, -(days - 1))
  const recentStart = dayOffset(end, -6)
  const totalRefDays = Math.max(1, Math.round((Date.parse(refEnd + 'T00:00:00Z') - Date.parse(refStart + 'T00:00:00Z')) / 86400000) + 1)

  const summarize = (kind, opts = {}) => {
    const series = dailySeries(records, { profileId, kind, ...opts })
    const inRef = series.filter(p => p.day >= refStart && p.day <= refEnd)
    const inRecent7 = series.filter(p => p.day >= recentStart && p.day <= end)
    // If no prior baseline exists yet (e.g. brand-new user with 1–7 days), expose overall window stats cleanly while keeping delta null.
    const pool = inRef.length ? inRef : series.filter(p => p.day >= recentStart && p.day <= end)
    const vals = pool.map(p => p.value).filter(Number.isFinite)
    const r7Vals = inRecent7.map(p => p.value).filter(Number.isFinite)
    const refMean = mean(inRef.map(p => p.value).filter(Number.isFinite))
    const r7Mean = mean(r7Vals)
    const sources = [...new Set(pool.map(p => p.source))]
    const devices = [...new Set(pool.map(p => p.deviceId).filter(Boolean))]
    // HRV aggregates do not expose device IDs. Check source consistency here
    // against raw samples and export only the result, never a new identifier.
    const hrvDevices = kind === 'hrv' ? new Set((records || [])
      .filter(r => r?.profileId === profileId && r.kind === kind && r.metricType === opts.metricType &&
        r.day >= refStart && r.day <= end)
      .map(r => r.sourceDeviceId || '')) : null
    return {
      kind,
      ...(hrvDevices ? { consistentDevice: hrvDevices.size === 1 && !hrvDevices.has('') } : {}),
      metricType: opts.metricType || '',
      baselineWindow: inRef.length ? { start: refStart, end: refEnd } : null,
      recentWindow: { start: recentStart, end },
      samples: vals.length,
      totalDaysInWindow: inRef.length ? totalRefDays : 7,
      coverageRatio: round2(vals.length / (inRef.length ? totalRefDays : 7)),
      missingRatio: round2(Math.max(0, 1 - vals.length / (inRef.length ? totalRefDays : 7))),
      avg: mean(vals),
      median: median(vals),
      stdDev: stdDev(vals),
      recent7Avg: r7Mean,
      delta7VsBaseline: refMean !== null && r7Mean !== null ? round2(r7Mean - refMean) : null,
      sourceConflictDays: series.filter(p => p.sourceConflict && p.day >= refStart && p.day <= end).length,
      sources,
      devices,
      unit: pool[0]?.unit || inRecent7[0]?.unit || '',
      quality: inRef.length >= 14 ? 'good' : vals.length >= 7 ? 'limited' : vals.length > 0 ? 'sparse' : 'missing',
      series: series.filter(p => p.day >= refStart && p.day <= end),
    }
  }

  const hrvTypes = [...new Set((records || []).filter(r => r?.profileId === profileId && r.kind === 'hrv').map(r => r.metricType || 'vendor_unspecified'))]
  const hrvByType = Object.fromEntries(hrvTypes.map(t => [t, summarize('hrv', { metricType: t })]))
  const sleep = summarize('sleep')
  const rhr = summarize('resting_heart_rate')
  const steps = summarize('steps')
  const weight = summarize('weight')
  const bodyCompWeight = summarize('body_comp', { metricType: 'weight' })
  const effectiveWeight = weight.samples > 0 ? weight : bodyCompWeight

  return {
    startDay: refStart,
    endDay: end,
    totalDays: totalRefDays,
    sleep,
    restingHeartRate: rhr,
    steps,
    weight: effectiveWeight,
    hrvByType,
    sleepDeltaMinutes: sleep.delta7VsBaseline,
    caveat: '最近7天与此前基线窗口不重叠；不同 HRV 口径（RMSSD/SDNN/avg_hrv/hrv_median/厂商未说明）严格分开；缺测不补 0；相关性不代表因果。',
  }
}
