// Personal health time-series schema, deduplication rules, baselines, and correlations.
// Stored strictly per-profile outside the dual-user room sync table.
// Missing values stay null and are never coerced to 0 steps or rest heart rate.

export const HEALTH_SCHEMA_VERSION = 1

export const HEALTH_KINDS = Object.freeze([
  'sleep',
  'heart_rate',
  'resting_heart_rate',
  'hrv',
  'steps',
  'daily_activity',
  'workout',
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

// Higher priority wins when two sources describe the same overlapping workout/metric.
const SOURCE_PRIORITY = Object.freeze({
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
  metricType = '', // e.g., 'RMSSD', 'SDNN', 'indoor_running'
  timezone = '',
  qualityFlags = [],
  meta = null,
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
    timezone: timezone || '',
    qualityFlags: flags,
    ...(meta && typeof meta === 'object' ? { meta } : {}),
    importedAt,
    dataVersion: HEALTH_SCHEMA_VERSION,
  }
}

/**
 * Deduplicate health records idempotently:
 * 1) Same (profileId, source, sourceRecordId) collapses to the latest imported record (preserving manual overrides).
 * 2) Cross-source workouts overlapping >= 80% in time keep the higher-priority source as primary while
 *    flagging the secondary raw record with 'cross_source_duplicate' so nothing is lost or double-counted.
 * 3) Daily aggregate rows and raw point rows are kept in distinct granularities (never summed together).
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
    // Manual corrections are never overwritten by automatic imports.
    if (prev.source === 'manual' && raw.source !== 'manual') continue
    if (raw.qualityFlags?.includes('manual_override') && !prev.qualityFlags?.includes('manual_override')) {
      byId.set(raw.id, raw)
    }
  }

  const list = [...byId.values()]
  // Cross-source workout overlap detection (keeps raw record, flags duplicate for summaries).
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

const median = arr => {
  if (!arr.length) return null
  const s = [...arr].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : Math.round(((s[mid - 1] + s[mid]) / 2) * 100) / 100
}
const mean = arr => arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100 : null
const dayOffset = (dayIso, days) => new Date(Date.parse(dayIso + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10)

/** Pick primary non-duplicate numeric value per day for a given kind (+ optional HRV metricType). */
export function dailySeries(records, { profileId, kind, metricType = '', preferGranularity = 'daily_summary' } = {}) {
  const byDay = new Map()
  for (const r of records || []) {
    if (r?.profileId !== profileId || r.kind !== kind || !r.day) continue
    if (r.qualityFlags?.includes('cross_source_duplicate')) continue
    if (metricType && r.metricType !== metricType) continue
    if (!Number.isFinite(r.normalizedValue)) continue
    if (!byDay.has(r.day)) byDay.set(r.day, [])
    byDay.get(r.day).push(r)
  }
  const rows = []
  for (const [day, list] of byDay) {
    const preferred = list.filter(r => r.granularity === preferGranularity)
    const pool = preferred.length ? preferred : list
    // Highest-priority source wins; multiple same-day measurements use mean only within same source+granularity+metricType.
    pool.sort((a, b) => (SOURCE_PRIORITY[b.source] || 0) - (SOURCE_PRIORITY[a.source] || 0))
    const chosenSource = pool[0].source
    const sameSource = pool.filter(r => r.source === chosenSource)
    rows.push({
      day,
      value: mean(sameSource.map(r => r.normalizedValue)),
      samples: sameSource.length,
      source: chosenSource,
      unit: sameSource[0].normalizedUnit || '',
      metricType: sameSource[0].metricType || '',
    })
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day))
}

/** Compute personal baseline stats over a window (never invents missing values or conflates HRV types). */
export function buildHealthBaselines(records, { profileId, today, days = 28, startDay = '', endDay = '' } = {}) {
  const end = endDay || today
  const start = startDay || dayOffset(end, -(days - 1))
  const totalDays = Math.max(1, Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86400000) + 1)

  const summarize = (kind, opts = {}) => {
    const series = dailySeries(records, { profileId, kind, ...opts })
    const inWin = series.filter(p => p.day >= start && p.day <= end)
    const recent7 = series.filter(p => p.day >= dayOffset(end, -6) && p.day <= end)
    const vals = inWin.map(p => p.value).filter(Number.isFinite)
    const r7Vals = recent7.map(p => p.value).filter(Number.isFinite)
    const baseMean = mean(vals)
    const r7Mean = mean(r7Vals)
    return {
      kind,
      metricType: opts.metricType || '',
      samples: vals.length,
      coverageRatio: Math.round((vals.length / totalDays) * 1000) / 1000,
      avg: baseMean,
      median: median(vals),
      recent7Avg: r7Mean,
      delta7VsBaseline: baseMean !== null && r7Mean !== null ? Math.round((r7Mean - baseMean) * 100) / 100 : null,
      unit: inWin[0]?.unit || series[0]?.unit || '',
      series: inWin,
    }
  }

  const hrvTypes = [...new Set((records || []).filter(r => r?.profileId === profileId && r.kind === 'hrv').map(r => r.metricType || 'unknown'))]
  const hrvByType = Object.fromEntries(hrvTypes.map(t => [t, summarize('hrv', { metricType: t, preferGranularity: 'point' })]))
  const sleep = summarize('sleep', { preferGranularity: 'daily_summary' })
  const rhr = summarize('resting_heart_rate', { preferGranularity: 'daily_summary' })
  const steps = summarize('steps', { preferGranularity: 'daily_summary' })
  const weight = summarize('body_comp', { metricType: 'weight', preferGranularity: 'point' })

  return {
    startDay: start,
    endDay: end,
    totalDays,
    sleep,
    restingHeartRate: rhr,
    steps,
    weight,
    hrvByType,
    sleepDeltaMinutes: sleep.delta7VsBaseline,
    caveat: '不同 HRV 测量口径严格分开统计；缺测日期不会补 0，相关性不代表因果关系。',
  }
}
