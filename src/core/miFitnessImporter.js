// Dedicated per-metric Mi Fitness CSV & Health Connect JSON parsers + true streaming importer.
// CRITICAL P0 FIX: NO shared cross-metric field priority! Every metric has its own strict parser
// (parseWeightRecord NEVER falls back to bpm/score/calories).
// Streams 90MB+ / 850k-row CSVs in 1MB UTF-8-safe chunks, flushing every 2000 records to disk/callback
// so huge files never pile up in RAM. Supports cross-line quotes, BOM, CRLF/LF, cancellation, and error isolation.

import { HEALTH_PARSER_VERSION, deduplicateHealthRecords, makeHealthRecord } from './healthDataSchema.js'
import { calendarDayOfInstant, convertWeight, localTimeZone } from './trainingMetricsMeta.js'

const CHUNK_SIZE = 1024 * 1024 // 1 MB
const FLUSH_BATCH_SIZE = 2000

/** Parse one RFC-4180 CSV record line (supports escaped doubled quotes). */
export function parseCsvLine(line) {
  const out = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1 }
      else if (ch === '"') inQuotes = false
      else cur += ch
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      out.push(cur); cur = ''
    } else {
      cur += ch
    }
  }
  out.push(cur)
  return out
}

/**
 * Stateful streaming CSV line splitter supporting multi-line quoted fields and CRLF/LF/CR.
 */
function createCsvRecordSplitter() {
  let buf = ''
  let scan = 0
  let inQuotes = false
  return {
    push(chunk, isLast = false) {
      const records = []
      buf += chunk
      let start = 0
      while (scan < buf.length) {
        const ch = buf[scan]
        if (ch === '"') {
          if (inQuotes) {
            if (scan + 1 >= buf.length) {
              if (!isLast) break // wait for next chunk to distinguish "" from closing "
              inQuotes = false
              scan += 1
              continue
            }
            if (buf[scan + 1] === '"') {
              scan += 2
              continue
            }
            inQuotes = false
            scan += 1
            continue
          }
          inQuotes = true
          scan += 1
          continue
        }
        if (!inQuotes && (ch === '\n' || ch === '\r')) {
          if (ch === '\r' && scan + 1 >= buf.length && !isLast) break // wait to check for trailing \n
          records.push(buf.slice(start, scan))
          if (ch === '\r' && buf[scan + 1] === '\n') scan += 2
          else scan += 1
          start = scan
          continue
        }
        scan += 1
      }
      if (start > 0) {
        buf = buf.slice(start)
        scan -= start
      }
      if (isLast && buf.length > 0) {
        records.push(buf)
        buf = ''
        scan = 0
      }
      return records
    },
  }
}

/** Detect file format strictly by headers/content (never filename alone). */
export function detectHealthImportFormat(headersOrFirstLine, fileName = '') {
  const lowerName = String(fileName || '').toLowerCase()
  if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
    return { format: 'unsupported_excel', supported: false, message: '暂未内置 Excel 二进制解析器，请在电脑/手机中另存为 CSV 后导入。' }
  }
  if (lowerName.endsWith('.zip')) {
    return { format: 'unsupported_zip', supported: false, message: '暂未内置 ZIP 解压，请先解压后选择其中的 CSV 文件导入。' }
  }
  const cols = Array.isArray(headersOrFirstLine)
    ? headersOrFirstLine.map(c => String(c || '').replace(/^\uFEFF/, '').trim().toLowerCase())
    : parseCsvLine(String(headersOrFirstLine || '')).map(c => c.replace(/^\uFEFF/, '').trim().toLowerCase())
  const has = name => cols.includes(name)
  if (has('key') && has('time') && has('value') && (has('uid') || has('sid'))) {
    const isAgg = has('tag') || lowerName.includes('aggregated')
    return { format: isAgg ? 'mi_fitness_aggregated' : 'mi_fitness_fitness_data', supported: true }
  }
  if (has('category') && has('time') && has('value')) {
    return { format: 'mi_fitness_sport_record', supported: true }
  }
  if (has('time') && (has('sport_type') || has('type') || has('activity_type')) && has('value')) {
    return { format: 'mi_fitness_sport_record', supported: true }
  }
  if (has('uid') && has('sid') && has('key') && has('value')) {
    return { format: 'mi_fitness_user_records', supported: true }
  }
  return { format: 'unknown', supported: false, message: '未能识别该文件表头；支持小米导出的 CSV（Key/Time/Value 或 Category/Time/Value）以及 JSON 健康记录。' }
}

function toIsoFromTimestamp(raw) {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw > 1e12 ? raw : raw * 1000
    const d = new Date(ms)
    return Number.isFinite(d.getTime()) ? d.toISOString() : null
  }
  const s = String(raw).trim()
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s)
    if (!Number.isFinite(n)) return null
    const ms = n > 1e12 ? n : n * 1000
    const d = new Date(ms)
    return Number.isFinite(d.getTime()) ? d.toISOString() : null
  }
  const ms = Date.parse(s)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function tryParseJson(raw) {
  if (raw && typeof raw === 'object') return raw
  const s = String(raw ?? '').trim()
  if (!s) return null
  if (s.startsWith('{') || s.startsWith('[')) {
    try { return JSON.parse(s) } catch { return null }
  }
  return s
}

/** Strict numeric reader: accepts finite number or clean numeric string; NEVER returns 0 for missing/empty/NaN. */
function strictNum(val) {
  if (val === null || val === undefined || val === '') return null
  if (typeof val === 'number') return Number.isFinite(val) ? val : null
  if (typeof val === 'string') {
    const t = val.trim()
    if (!t || !/^-?\d+(\.\d+)?$/.test(t)) return null
    const n = Number(t)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function pickStrictNumber(obj, allowedKeys) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  for (const k of allowedKeys) {
    if (Object.hasOwn(obj, k)) {
      const n = strictNum(obj[k])
      if (n !== null) return n
    }
  }
  return null
}

// =========================================================================
// Dedicated per-metric parsers (zero cross-metric fallback!)
// =========================================================================

export function parseWeightRecord(parsed, ctx) {
  const unitRaw = (typeof parsed === 'object' && parsed && !Array.isArray(parsed))
    ? String(parsed.unit || parsed.weight_unit || 'kg').toLowerCase()
    : 'kg'
  const unit = unitRaw === 'lb' || unitRaw === 'lbs' ? 'lb' : unitRaw === 'jin' ? 'jin' : 'kg'
  // STRICTLY read weight ONLY — never fall back to bpm, score, calories, etc.
  const rawKgOrUnit = (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
    ? pickStrictNumber(parsed, ['weight', 'weight_kg', 'body_weight'])
    : strictNum(parsed)
  if (rawKgOrUnit === null) return null
  const normalizedKg = unit === 'kg' ? rawKgOrUnit : convertWeight(rawKgOrUnit, unit, 'kg')
  const flags = []
  if (normalizedKg === null || normalizedKg <= 0 || normalizedKg < 20 || normalizedKg > 300) {
    flags.push('anomaly_invalid_weight')
  }
  return makeHealthRecord({
    profileId: ctx.profileId,
    kind: 'weight',
    source: ctx.source || 'mi_fitness_csv',
    sourceId: ctx.sourceId,
    sourceRecordId: `weight:${ctx.baseId}`,
    sourceDeviceId: ctx.sid,
    sourceDeviceModel: (typeof parsed === 'object' && parsed?.device_model) ? String(parsed.device_model) : '',
    day: calendarDayOfInstant(ctx.startIso, ctx.timezone, ctx.formatters),
    startTime: ctx.startIso,
    originalValue: rawKgOrUnit,
    originalUnit: unit,
    normalizedValue: normalizedKg,
    normalizedUnit: 'kg',
    granularity: 'point',
    metricType: 'weight',
    timezone: ctx.timezone,
    qualityFlags: flags,
  })
}

export function parseBodyCompositionRecord(parsed, ctx) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return parseWeightRecord(parsed, ctx)
  }
  const unitRaw = String(parsed.unit || parsed.weight_unit || 'kg').toLowerCase()
  const unit = unitRaw === 'lb' || unitRaw === 'lbs' ? 'lb' : unitRaw === 'jin' ? 'jin' : 'kg'
  const weightRaw = pickStrictNumber(parsed, ['weight', 'weight_kg', 'body_weight'])
  const weightKg = weightRaw === null ? null : (unit === 'kg' ? weightRaw : convertWeight(weightRaw, unit, 'kg'))
  const flags = []
  if (weightKg !== null && (weightKg <= 0 || weightKg < 20 || weightKg > 300)) {
    flags.push('anomaly_invalid_weight')
  }
  const bodyComp = {
    weightKg,
    bmi: pickStrictNumber(parsed, ['bmi']),
    bodyFatRate: pickStrictNumber(parsed, ['body_fat_rate', 'body_fat', 'fat_rate', 'bfr']),
    fatMassKg: pickStrictNumber(parsed, ['fat_mass', 'body_fat_mass']),
    leanBodyMassKg: pickStrictNumber(parsed, ['fat_free_body', 'lean_body_mass', 'lbm']),
    skeletalMuscleKg: pickStrictNumber(parsed, ['skeletal_muscle', 'skeletal_muscle_mass']),
    muscleMassKg: pickStrictNumber(parsed, ['muscle_mass', 'muscle']),
    boneMassKg: pickStrictNumber(parsed, ['bone_mass', 'bone']),
    bodyWaterRate: pickStrictNumber(parsed, ['body_water_rate', 'moisture_rate', 'water_rate']),
    bodyWaterMassKg: pickStrictNumber(parsed, ['body_moisture_mass', 'water_mass', 'body_water_mass']),
    bmr: pickStrictNumber(parsed, ['basal_metabolism', 'bmr']),
    visceralFat: pickStrictNumber(parsed, ['visceral_fat', 'visceral_fat_level', 'vfl']),
    proteinRate: pickStrictNumber(parsed, ['protein_rate', 'protein']),
    bodyAge: pickStrictNumber(parsed, ['body_age', 'metabolic_age']),
    bodyScore: pickStrictNumber(parsed, ['body_score', 'score']),
    bodyType: parsed.body_type !== undefined && parsed.body_type !== null && parsed.body_type !== '' ? String(parsed.body_type) : null,
    segmentalFat: parsed.segmental_fat ?? parsed.fat_distribution ?? null,
    segmentalMuscle: parsed.segmental_muscle ?? parsed.muscle_distribution ?? null,
    limbBalance: parsed.limb_balance ?? null,
    trunkComposition: parsed.trunk_composition ?? null,
  }
  const hasAny = Object.entries(bodyComp).some(([k, v]) => k !== 'bodyType' && v !== null) || bodyComp.bodyType !== null
  if (!hasAny) return null
  return makeHealthRecord({
    profileId: ctx.profileId,
    kind: 'body_comp',
    source: ctx.source || 'mi_scale',
    sourceId: ctx.sourceId,
    sourceRecordId: `body_comp:${ctx.baseId}`,
    sourceDeviceId: ctx.sid,
    sourceDeviceModel: parsed.device_model ? String(parsed.device_model) : '',
    day: calendarDayOfInstant(ctx.startIso, ctx.timezone, ctx.formatters),
    startTime: ctx.startIso,
    originalValue: parsed,
    originalUnit: unit,
    normalizedValue: weightKg, // null when weight missing (NEVER 0 or bpm!)
    normalizedUnit: 'kg',
    granularity: 'point',
    metricType: 'body_comp',
    timezone: ctx.timezone,
    qualityFlags: flags,
    meta: bodyComp,
  })
}

export function parseHeartRateRecord(parsed, ctx) {
  const bpm = (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
    ? pickStrictNumber(parsed, ['bpm', 'heart_rate', 'avg_bpm'])
    : strictNum(parsed)
  if (bpm === null) return null
  const flags = (bpm < 25 || bpm > 250) ? ['anomaly_invalid_hr'] : []
  return makeHealthRecord({
    profileId: ctx.profileId, kind: 'heart_rate', source: ctx.source || 'mi_fitness_csv',
    sourceId: ctx.sourceId, sourceRecordId: `hr:${ctx.baseId}`, sourceDeviceId: ctx.sid,
    day: calendarDayOfInstant(ctx.startIso, ctx.timezone, ctx.formatters), startTime: ctx.startIso,
    originalValue: parsed, originalUnit: 'bpm', normalizedValue: bpm, normalizedUnit: 'bpm',
    granularity: ctx.isAggregated ? 'daily_summary' : 'point', metricType: 'heart_rate',
    timezone: ctx.timezone, qualityFlags: flags,
  })
}

export function parseRestingHeartRateRecord(parsed, ctx) {
  const bpm = (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
    ? pickStrictNumber(parsed, ['bpm', 'rhr', 'resting_heart_rate', 'avg_bpm'])
    : strictNum(parsed)
  if (bpm === null) return null
  const flags = (bpm < 25 || bpm > 160) ? ['anomaly_invalid_rhr'] : []
  return makeHealthRecord({
    profileId: ctx.profileId, kind: 'resting_heart_rate', source: ctx.source || 'mi_fitness_csv',
    sourceId: ctx.sourceId, sourceRecordId: `rhr:${ctx.baseId}`, sourceDeviceId: ctx.sid,
    day: calendarDayOfInstant(ctx.startIso, ctx.timezone, ctx.formatters), startTime: ctx.startIso,
    originalValue: parsed, originalUnit: 'bpm', normalizedValue: bpm, normalizedUnit: 'bpm',
    granularity: 'daily_summary', metricType: 'resting_heart_rate',
    timezone: ctx.timezone, qualityFlags: flags,
  })
}

export function parseStepsRecord(parsed, ctx) {
  const steps = (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
    ? pickStrictNumber(parsed, ['steps', 'step', 'count'])
    : strictNum(parsed)
  if (steps === null || steps < 0) return null
  const isAgg = ctx.isAggregated || (typeof parsed === 'object' && parsed?.granularity === 'daily_summary')
  const flags = steps > 200000 ? ['anomaly_invalid_steps'] : []
  return makeHealthRecord({
    profileId: ctx.profileId, kind: 'steps', source: ctx.source || 'mi_fitness_csv',
    sourceId: ctx.sourceId, sourceRecordId: `steps:${ctx.baseId}`, sourceDeviceId: ctx.sid,
    day: calendarDayOfInstant(ctx.startIso, ctx.timezone, ctx.formatters), startTime: ctx.startIso,
    originalValue: parsed, originalUnit: 'steps', normalizedValue: Math.round(steps), normalizedUnit: 'steps',
    granularity: isAgg ? 'daily_summary' : 'point', metricType: 'steps',
    timezone: ctx.timezone, qualityFlags: flags,
  })
}

export function parseCaloriesRecord(parsed, ctx) {
  const kcal = (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
    ? pickStrictNumber(parsed, ['calories', 'kcal', 'active_calories', 'total_calories'])
    : strictNum(parsed)
  if (kcal === null || kcal < 0) return null
  return makeHealthRecord({
    profileId: ctx.profileId, kind: 'daily_activity', source: ctx.source || 'mi_fitness_csv',
    sourceId: ctx.sourceId, sourceRecordId: `cal:${ctx.baseId}`, sourceDeviceId: ctx.sid,
    day: calendarDayOfInstant(ctx.startIso, ctx.timezone, ctx.formatters), startTime: ctx.startIso,
    originalValue: parsed, originalUnit: 'kcal', normalizedValue: kcal, normalizedUnit: 'kcal',
    granularity: ctx.isAggregated ? 'daily_summary' : 'point', metricType: 'calories',
    timezone: ctx.timezone,
  })
}

export function parseSleepRecord(parsed, ctx) {
  const obj = typeof parsed === 'object' && parsed && !Array.isArray(parsed) ? parsed : null
  const sleepStart = toIsoFromTimestamp(obj?.bedtime ?? obj?.sleep_start ?? obj?.start_time) || ctx.startIso
  const sleepEnd = toIsoFromTimestamp(obj?.wake_up_time ?? obj?.sleep_end ?? obj?.end_time)
  const wakeDay = calendarDayOfInstant(sleepEnd || sleepStart, ctx.timezone, ctx.formatters)
  const durationMin = obj
    ? (pickStrictNumber(obj, ['duration', 'total_duration']) ?? (sleepEnd ? Math.round((Date.parse(sleepEnd) - Date.parse(sleepStart)) / 60000) : null))
    : strictNum(parsed)
  if (durationMin === null && !obj) return null
  // Keep avg_hrv and hrv_median separately as raw vendor definitions (NEVER relabel as RMSSD!).
  const avgHrv = obj ? pickStrictNumber(obj, ['avg_hrv']) : null
  const hrvMedian = obj ? pickStrictNumber(obj, ['hrv_median']) : null
  const flags = ['sleep_day_by_wake_time']
  if (durationMin !== null && (durationMin <= 0 || durationMin > 1440)) flags.push('anomaly_invalid_sleep')
  return makeHealthRecord({
    profileId: ctx.profileId, kind: 'sleep', source: ctx.source || 'mi_fitness_csv',
    sourceId: ctx.sourceId, sourceRecordId: `sleep:${ctx.baseId}`, sourceDeviceId: ctx.sid,
    day: wakeDay, startTime: sleepStart, endTime: sleepEnd,
    originalValue: parsed, originalUnit: 'min',
    normalizedValue: durationMin, normalizedUnit: 'min',
    granularity: sleepEnd ? 'interval' : 'daily_summary', metricType: 'main_sleep',
    timezone: ctx.timezone, qualityFlags: flags,
    meta: obj ? {
      deepMin: pickStrictNumber(obj, ['sleep_deep_duration', 'deep']),
      lightMin: pickStrictNumber(obj, ['sleep_light_duration', 'light']),
      remMin: pickStrictNumber(obj, ['sleep_rem_duration', 'rem']),
      awakeMin: pickStrictNumber(obj, ['sleep_awake_duration', 'awake']),
      awakeCount: pickStrictNumber(obj, ['awake_count']),
      avgHr: pickStrictNumber(obj, ['avg_hr']),
      avgHrv,
      hrvMedian,
      sleepScore: pickStrictNumber(obj, ['sleep_score', 'score']),
    } : null,
  })
}

export function parseHrvRecord(parsed, ctx) {
  if (typeof parsed !== 'object' || !parsed || Array.isArray(parsed)) {
    const val = strictNum(parsed)
    if (val === null) return null
    return makeHealthRecord({
      profileId: ctx.profileId, kind: 'hrv', source: ctx.source || 'mi_fitness_csv',
      sourceId: ctx.sourceId, sourceRecordId: `hrv:vendor:${ctx.baseId}`, sourceDeviceId: ctx.sid,
      day: calendarDayOfInstant(ctx.startIso, ctx.timezone, ctx.formatters), startTime: ctx.startIso,
      originalValue: parsed, originalUnit: 'ms', normalizedValue: val, normalizedUnit: 'ms',
      granularity: 'point', metricType: 'vendor_unspecified', timezone: ctx.timezone,
    })
  }
  const rmssd = pickStrictNumber(parsed, ['rmssd'])
  const sdnn = pickStrictNumber(parsed, ['sdnn'])
  const avgHrv = pickStrictNumber(parsed, ['avg_hrv'])
  const hrvMedian = pickStrictNumber(parsed, ['hrv_median'])
  const generic = pickStrictNumber(parsed, ['hrv', 'value'])
  let metricType = 'vendor_unspecified'
  let val = null
  if (rmssd !== null) { metricType = 'RMSSD'; val = rmssd }
  else if (sdnn !== null) { metricType = 'SDNN'; val = sdnn }
  else if (avgHrv !== null) { metricType = 'avg_hrv'; val = avgHrv }
  else if (hrvMedian !== null) { metricType = 'hrv_median'; val = hrvMedian }
  else if (generic !== null) { metricType = String(parsed.type || 'vendor_unspecified'); val = generic }
  if (val === null) return null
  const flags = (val <= 0 || val > 300) ? ['anomaly_invalid_hrv'] : []
  return makeHealthRecord({
    profileId: ctx.profileId, kind: 'hrv', source: ctx.source || 'mi_fitness_csv',
    sourceId: ctx.sourceId, sourceRecordId: `hrv:${metricType}:${ctx.baseId}`, sourceDeviceId: ctx.sid,
    day: calendarDayOfInstant(ctx.startIso, ctx.timezone, ctx.formatters), startTime: ctx.startIso,
    originalValue: parsed, originalUnit: 'ms', normalizedValue: val, normalizedUnit: 'ms',
    granularity: 'point', metricType, timezone: ctx.timezone, qualityFlags: flags,
  })
}

export function parseStressRecord(parsed, ctx) {
  const val = (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
    ? pickStrictNumber(parsed, ['stress', 'stress_value', 'score', 'value'])
    : strictNum(parsed)
  if (val === null || val < 0 || val > 100) return null
  return makeHealthRecord({
    profileId: ctx.profileId, kind: 'stress', source: ctx.source || 'mi_fitness_csv',
    sourceId: ctx.sourceId, sourceRecordId: `stress:${ctx.baseId}`, sourceDeviceId: ctx.sid,
    day: calendarDayOfInstant(ctx.startIso, ctx.timezone, ctx.formatters), startTime: ctx.startIso,
    originalValue: parsed, originalUnit: 'score', normalizedValue: val, normalizedUnit: 'score',
    granularity: 'point', metricType: 'stress', timezone: ctx.timezone,
  })
}

export function parseSpo2Record(parsed, ctx) {
  const val = (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
    ? pickStrictNumber(parsed, ['spo2', 'oxygen', 'value'])
    : strictNum(parsed)
  if (val === null) return null
  const flags = (val < 50 || val > 100) ? ['anomaly_invalid_spo2'] : []
  return makeHealthRecord({
    profileId: ctx.profileId, kind: 'spo2', source: ctx.source || 'mi_fitness_csv',
    sourceId: ctx.sourceId, sourceRecordId: `spo2:${ctx.baseId}`, sourceDeviceId: ctx.sid,
    day: calendarDayOfInstant(ctx.startIso, ctx.timezone, ctx.formatters), startTime: ctx.startIso,
    originalValue: parsed, originalUnit: '%', normalizedValue: val, normalizedUnit: '%',
    granularity: 'point', metricType: 'spo2', timezone: ctx.timezone, qualityFlags: flags,
  })
}

export function parseWorkoutRecord(parsed, ctx) {
  const obj = typeof parsed === 'object' && parsed && !Array.isArray(parsed) ? parsed : {}
  const durationSec = pickStrictNumber(obj, ['duration']) ?? strictNum(parsed)
  const endIso = toIsoFromTimestamp(obj.end_time) || (durationSec !== null && durationSec >= 0 ? new Date(Date.parse(ctx.startIso) + durationSec * 1000).toISOString() : null)
  return makeHealthRecord({
    profileId: ctx.profileId, kind: 'workout', source: ctx.source || 'mi_fitness_csv',
    sourceId: ctx.sourceId, sourceRecordId: `sport:${ctx.key}:${ctx.baseId}`, sourceDeviceId: ctx.sid,
    day: calendarDayOfInstant(ctx.startIso, ctx.timezone, ctx.formatters), startTime: ctx.startIso, endTime: endIso,
    originalValue: parsed, originalUnit: 'sec',
    normalizedValue: durationSec !== null && durationSec >= 0 ? Math.round((durationSec / 60) * 10) / 10 : null,
    normalizedUnit: 'min', granularity: 'interval', metricType: ctx.key,
    timezone: ctx.timezone, qualityFlags: ['raw_device_sport_label'],
    meta: {
      deviceSportLabel: ctx.key,
      avgHr: pickStrictNumber(obj, ['avg_hrm', 'avg_hr']),
      maxHr: pickStrictNumber(obj, ['max_hrm', 'max_hr']),
      calories: pickStrictNumber(obj, ['calories']),
      steps: pickStrictNumber(obj, ['steps']),
      distanceM: pickStrictNumber(obj, ['distance']),
      trainingLoad: pickStrictNumber(obj, ['training_load']),
    },
  })
}

const SPORT_KEYS = new Set(['indoor_running', 'outdoor_walking', 'strength_training', 'climbing', 'esport', 'running', 'walking', 'cycling', 'swimming', 'elliptical', 'rowing'])
const BODY_COMP_EXTRA_KEYS = ['body_fat_rate', 'body_fat', 'fat_mass', 'fat_free_body', 'skeletal_muscle', 'bone_mass', 'body_moisture_mass', 'body_water_rate', 'basal_metabolism', 'visceral_fat', 'bmi']

/** Strict dispatcher: routes each raw Key to its dedicated parser (returns record or array of records). */
export function mapMiFitnessRow(row, { profileId, sourceId, format, timezone = localTimeZone(), formatters }) {
  const key = String(row.Key || row.key || row.Category || row.category || row.sport_type || row.type || '').trim().toLowerCase()
  if (!key) return null
  const sid = String(row.Sid || row.sid || '').trim()
  const startIso = toIsoFromTimestamp(row.Time ?? row.time ?? row.start_time)
  if (!startIso) return null
  const parsed = tryParseJson(row.Value ?? row.value)
  if (parsed === null || parsed === '') return null

  const ctx = {
    profileId, sourceId, key, sid, startIso, timezone, formatters,
    baseId: `${sid || 'dev'}:${startIso}`,
    isAggregated: format === 'mi_fitness_aggregated',
    source: 'mi_fitness_csv',
  }

  if (key === 'weight' || key === 'body_weight') {
    const isRichBody = parsed && typeof parsed === 'object' && !Array.isArray(parsed) && BODY_COMP_EXTRA_KEYS.some(k => Object.hasOwn(parsed, k))
    if (isRichBody) {
      const comp = parseBodyCompositionRecord(parsed, { ...ctx, source: 'mi_scale' })
      const w = parseWeightRecord(parsed, { ...ctx, source: 'mi_scale' })
      return [comp, w].filter(Boolean)
    }
    return parseWeightRecord(parsed, ctx)
  }
  if (key === 'body_composition' || key === 'body_comp' || key === 'scale') return parseBodyCompositionRecord(parsed, { ...ctx, source: 'mi_scale' })
  if (key === 'heart_rate') return parseHeartRateRecord(parsed, ctx)
  if (key === 'resting_heart_rate') return parseRestingHeartRateRecord(parsed, ctx)
  if (key === 'steps') return parseStepsRecord(parsed, ctx)
  if (key === 'calories') return parseCaloriesRecord(parsed, ctx)
  if (key === 'sleep') return parseSleepRecord(parsed, ctx)
  if (key === 'hrv') return parseHrvRecord(parsed, ctx)
  if (key === 'stress') return parseStressRecord(parsed, ctx)
  if (key === 'spo2') return parseSpo2Record(parsed, ctx)
  if (format === 'mi_fitness_sport_record' || SPORT_KEYS.has(key)) return parseWorkoutRecord(parsed, ctx)
  if (key === 'training_load' || key === 'vitality' || key === 'intensity') {
    const val = (parsed && typeof parsed === 'object') ? pickStrictNumber(parsed, [key, 'value', 'score', 'duration']) : strictNum(parsed)
    if (val === null || val < 0) return null
    return makeHealthRecord({
      profileId, kind: 'daily_activity', source: 'mi_fitness_csv', sourceId,
      sourceRecordId: `${key}:${ctx.baseId}`, sourceDeviceId: sid,
      day: calendarDayOfInstant(startIso, timezone, formatters), startTime: startIso,
      originalValue: parsed, originalUnit: key === 'intensity' ? 'min' : key === 'vitality' ? 'score' : 'load',
      normalizedValue: val, normalizedUnit: key === 'intensity' ? 'min' : key === 'vitality' ? 'score' : 'load',
      granularity: 'daily_summary', metricType: key, timezone,
    })
  }
  return null
}

function appendMapped(target, mapped) {
  if (!mapped) return 0
  if (Array.isArray(mapped)) {
    for (const r of mapped) target.push(r)
    return mapped.length
  }
  target.push(mapped)
  return 1
}

/** Parse CSV text (unit tests & small in-memory imports). */
export function parseMiFitnessCsvText(text, { profileId, sourceId = '', fileName = 'import.csv', timezone = localTimeZone(), maxErrors = 20 } = {}) {
  const splitter = createCsvRecordSplitter()
  const lines = splitter.push(String(text || '').replace(/^\uFEFF/, ''), true)
  const firstNonEmpty = lines.findIndex(l => l.trim().length > 0)
  if (firstNonEmpty < 0) {
    return { ok: false, format: 'empty', message: '文件内容为空', records: [], rowsParsed: 0, rowsSkipped: 0, errors: [], dateRange: null }
  }
  const headers = parseCsvLine(lines[firstNonEmpty]).map(h => h.trim())
  const detected = detectHealthImportFormat(headers, fileName)
  if (!detected.supported) {
    return { ok: false, format: detected.format, message: detected.message, records: [], rowsParsed: 0, rowsSkipped: 0, errors: [], dateRange: null }
  }
  const sid = sourceId || `mi_csv:${fileName}:${Date.now()}`
  const formatters = new Map()
  const records = []
  const errors = []
  let rowsParsed = 0
  let rowsSkipped = 0
  for (let i = firstNonEmpty + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line.trim()) continue
    rowsParsed += 1
    try {
      const values = parseCsvLine(line)
      const rowObj = Object.fromEntries(headers.map((h, idx) => [h, values[idx] ?? '']))
      const added = appendMapped(records, mapMiFitnessRow(rowObj, { profileId, sourceId: sid, format: detected.format, timezone, formatters }))
      if (!added) rowsSkipped += 1
    } catch (error) {
      rowsSkipped += 1
      if (errors.length < maxErrors) errors.push({ line: i + 1, message: String(error?.message || error) })
    }
  }
  const deduped = deduplicateHealthRecords(records)
  const days = deduped.records.map(r => r.day).filter(Boolean).sort()
  return {
    ok: true,
    format: detected.format,
    parserVersion: HEALTH_PARSER_VERSION,
    sourceId: sid,
    fileName,
    rowsParsed,
    rowsSkipped,
    duplicateCount: deduped.duplicateCount,
    records: deduped.records,
    errors,
    dateRange: days.length ? { start: days[0], end: days[days.length - 1] } : null,
    importedAt: new Date().toISOString(),
  }
}

/**
 * True streaming chunked importer for 90MB+ / 850k-row files.
 * - Uses TextDecoder({ stream: true }) so multi-byte UTF-8 never splits mid-character.
 * - Uses stateful quote-aware record splitter so cross-line JSON quotes parse intact.
 * - Flushes batches via `onBatch(records)` every FLUSH_BATCH_SIZE rows so RAM stays flat!
 * - Supports AbortSignal cancellation and batch error reporting.
 */
export async function importHealthFileChunked(file, {
  profileId,
  timezone = localTimeZone(),
  onProgress = null,
  onBatch = null,
  batchSize = FLUSH_BATCH_SIZE,
  signal = null,
  maxPreviewErrors = 20,
} = {}) {
  const fileName = file?.name || 'health-import'
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.zip')) {
    const detected = detectHealthImportFormat([], fileName)
    return { ok: false, format: detected.format, message: detected.message, records: [], rowsParsed: 0, rowsSkipped: 0, errors: [], dateRange: null }
  }
  if (lower.endsWith('.json')) {
    const text = await file.text()
    const res = parseHealthJsonText(text, { profileId, fileName, timezone })
    if (res.ok && onBatch && res.records.length) {
      await onBatch(res.records)
      return { ...res, records: [], flushedCount: res.records.length }
    }
    return res
  }

  const totalSize = file.size || 0
  const sourceId = `mi_csv:${fileName}:${totalSize}:${file.lastModified || 0}:${HEALTH_PARSER_VERSION}`
  // Reuse only within this import; Intl formatters are costly to construct per row.
  const formatters = new Map()
  const decoder = new TextDecoder('utf-8')
  const splitter = createCsvRecordSplitter()
  let offset = 0
  let headers = null
  let format = ''
  let rowsParsed = 0
  let rowsSkipped = 0
  let lineNo = 0
  let minDay = ''
  let maxDay = ''
  let totalEmitted = 0
  const errors = []
  let batch = []
  const kept = onBatch ? null : [] // Only keep full array in RAM when caller has no streaming sink!

  const flushBatch = async () => {
    if (!batch.length) return
    const current = batch
    batch = []
    if (onBatch) await onBatch(current)
    else kept.push(...current)
  }

  while (offset < totalSize) {
    if (signal?.aborted) {
      return { ok: false, aborted: true, format: format || 'aborted', sourceId, message: '已取消导入', rowsParsed, rowsSkipped, flushedCount: totalEmitted, records: [], errors, dateRange: minDay ? { start: minDay, end: maxDay } : null }
    }
    const end = Math.min(totalSize, offset + CHUNK_SIZE)
    const buf = new Uint8Array(await file.slice(offset, end).arrayBuffer())
    const text = decoder.decode(buf, { stream: end < totalSize })
    const lines = splitter.push(text, end === totalSize)

    for (const rawLine of lines) {
      lineNo += 1
      const line = lineNo === 1 ? rawLine.replace(/^\uFEFF/, '') : rawLine
      if (!line.trim()) continue
      if (!headers) {
        headers = parseCsvLine(line).map(h => h.trim())
        const detected = detectHealthImportFormat(headers, fileName)
        if (!detected.supported) {
          return { ok: false, format: detected.format, message: detected.message, records: [], rowsParsed: 0, rowsSkipped: 0, errors: [], dateRange: null }
        }
        format = detected.format
        continue
      }
      rowsParsed += 1
      try {
        const values = parseCsvLine(line)
        const rowObj = Object.fromEntries(headers.map((h, idx) => [h, values[idx] ?? '']))
        const mapped = mapMiFitnessRow(rowObj, { profileId, sourceId, format, timezone, formatters })
        const list = mapped ? (Array.isArray(mapped) ? mapped : [mapped]) : []
        if (!list.length) rowsSkipped += 1
        for (const r of list) {
          if (r.day) {
            if (!minDay || r.day < minDay) minDay = r.day
            if (!maxDay || r.day > maxDay) maxDay = r.day
          }
          batch.push(r)
          totalEmitted += 1
        }
        if (batch.length >= batchSize) await flushBatch()
      } catch (error) {
        rowsSkipped += 1
        if (errors.length < maxPreviewErrors) errors.push({ line: lineNo, message: String(error?.message || error) })
      }
    }
    offset = end
    if (onProgress) onProgress({ loaded: offset, total: totalSize, ratio: totalSize ? offset / totalSize : 1, rowsParsed, records: totalEmitted })
    await new Promise(resolve => setTimeout(resolve, 0))
  }

  await flushBatch()
  if (!headers) return { ok: false, format: 'empty', message: '文件内容为空', records: [], rowsParsed: 0, rowsSkipped: 0, errors: [], dateRange: null }

  if (onBatch) {
    return {
      ok: true,
      streamed: true,
      format,
      parserVersion: HEALTH_PARSER_VERSION,
      sourceId,
      fileName,
      rowsParsed,
      rowsSkipped,
      duplicateCount: 0, // Deduplicated inside store batch sink.
      flushedCount: totalEmitted,
      records: [],
      errors,
      dateRange: minDay ? { start: minDay, end: maxDay } : null,
      importedAt: new Date().toISOString(),
    }
  }
  const deduped = deduplicateHealthRecords(kept)
  return {
    ok: true,
    format,
    parserVersion: HEALTH_PARSER_VERSION,
    sourceId,
    fileName,
    rowsParsed,
    rowsSkipped,
    duplicateCount: deduped.duplicateCount,
    records: deduped.records,
    errors,
    dateRange: minDay ? { start: minDay, end: maxDay } : null,
    importedAt: new Date().toISOString(),
  }
}

/** Parse generic JSON health arrays or Easy Pro / Health Connect exports. */
export function parseHealthJsonText(text, { profileId, fileName = 'health.json', timezone = localTimeZone() } = {}) {
  let parsed
  try {
    parsed = JSON.parse(String(text || ''))
  } catch {
    return { ok: false, format: 'invalid_json', message: 'JSON 格式无效，请检查文件。', records: [], rowsParsed: 0, rowsSkipped: 0, errors: [], dateRange: null }
  }
  const sourceId = `json:${fileName}:${Date.now()}`
  const rows = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.records)
      ? parsed.records
      : (Array.isArray(parsed?.sleepRecords) || Array.isArray(parsed?.hrvRecords) || Array.isArray(parsed?.dailyActivity))
        ? [
            ...(parsed.sleepRecords || []).map(r => ({ ...r, kind: 'sleep' })),
            ...(parsed.hrvRecords || []).map(r => ({ ...r, kind: 'hrv' })),
            ...(parsed.dailyActivity || []).map(r => ({ ...r, kind: 'daily_activity' })),
            ...(parsed.workouts || []).map(r => ({ ...r, kind: 'workout' })),
            ...(parsed.heartRateSummary || []).map(r => ({ ...r, kind: 'resting_heart_rate' })),
            ...(parsed.bodyMeasurements || []).map(r => ({ ...r, kind: 'body_comp' })),
          ]
        : null
  if (!rows) {
    return { ok: false, format: 'unknown_json', message: '未找到可导入的健康记录数组（records / sleepRecords 等）。', records: [], rowsParsed: 0, rowsSkipped: 0, errors: [], dateRange: null }
  }
  const records = []
  let rowsSkipped = 0
  rows.forEach((r, idx) => {
    const rec = makeHealthRecord({
      ...r,
      profileId,
      source: r?.source || 'mi_fitness_json',
      sourceId,
      sourceRecordId: r?.sourceRecordId || r?.id || `row-${idx}`,
      timezone: r?.timezone || timezone,
    })
    if (rec) records.push(rec)
    else rowsSkipped += 1
  })
  const deduped = deduplicateHealthRecords(records)
  const days = deduped.records.map(r => r.day).filter(Boolean).sort()
  return {
    ok: true,
    format: 'health_json',
    parserVersion: HEALTH_PARSER_VERSION,
    sourceId,
    fileName,
    rowsParsed: rows.length,
    rowsSkipped,
    duplicateCount: deduped.duplicateCount,
    records: deduped.records,
    errors: [],
    dateRange: days.length ? { start: days[0], end: days[days.length - 1] } : null,
    importedAt: new Date().toISOString(),
  }
}
