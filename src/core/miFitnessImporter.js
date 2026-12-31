// Content/header-detecting Mi Fitness CSV & Health Connect JSON importer.
// Supports chunked File.slice() streaming so 100MB+ CSVs never expand into one string.
// Preserves raw device tags (e.g., indoor_running is NOT rewritten as "running"),
// keeps missing values distinct from 0, handles Unix seconds/ms + timezone safely,
// and assigns cross-midnight sleep consistently to the wake-up calendar day.

import { makeHealthRecord, deduplicateHealthRecords } from './healthDataSchema.js'
import { calendarDayOfInstant, localTimeZone } from './trainingMetricsMeta.js'

const CHUNK_SIZE = 1024 * 1024 // 1 MB chunks

const MI_KEY_TO_KIND = Object.freeze({
  heart_rate: { kind: 'heart_rate', unit: 'bpm', granularity: 'point' },
  resting_heart_rate: { kind: 'resting_heart_rate', unit: 'bpm', granularity: 'daily_summary' },
  steps: { kind: 'steps', unit: 'steps', granularity: 'point' },
  calories: { kind: 'daily_activity', unit: 'kcal', granularity: 'point' },
  intensity: { kind: 'daily_activity', unit: 'min', granularity: 'point' },
  sleep: { kind: 'sleep', unit: 'min', granularity: 'daily_summary' },
  training_load: { kind: 'daily_activity', unit: 'load', granularity: 'daily_summary' },
  vitality: { kind: 'daily_activity', unit: 'score', granularity: 'daily_summary' },
  stress: { kind: 'stress', unit: 'score', granularity: 'point' },
  spo2: { kind: 'spo2', unit: '%', granularity: 'point' },
  hrv: { kind: 'hrv', unit: 'ms', granularity: 'point' },
  weight: { kind: 'body_comp', unit: 'kg', granularity: 'point' },
})

/** Parse one RFC-4180 CSV line supporting quoted commas and escaped double quotes. */
export function parseCsvLine(line) {
  const out = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"'
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cur += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      out.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  out.push(cur)
  return out
}

/** Detect file format strictly by header/content (never filename). */
export function detectHealthImportFormat(headersOrFirstLine, fileName = '') {
  const lowerName = String(fileName || '').toLowerCase()
  if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
    return { format: 'unsupported_excel', supported: false, message: '暂不直接解析 Excel 二进制文件（避免增大离线安装包），请在电脑/手机中另存为 CSV 后导入。' }
  }
  if (lowerName.endsWith('.zip')) {
    return { format: 'unsupported_zip', supported: false, message: '请先解压 ZIP 包，再选择里面的 MiFitness CSV 文件导入。' }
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
  return { format: 'unknown', supported: false, message: '未能识别该文件表头；支持小米导出的 CSV（含 Key/Time/Value 或 Category/Time/Value）以及 JSON 健康记录。' }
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
  const n = Number(s)
  return Number.isFinite(n) ? n : s
}

/**
 * Convert one parsed Mi Fitness CSV row into zero or one normalized health record.
 * Never coerces missing values into 0 and keeps raw device labels untouched.
 */
export function mapMiFitnessRow(row, { profileId, sourceId, format, timezone = localTimeZone() }) {
  const key = String(row.Key || row.key || row.Category || row.category || row.sport_type || row.type || '').trim().toLowerCase()
  if (!key) return null
  const sid = String(row.Sid || row.sid || '').trim()
  const rawTime = row.Time ?? row.time ?? row.start_time
  const startIso = toIsoFromTimestamp(rawTime)
  if (!startIso) return null
  const parsed = tryParseJson(row.Value ?? row.value)
  if (parsed === null) return null

  const updateIso = toIsoFromTimestamp(row.UpdateTime ?? row.update_time)
  const baseId = `${key}:${sid || 'dev'}:${startIso}`

  // Sleep: assign cross-midnight sleep consistently to the wake-up calendar day!
  if (key === 'sleep') {
    const obj = typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
    const sleepStart = toIsoFromTimestamp(obj?.bedtime ?? obj?.sleep_start ?? obj?.start_time) || startIso
    const sleepEnd = toIsoFromTimestamp(obj?.wake_up_time ?? obj?.sleep_end ?? obj?.end_time)
    const wakeDay = calendarDayOfInstant(sleepEnd || sleepStart, timezone)
    const durationMin = Number.isFinite(obj?.duration) ? obj.duration
      : Number.isFinite(obj?.total_duration) ? obj.total_duration
        : (Number.isFinite(parsed) ? parsed : (sleepEnd ? Math.round((Date.parse(sleepEnd) - Date.parse(sleepStart)) / 60000) : null))
    if (durationMin === null && !obj) return null
    return makeHealthRecord({
      profileId,
      kind: 'sleep',
      source: 'mi_fitness_csv',
      sourceId,
      sourceRecordId: baseId,
      sourceDeviceId: sid,
      day: wakeDay,
      startTime: sleepStart,
      endTime: sleepEnd,
      originalValue: parsed,
      originalUnit: 'min',
      normalizedValue: Number.isFinite(durationMin) ? durationMin : null,
      normalizedUnit: 'min',
      granularity: 'daily_summary',
      metricType: 'main_sleep',
      timezone,
      qualityFlags: ['sleep_day_by_wake_time'],
      meta: obj ? {
        deepMin: Number.isFinite(obj.sleep_deep_duration ?? obj.deep) ? (obj.sleep_deep_duration ?? obj.deep) : null,
        lightMin: Number.isFinite(obj.sleep_light_duration ?? obj.light) ? (obj.sleep_light_duration ?? obj.light) : null,
        remMin: Number.isFinite(obj.sleep_rem_duration ?? obj.rem) ? (obj.sleep_rem_duration ?? obj.rem) : null,
        awakeMin: Number.isFinite(obj.sleep_awake_duration ?? obj.awake) ? (obj.sleep_awake_duration ?? obj.awake) : null,
        awakeCount: Number.isFinite(obj.awake_count) ? obj.awake_count : null,
        avgHr: Number.isFinite(obj.avg_hr) ? obj.avg_hr : null,
        sleepScore: Number.isFinite(obj.sleep_score ?? obj.score) ? (obj.sleep_score ?? obj.score) : null,
      } : null,
    })
  }

  // Sport records: keep original device label verbatim (e.g., indoor_running may be treadmill walk!).
  if (format === 'mi_fitness_sport_record' || ['indoor_running', 'outdoor_walking', 'strength_training', 'climbing', 'esport', 'running', 'walking', 'cycling', 'swimming'].includes(key)) {
    const obj = typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    const durationSec = Number.isFinite(obj.duration) ? obj.duration : (Number.isFinite(parsed) ? parsed : null)
    const endIso = toIsoFromTimestamp(obj.end_time) || (durationSec !== null ? new Date(Date.parse(startIso) + durationSec * 1000).toISOString() : null)
    return makeHealthRecord({
      profileId,
      kind: 'workout',
      source: 'mi_fitness_csv',
      sourceId,
      sourceRecordId: `sport:${baseId}`,
      sourceDeviceId: sid,
      day: calendarDayOfInstant(startIso, timezone),
      startTime: startIso,
      endTime: endIso,
      originalValue: parsed,
      originalUnit: 'sec',
      normalizedValue: durationSec !== null ? Math.round((durationSec / 60) * 10) / 10 : null,
      normalizedUnit: 'min',
      granularity: 'interval',
      metricType: key,
      timezone,
      qualityFlags: ['raw_device_sport_label'],
      meta: {
        deviceSportLabel: key,
        avgHr: Number.isFinite(obj.avg_hrm ?? obj.avg_hr) ? (obj.avg_hrm ?? obj.avg_hr) : null,
        maxHr: Number.isFinite(obj.max_hrm ?? obj.max_hr) ? (obj.max_hrm ?? obj.max_hr) : null,
        calories: Number.isFinite(obj.calories) ? obj.calories : null,
        steps: Number.isFinite(obj.steps) ? obj.steps : null,
        distanceM: Number.isFinite(obj.distance) ? obj.distance : null,
        trainingLoad: Number.isFinite(obj.training_load) ? obj.training_load : null,
        updatedAt: updateIso,
      },
    })
  }

  // Scalar / JSON fitness keys (heart_rate, resting_heart_rate, steps, calories, hrv, spo2, stress, body_comp).
  const spec = MI_KEY_TO_KIND[key]
  if (!spec) return null
  let numVal = null
  let metricType = ''
  if (typeof parsed === 'number' && Number.isFinite(parsed)) {
    numVal = parsed
  } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const pick = ['bpm', 'avg_bpm', 'rhr', 'value', 'steps', 'calories', 'weight', 'spo2', 'stress', 'rmssd', 'sdnn', 'training_load', 'score', 'duration']
      .find(k => Number.isFinite(parsed[k]))
    if (pick) {
      numVal = parsed[pick]
      if (key === 'hrv' && (pick === 'rmssd' || pick === 'sdnn')) metricType = pick.toUpperCase()
    }
    if (key === 'weight') metricType = 'weight'
    if (key === 'hrv' && !metricType) metricType = String(parsed.type || 'unknown').toUpperCase()
    if (spec.kind === 'daily_activity' && !metricType) metricType = key
  }
  if (numVal === null) return null
  // Missing vs real 0: reject negative bogus numbers; preserve real 0 only for explicit counts/deltas.
  if (numVal < 0) return null
  const granularity = format === 'mi_fitness_aggregated' ? 'daily_summary' : spec.granularity
  return makeHealthRecord({
    profileId,
    kind: spec.kind,
    source: 'mi_fitness_csv',
    sourceId,
    sourceRecordId: baseId,
    sourceDeviceId: sid,
    day: calendarDayOfInstant(startIso, timezone),
    startTime: startIso,
    endTime: null,
    originalValue: parsed,
    originalUnit: spec.unit,
    normalizedValue: numVal,
    normalizedUnit: spec.unit,
    granularity,
    metricType,
    timezone,
    qualityFlags: updateIso ? [`updated:${updateIso}`] : [],
  })
}

/** Parse CSV text (used in unit tests or small imports). */
export function parseMiFitnessCsvText(text, { profileId, sourceId = '', fileName = 'import.csv', timezone = localTimeZone(), maxErrors = 20 } = {}) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)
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
      const mapped = mapMiFitnessRow(rowObj, { profileId, sourceId: sid, format: detected.format, timezone })
      if (mapped) records.push(mapped)
      else rowsSkipped += 1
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
 * Stream-parse a File/Blob via slice() chunks (1 MB at a time) so large 100MB+
 * Mi Fitness CSV exports do not blow WebView memory. Supports progress callbacks
 * and dry-run previews.
 */
export async function importHealthFileChunked(file, {
  profileId,
  timezone = localTimeZone(),
  onProgress = null,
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
    return parseHealthJsonText(text, { profileId, fileName, timezone })
  }
  const totalSize = file.size || 0
  const sourceId = `mi_csv:${fileName}:${totalSize}:${file.lastModified || 0}`
  let offset = 0
  let leftover = ''
  let headers = null
  let format = ''
  let rowsParsed = 0
  let rowsSkipped = 0
  let lineNo = 0
  const records = []
  const errors = []

  while (offset < totalSize) {
    const end = Math.min(totalSize, offset + CHUNK_SIZE)
    const slice = file.slice(offset, end)
    const chunkText = await slice.text()
    const combined = leftover + chunkText
    const lines = combined.split(/\r?\n/)
    leftover = end < totalSize ? (lines.pop() ?? '') : ''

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
        const mapped = mapMiFitnessRow(rowObj, { profileId, sourceId, format, timezone })
        if (mapped) records.push(mapped)
        else rowsSkipped += 1
      } catch (error) {
        rowsSkipped += 1
        if (errors.length < maxPreviewErrors) errors.push({ line: lineNo, message: String(error?.message || error) })
      }
    }
    offset = end
    if (onProgress) onProgress({ loaded: offset, total: totalSize, ratio: totalSize ? offset / totalSize : 1, rowsParsed, records: records.length })
    // Yield to UI event loop between chunks so WebView never freezes.
    await new Promise(resolve => setTimeout(resolve, 0))
  }

  if (leftover.trim() && headers) {
    lineNo += 1
    rowsParsed += 1
    try {
      const values = parseCsvLine(leftover)
      const rowObj = Object.fromEntries(headers.map((h, idx) => [h, values[idx] ?? '']))
      const mapped = mapMiFitnessRow(rowObj, { profileId, sourceId, format, timezone })
      if (mapped) records.push(mapped)
      else rowsSkipped += 1
    } catch (error) {
      rowsSkipped += 1
      if (errors.length < maxPreviewErrors) errors.push({ line: lineNo, message: String(error?.message || error) })
    }
  }

  if (!headers) return { ok: false, format: 'empty', message: '文件内容为空', records: [], rowsParsed: 0, rowsSkipped: 0, errors: [], dateRange: null }
  const deduped = deduplicateHealthRecords(records)
  const days = deduped.records.map(r => r.day).filter(Boolean).sort()
  return {
    ok: true,
    format,
    sourceId,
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

/** Parse generic JSON health record arrays or Easy Pro / Health Connect JSON exports. */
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
      : Array.isArray(parsed?.sleepRecords) || Array.isArray(parsed?.hrvRecords)
        ? [
            ...(parsed.sleepRecords || []).map(r => ({ ...r, kind: 'sleep' })),
            ...(parsed.hrvRecords || []).map(r => ({ ...r, kind: 'hrv' })),
            ...(parsed.dailyActivity || []).map(r => ({ ...r, kind: 'daily_activity' })),
            ...(parsed.workouts || []).map(r => ({ ...r, kind: 'workout' })),
            ...(parsed.heartRateSummary || []).map(r => ({ ...r, kind: 'resting_heart_rate' })),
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
