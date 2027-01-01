// Dedicated AI-analysis export builder (v2):
// - Default anonymize=true with DEEP recursive relational anonymization (strips profileId,
//   recordedByProfileId, sourceId, deviceId, composite IDs, emails, phones, private notes/cities!)
// - Re-filters EVERY healthBundle array by profile.id (never trusts upstream filtering!)
// - Consistent SUM-based dailyActivity/steps computed via dailySeries() even without daily_summary
// - Wires real estimatedTrainingDays, confirmedTrainingDays, trainingPhases, bodyTrends, and advice
// - All 28+ structured JSON fields, 15 UTF-8 table bundle, and concise clipboard summary.

import { EQUIPMENT, EQUIPMENT_BY_ID, movementName } from './movements.js'
import { groupTrainingSessions, summarizeTrainingTime } from './trainingSessionTiming.js'
import { MUSCLE_MAP_VERSION, musclesForMovement, summarizeMuscleLoad } from './muscleMap.js'
import { ANALYTICS_ALGORITHM_VERSION, analyzeBodyTrends, analyzeMuscleRecovery, analyzeStrengthProgress, analyzeTrainingLoad, buildDataQualityReport } from './analyticsEngine.js'
import { buildHealthBaselines, dailySeries } from './healthDataSchema.js'
import { buildUnifiedBodyMeasurements } from './bodyDataLayer.js'
import { ESTIMATOR_VERSION, buildHistoricalDaySummaries } from './historicalEstimator.js'
import { generateTrainingAdvice } from './trainingAdvice.js'
import { localTimeZone, normalizeRir, normalizeSetType } from './trainingMetricsMeta.js'
import { isPendingTrainingSet } from './dataProgress.js'

export const AI_EXPORT_SCHEMA_VERSION = 'easy-pro-ai-export-v2'

const FORBIDDEN_EXPORT_KEYS = /^(access_?token|refresh_?token|anon_?key|service_?key|service_?role_?key|api_?key|authorization|password|passphrase|room_?key|credential|credentials|jwt|token|secret|recovery_?code)$/i
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const PHONE_RE = /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g

function scrubSecretsAndPii(value, options) {
  const { anonymize, rawTokens = [], includeNotes = !anonymize, mapDeviceId } = options
  if (typeof value === 'string') {
    let s = value
    if (anonymize) {
      for (const tok of rawTokens) {
        if (tok && tok.length >= 2) s = s.split(tok).join('[anon]')
      }
      s = s.replace(EMAIL_RE, '[email-redacted]').replace(PHONE_RE, '[phone-redacted]')
    }
    return s
  }
  if (Array.isArray(value)) return value.map(item => scrubSecretsAndPii(item, options))
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_EXPORT_KEYS.test(k)) continue
    if (k === 'note' && (anonymize || !includeNotes)) continue
    if (anonymize && (k === 'city' || k === 'gym' || k === 'location' || k === 'fileName')) continue
    out[k] = anonymize && mapDeviceId && (k === 'sourceDeviceId' || k === 'deviceId') && (typeof v === 'string' || typeof v === 'number')
      ? mapDeviceId(v) : scrubSecretsAndPii(v, options)
  }
  return out
}

/** Deterministic relational anonymizer preserving set↔session↔movement↔source links. */
function createAnonymizer(profile, enabled, extraNames = [], reservedDeviceLabels = new Set()) {
  const map = new Map()
  const counters = { person: 0, session: 0, source: 0, device: 0, record: 0 }
  const assign = (prefix, raw) => {
    if (!enabled || raw === null || raw === undefined || raw === '') return raw
    const key = `${prefix}:${raw}`
    if (!map.has(key)) {
      let label
      do { label = `${prefix}-${++counters[prefix]}` } while (prefix === 'device' && reservedDeviceLabels.has(label))
      map.set(key, label)
    }
    return map.get(key)
  }
  // Seed primary profile ID/name first.
  const anonProfileId = enabled ? assign('person', profile.id) : profile.id
  const rawTokens = enabled
    ? [profile.id, profile.name, ...extraNames].filter(s => typeof s === 'string' && s.trim().length >= 2)
    : []
  return {
    enabled,
    rawTokens,
    profileId: (id) => (id ? assign('person', id) : id),
    sessionId: (id) => (id ? assign('session', id) : id),
    sourceId: (id) => (id ? assign('source', id) : id),
    deviceId: (id) => (id ? assign('device', id) : id),
    recordId: (id) => (id ? assign('record', id) : id),
    anonProfileId,
    profileName: enabled ? '匿名训练者' : (profile.name || '我'),
  }
}

const dayOffset = (dayIso, days) => new Date(Date.parse(dayIso + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10)

export function resolveExportRange({ range = '30d', today, startDay = '', endDay = '' }) {
  const end = endDay || today
  if (range === 'all') return { range: 'all', startDay: '0000-01-01', endDay: end }
  if (range === 'custom' && startDay) return { range: 'custom', startDay, endDay: end }
  const days = { '7d': 7, '14d': 14, '30d': 30, '90d': 90, '180d': 180, '365d': 365 }[range] || 30
  return { range, startDay: dayOffset(end, -(days - 1)), endDay: end }
}

const csvCell = (val) => {
  if (val === null || val === undefined) return ''
  const s = typeof val === 'object' ? JSON.stringify(val) : String(val)
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

function toCsv(columns, rows) {
  const header = columns.map(csvCell).join(',')
  const body = rows.map(row => columns.map(col => csvCell(row[col])).join(','))
  return [header, ...body].join('\n')
}

function buildDataset({
  document,
  profile,
  healthBundle = null,
  today,
  range = '30d',
  startDay = '',
  endDay = '',
  anonymize = true,
  includeNotes: requestedNotes = false,
  includeRaw = false,
}) {
  const includeNotes = !anonymize && requestedNotes === true
  const win = resolveExportRange({ range, today, startDay, endDay })
  const inWin = day => typeof day === 'string' && day >= win.startDay && day <= win.endDay
  const hb = healthBundle || {}
  const tz = localTimeZone()
  const pid = profile.id

  // STRICT re-filtering of EVERY upstream array by profile.id!
  const allMySets = (document.sets || []).filter(s => s?.profileId === pid && s.day && s.day <= today)
  const sets = allMySets.filter(s => inWin(s.day))
  const allMySports = (document.sports || []).filter(s => s?.profileId === pid && s.day && s.day <= today)
  const allMyBodyDoc = (document.bodyStats || []).filter(b => b?.profileId === pid && b.day && b.day <= today)
  const allMyHealth = (hb.records || []).filter(r => r?.profileId === pid)
  const allMyRecovery = (hb.recovery || []).filter(r => r?.profileId === pid)
  const allMyConfirmations = (hb.dayConfirmations || []).filter(c => c?.profileId === pid)
  const allMyPhases = (hb.trainingPhases || []).filter(p => p?.profileId === pid)
  const myImports = (hb.imports || []).filter(i => i?.profileId === pid)

  const otherNames = (document.profiles || []).filter(p => p?.id && p.id !== pid).flatMap(p => [p.id, p.name]).filter(Boolean)

  const sessions = groupTrainingSessions(sets, { profileId: pid, sessionOverrides: hb.sessionOverrides })
  const timeSummary = summarizeTrainingTime(sessions, { today })
  const muscleLoad = summarizeMuscleLoad(allMySets, { profileId: pid, today, overrides: hb.movementMuscles })
  const strengthProgress = analyzeStrengthProgress(allMySets, { profileId: pid, today, bodyStats: allMyBodyDoc, healthRecords: allMyHealth, sessionOverrides: hb.sessionOverrides, movementMuscleOverrides: hb.movementMuscles })
  const trainingLoad = analyzeTrainingLoad(allMySets, { profileId: pid, today, sessionOverrides: hb.sessionOverrides })
  const baselineStart = win.startDay === '0000-01-01' ? dayOffset(today, -27) : win.startDay
  const healthBaselines = buildHealthBaselines(allMyHealth, { profileId: pid, today, startDay: baselineStart, endDay: win.endDay })
  const recoveryAnalysis = analyzeMuscleRecovery(allMySets, {
    profileId: pid,
    today,
    dailyRecovery: allMyRecovery,
    sessionOverrides: hb.sessionOverrides,
    healthSummary: {
      hrvByType: healthBaselines.hrvByType,
      sleepDeltaMinutes: healthBaselines.sleepDeltaMinutes,
      rhrDeltaBpm: healthBaselines.restingHeartRate?.delta7VsBaseline ?? null,
    },
    overrides: hb.movementMuscles,
  })
  const unifiedBody = buildUnifiedBodyMeasurements({ documentBodyStats: allMyBodyDoc, healthRecords: allMyHealth, profileId: pid, today })
  const bodyTrends = analyzeBodyTrends(allMyBodyDoc, { profileId: pid, today, healthRecords: allMyHealth, goals: hb.goals })
  // Project device identifiers only after calculation. The body grouping key
  // may be a public model name OR a raw hardware ID when the model is absent.
  const rawDeviceIds = new Set()
  if (anonymize) for (const r of allMyHealth) if (r.sourceDeviceId) rawDeviceIds.add(String(r.sourceDeviceId))
  const anon = createAnonymizer(profile, anonymize, otherNames, new Set([...bodyTrends.devices, ...rawDeviceIds]))
  const deviceLabel = value => rawDeviceIds.has(String(value)) ? anon.deviceId(value) : value
  const exportBodyTrends = anonymize ? {
    ...bodyTrends,
    devices: bodyTrends.devices.map(deviceLabel),
    perDeviceSeries: Object.fromEntries(Object.entries(bodyTrends.perDeviceSeries).map(([key, rows]) => [
      deviceLabel(key), rows.map(row => ({
        ...row, id: anon.recordId(row.id), profileId: anon.anonProfileId, measureDevice: deviceLabel(row.measureDevice),
      })),
    ])),
  } : bodyTrends
  const exportBaselines = anonymize ? {
    ...healthBaselines,
    weight: {
      ...healthBaselines.weight,
      devices: healthBaselines.weight.devices.map(anon.deviceId),
      series: healthBaselines.weight.series.map(p => p.deviceId ? { ...p, deviceId: anon.deviceId(p.deviceId) } : p),
    },
  } : healthBaselines
  const historical = buildHistoricalDaySummaries({
    sets: allMySets,
    sports: allMySports,
    healthRecords: allMyHealth,
    // Confirmation notes also become human-readable evidence; remove them
    // before formatting, without touching the confirmation or its classification.
    dayConfirmations: includeNotes ? allMyConfirmations : allMyConfirmations.map(({ note, ...rest }) => rest),
    trainingPhases: allMyPhases,
    profileId: pid,
    today,
    sessionOverrides: hb.sessionOverrides,
  })
  const estimatedDaysInWin = historical.days.filter(d => inWin(d.day))
  const confirmedDaysInWin = estimatedDaysInWin.filter(d => d.actualStrengthTraining || d.manualConfirmation)
  const dataQuality = buildDataQualityReport(sets, {
    profileId: pid,
    today: win.endDay,
    healthRecords: allMyHealth.filter(r => inWin(r.day)),
    recoveryCount: allMyRecovery.filter(r => inWin(r.day)).length,
    estimatedDays: estimatedDaysInWin,
  })
  const trainingAdvice = generateTrainingAdvice({ strengthProgress, recoveryAnalysis, healthBaselines, dataQuality })

  // Correctly aggregated daily steps & calories via dailySeries() (NEVER misses intraday sums!).
  const stepSeries = dailySeries(allMyHealth, { profileId: pid, kind: 'steps' }).filter(p => inWin(p.day))
  const calSeries = dailySeries(allMyHealth, { profileId: pid, kind: 'daily_activity', metricType: 'calories' }).filter(p => inWin(p.day))
  const sleepSeries = dailySeries(allMyHealth, { profileId: pid, kind: 'sleep' }).filter(p => inWin(p.day))
  const rhrSeries = dailySeries(allMyHealth, { profileId: pid, kind: 'resting_heart_rate' }).filter(p => inWin(p.day))

  const cleanHealthRec = (r) => scrubSecretsAndPii({
    id: anon.recordId(r.id),
    profileId: anon.profileId(r.profileId),
    kind: r.kind,
    source: r.source,
    sourceId: anon.sourceId(r.sourceId),
    sourceDeviceId: r.sourceDeviceId,
    sourceDeviceModel: anonymize ? '' : (r.sourceDeviceModel || ''),
    day: r.day,
    startTime: r.startTime,
    endTime: r.endTime,
    normalizedValue: r.normalizedValue,
    normalizedUnit: r.normalizedUnit,
    granularity: r.granularity,
    metricType: r.metricType,
    qualityFlags: r.qualityFlags,
    ...(r.meta ? { meta: r.meta } : {}),
  }, { anonymize, rawTokens: anon.rawTokens, includeNotes, mapDeviceId: anon.deviceId })

  const usedMovementIds = [...new Set(sets.map(s => s.movementId).filter(Boolean))]
  const movementDefinitions = usedMovementIds.map(id => {
    const matching = sets.filter(s=>s.movementId===id)
    const names = [...new Set(matching.map(s=>s.movementName).filter(Boolean))]
    const map = musclesForMovement(id, { overrides: hb.movementMuscles, recordedName:names.length===1?names[0]:movementName(id,document.movements) })
    return { movementId: id, name: movementName(id, document.movements), primaryMuscles: map.primary, secondaryMuscles: map.secondary, muscleSource: map.source }
  })
  const usedEqIds = [...new Set(sets.map(s => s.equipmentId).filter(Boolean))]
  const equipmentDefinitions = usedEqIds.map(id => {
    const eq = EQUIPMENT_BY_ID[id] || EQUIPMENT.find(e => e.id === id)
    const spec = hb.equipmentSpecs?.[id] || null
    return { equipmentId: id, name: eq?.name || id, category: eq?.category || '', modelHint: eq?.modelHint || '', verifiedSpec: spec ? { barWeightKg: spec.barWeightKg ?? null, baseWeightKg: spec.baseWeightKg ?? null, startingResistanceKg: spec.startingResistanceKg ?? null, loadVerified: Boolean(spec.loadVerified), loadContextVersion: spec.loadContextVersion ?? 1 } : null }
  })

  const sanitizeSetRow = s => {
    const r = normalizeRir(s)
    const sess = sessions.find(x => x.setIds.includes(s.id))
    return scrubSecretsAndPii({
      id: anon.recordId(s.id),
      profileId: anon.anonProfileId,
      ...(s.recordedByProfileId ? { recordedByProfileId: anon.profileId(s.recordedByProfileId) } : {}),
      sessionId: anon.sessionId(sess?.sessionId || s.sessionId || null),
      day: s.day,
      movementId: s.movementId,
      movementName: s.movementName || movementName(s.movementId, document.movements),
      equipmentId: s.equipmentId || null,
      setType: normalizeSetType(s),
      mode: s.mode || null,
      weight: Number.isFinite(s.weight) ? s.weight : null,
      weightUnit: s.weightUnit || 'kg',
      perSide: Boolean(s.perSide),
      reps: Number.isInteger(s.reps) ? s.reps : null,
      rir: r.rir,
      rirCapped: r.rir === null ? null : r.rirCapped,
      performedAt: s.performedAt || null,
      recordedAt: s.recordedAt || null,
      createdAt: s.createdAt || null,
      updatedAt: s.updatedAt || null,
      recordSource: s.recordSource || 'legacy',
      timeAccuracy: s.timeAccuracy || 'unknown',
      ...(includeNotes ? { note: s.note || '' } : {}),
      pendingMeasurement: isPendingTrainingSet(s),
    }, { anonymize, rawTokens: anon.rawTokens, includeNotes })
  }

  const dailyActivityMerged = new Map()
  for (const s of stepSeries) dailyActivityMerged.set(s.day, { day: s.day, steps: s.value, stepsMethod: s.method, stepsSource: s.source, calories: null, sourceConflict: s.sourceConflict })
  for (const c of calSeries) {
    const row = dailyActivityMerged.get(c.day) || { day: c.day, steps: null, stepsMethod: null, stepsSource: null, calories: null, sourceConflict: false }
    row.calories = c.value
    row.caloriesMethod = c.method
    row.sourceConflict = row.sourceConflict || c.sourceConflict
    dailyActivityMerged.set(c.day, row)
  }

  return {
    win, tz, anon,
    profile: { id: anon.anonProfileId, name: anon.profileName, gymMode: profile.gymMode || 'default' },
    goals: hb.goals ? scrubSecretsAndPii({ ...hb.goals, profileId: anon.anonProfileId }, { anonymize, rawTokens: anon.rawTokens, includeNotes }) : {},
    trainingPhases: allMyPhases.map(p => scrubSecretsAndPii({ ...p, id: anon.recordId(p.id), profileId: anon.anonProfileId }, { anonymize, rawTokens: anon.rawTokens, includeNotes })),
    trainingSessions: sessions.map(s => scrubSecretsAndPii({ ...s, sessionId: anon.sessionId(s.sessionId), profileId: anon.anonProfileId, setIds: s.setIds.map(id => anon.recordId(id)), intervals: s.intervals.map(it => ({ ...it, setId: anon.recordId(it.setId) })) }, { anonymize, rawTokens: anon.rawTokens, includeNotes })),
    timeSummary,
    trainingSets: sets.map(sanitizeSetRow),
    movementDefinitions,
    equipmentDefinitions,
    muscleGroupMappings: movementDefinitions.map(m => ({ movementId: m.movementId, primaryMuscles: m.primaryMuscles, secondaryMuscles: m.secondaryMuscles, version: MUSCLE_MAP_VERSION })),
    dailyMuscleLoad: muscleLoad,
    dailyRecovery: allMyRecovery.filter(r => inWin(r.day)).map(r => scrubSecretsAndPii({ ...r, key: undefined, profileId: anon.anonProfileId }, { anonymize, rawTokens: anon.rawTokens, includeNotes })),
    bodyMeasurements: unifiedBody.dailyRepresentatives.filter(b => inWin(b.day)).map(b => scrubSecretsAndPii({ ...b, id: anon.recordId(b.id), profileId: anon.anonProfileId, measureDevice: anonymize ? anon.deviceId(b.measureDevice) : b.measureDevice }, { anonymize, rawTokens: anon.rawTokens, includeNotes })),
    bodyTrends: {
      ...scrubSecretsAndPii(exportBodyTrends, { anonymize, rawTokens: anon.rawTokens, includeNotes }),
      ...(!anonymize ? { note: bodyTrends.note } : {}), // fixed methodology text, not a person's notes
    },
    dailyActivity: [...dailyActivityMerged.values()].sort((a, b) => a.day.localeCompare(b.day)),
    sleepRecords: sleepSeries.length ? sleepSeries : allMyHealth.filter(r => r.kind === 'sleep' && inWin(r.day)).map(cleanHealthRec),
    sleepRawRecords: allMyHealth.filter(r => r.kind === 'sleep' && inWin(r.day)).map(cleanHealthRec),
    heartRateSummary: rhrSeries,
    heartRateRaw: includeRaw ? allMyHealth.filter(r => r.kind === 'heart_rate' && inWin(r.day)).map(cleanHealthRec) : [],
    stepRaw: includeRaw ? allMyHealth.filter(r => r.kind === 'steps' && inWin(r.day)).map(cleanHealthRec) : [],
    hrvRecords: allMyHealth.filter(r => r.kind === 'hrv' && inWin(r.day)).map(cleanHealthRec),
    workouts: allMyHealth.filter(r => r.kind === 'workout' && inWin(r.day)).map(cleanHealthRec),
    trainingLoad,
    strengthProgress,
    recoveryAnalysis,
    healthBaselines: exportBaselines,
    dataQuality,
    estimatedTrainingDays: estimatedDaysInWin,
    confirmedTrainingDays: confirmedDaysInWin,
    trainingAdvice,
    missingData: {
      missingSleepDays28d: Math.max(0, 28 - Math.round((dataQuality.coverageRatios?.sleep28d || 0) * 28)),
      missingRhrDays28d: Math.max(0, 28 - Math.round((dataQuality.coverageRatios?.rhr28d || 0) * 28)),
      missingHrvDays28d: Math.max(0, 28 - Math.round((dataQuality.coverageRatios?.hrv28d || 0) * 28)),
      unknownSetTypeCount: dataQuality.unknownTypeSets,
      missingRirCount: dataQuality.completeWorkSets - dataQuality.withRirSets,
    },
    sourceMetadata: {
      importBatchCount: myImports.length,
      sources: [...new Set(allMyHealth.map(r => r.source))],
      anonymized: anonymize,
      reidentificationWarning: '即使开启匿名导出，精确训练时间、动作组合与体重轨迹仍可能具备一定可识别性；请勿随意公开分享。',
    },
  }
}

/** Standard structured JSON export with all 28+ fields (raw intraday optional via includeRaw=true). */
export function buildAiExportJson(opts) {
  const ds = buildDataset(opts)
  const payload = {
    schemaVersion: AI_EXPORT_SCHEMA_VERSION,
    algorithmVersion: `${ANALYTICS_ALGORITHM_VERSION}+${MUSCLE_MAP_VERSION}+${ESTIMATOR_VERSION}`,
    exportedAt: new Date().toISOString(),
    timezone: ds.tz,
    dateRange: ds.win,
    profile: ds.profile,
    goals: ds.goals,
    trainingPhases: ds.trainingPhases,
    trainingSessions: ds.trainingSessions,
    trainingSets: ds.trainingSets,
    movementDefinitions: ds.movementDefinitions,
    equipmentDefinitions: ds.equipmentDefinitions,
    muscleGroupMappings: ds.muscleGroupMappings,
    dailyMuscleLoad: ds.dailyMuscleLoad,
    dailyRecovery: ds.dailyRecovery,
    bodyMeasurements: ds.bodyMeasurements,
    bodyTrends: ds.bodyTrends,
    dailyActivity: ds.dailyActivity,
    sleepRecords: ds.sleepRawRecords,
    heartRateSummary: ds.heartRateSummary,
    hrvRecords: ds.hrvRecords,
    workouts: ds.workouts,
    trainingLoad: ds.trainingLoad,
    strengthProgress: ds.strengthProgress,
    recoveryAnalysis: ds.recoveryAnalysis,
    healthBaselines: ds.healthBaselines,
    dataQuality: ds.dataQuality,
    estimatedTrainingDays: ds.estimatedTrainingDays,
    confirmedTrainingDays: ds.confirmedTrainingDays,
    trainingAdvice: ds.trainingAdvice,
    missingData: ds.missingData,
    sourceMetadata: ds.sourceMetadata,
    ...(opts.includeRaw ? { rawHeartRateSamples: ds.heartRateRaw, rawStepSamples: ds.stepRaw } : {}),
  }
  return JSON.stringify(scrubSecretsAndPii(payload, { anonymize: ds.anon.enabled, rawTokens: ds.anon.rawTokens }), null, 2)
}

/** Lightweight readable AI prompt summary (local clipboard only). */
export function buildAiAnalysisSummary(opts) {
  const ds = buildDataset(opts)
  const lines = [
    `# Easy Pro 个人训练与健康分析摘要（${ds.win.startDay === '0000-01-01' ? '全部历史' : ds.win.startDay} 至 ${ds.win.endDay}）`,
    `训练人：${ds.profile.name} | 时区：${ds.tz || '未指定'} | 数据标准：${AI_EXPORT_SCHEMA_VERSION}`,
    '',
    '## 一、训练概览与数据质量（严格 vs 宽松分离）',
    `- 场次数：${ds.trainingSessions.length} 场（覆盖 ${ds.timeSummary.distinctDays} 个自然日）`,
    `- 记录总计 ${ds.dataQuality.totalSets} 组（有效 ${ds.dataQuality.validSets} / 不完整 ${ds.dataQuality.incompleteSets} / 待核对 ${ds.dataQuality.excludedSets}）`,
    `- 近7天记录：${ds.trainingLoad.recordedSetsLast7d} 组（可用于分析 ${ds.trainingLoad.setsLast7d} 组）`,
    `- 已填余力(RIR)：${ds.dataQuality.withRirSets} 组 | 可靠时间：${ds.dataQuality.reliableTimeSets} 组`,
    '',
    '## 二、肌群负荷与局部恢复线索（无虚构恢复百分比）',
  ]
  if (ds.recoveryAnalysis.globalCues?.length) {
    lines.push(`- 全身因素：${ds.recoveryAnalysis.globalCues.join('；')}`)
  }
  if (ds.recoveryAnalysis.items.length) {
    for (const item of ds.recoveryAnalysis.items.slice(0, 10)) {
      lines.push(`- ${item.muscle}：7天主练 ${item.observedDirect7d ?? item.direct7d} 组 / 辅助 ${item.observedSecondary7d ?? item.secondary7d} 组 | 状态：${item.status} | ${item.evidence.join('；')}`)
    }
  } else {
    lines.push('- 暂无足够肌群数据')
  }

  lines.push('', '## 三、主要动作力量趋势（仅同器械同计重可比）')
  if (ds.strengthProgress.length) {
    for (const s of ds.strengthProgress.slice(0, 10)) {
      const e1 = s.bestE1RM ? ` | e1RM(Epley) ${s.bestE1RM.epley}kg / (Brzycki) ${s.bestE1RM.brzycki ?? '—'}kg [${s.bestE1RM.confidence}]` : ''
      const best = s.allTimeBest ? `${s.allTimeBest.weight ?? '自重'}${s.unit}×${s.allTimeBest.reps}` : '—'
      lines.push(`- ${s.movementName || s.movementId}（${s.mode}）：最佳 ${best} | 趋势：${s.trend}（${s.sessionCount}次）${e1}`)
    }
  } else lines.push('- 暂无足够可比力量记录')

  lines.push('', '## 四、身体与健康基线（不重叠对照窗口）')
  if (ds.bodyTrends.latestWeightKg !== null) {
    lines.push(`- 最新体重：${ds.bodyTrends.latestWeightKg}kg（${ds.bodyTrends.latestWeightDay}），7日均 ${ds.bodyTrends.weightAvg7d ?? '—'}kg，28日均 ${ds.bodyTrends.weightAvg28d ?? '—'}kg${ds.bodyTrends.deviceSwitched ? '（跨设备分段，注意区分）' : ''}`)
  } else lines.push('- 暂无身体数据记录')
  const b = ds.healthBaselines
  if (b.steps.samples > 0) lines.push(`- 步数（${b.steps.samples}天）：基线均 ${Math.round(b.steps.avg)} 步，近7天均 ${b.steps.recent7Avg !== null ? Math.round(b.steps.recent7Avg) : '—'} 步`)
  if (b.sleep.samples > 0) lines.push(`- 睡眠（${b.sleep.samples}天）：基线均 ${b.sleep.avg} 分钟，近7天均 ${b.sleep.recent7Avg ?? '—'} 分钟`)
  if (b.restingHeartRate.samples > 0) lines.push(`- 静息心率（${b.restingHeartRate.samples}天）：基线均 ${b.restingHeartRate.avg} bpm，近7天均 ${b.restingHeartRate.recent7Avg ?? '—'} bpm`)
  for (const [t, stat] of Object.entries(b.hrvByType)) {
    if (stat.samples > 0) lines.push(`- HRV [${t}]（${stat.samples}天）：基线均 ${stat.avg} ${stat.unit}`)
  }

  lines.push('', '## 五、隐私与可信度提示', `- 匿名化：${ds.anon.enabled ? '已开启' : '未开启'}；${ds.sourceMetadata.reidentificationWarning}`, '- 相关性不代表因果关系；真实记录与推算候选严格分离。')
  return lines.join('\n')
}

/** 15-file UTF-8 CSV/JSON/MD table map using exact same aggregation口径 as JSON. */
export function buildAiExportTables(opts) {
  const ds = buildDataset(opts)
  const files = {}
  files['01_profile.json'] = JSON.stringify({ schemaVersion: AI_EXPORT_SCHEMA_VERSION, exportedAt: new Date().toISOString(), timezone: ds.tz, profile: ds.profile, goals: ds.goals, trainingPhases: ds.trainingPhases }, null, 2)
  files['02_training_sessions.csv'] = toCsv(['sessionId', 'profileId', 'day', 'isCrossMidnight', 'sessionIndex', 'firstAt', 'lastAt', 'spanMinutes', 'timeQuality', 'setCount', 'workSetCount', 'warmupSetCount', 'unknownTypeCount', 'avgIntervalSec', 'medianIntervalSec', 'sameMoveAvgIntervalSec'], ds.trainingSessions)
  files['03_training_sets.csv'] = toCsv(['id', 'profileId', 'recordedByProfileId', 'sessionId', 'day', 'movementId', 'movementName', 'equipmentId', 'setType', 'mode', 'weight', 'weightUnit', 'perSide', 'reps', 'rir', 'rirCapped', 'performedAt', 'recordedAt', 'createdAt', 'updatedAt', 'recordSource', 'timeAccuracy', 'pendingMeasurement'], ds.trainingSets)
  files['04_movements.csv'] = toCsv(['movementId', 'name', 'primaryMuscles', 'secondaryMuscles', 'muscleSource'], ds.movementDefinitions)
  files['05_equipment.csv'] = toCsv(['equipmentId', 'name', 'category', 'modelHint', 'verifiedSpec'], ds.equipmentDefinitions)
  files['06_muscle_load.csv'] = toCsv(['muscle', 'region', 'todayDirectSets', 'todaySecondarySets', 'direct7d', 'secondary7d', 'direct14d', 'secondary14d', 'direct28d', 'secondary28d', 'confirmedWork28d', 'unknownType28d', 'thisWeekSessions', 'lastWeekSessions', 'lastDirectDay', 'hoursSinceLast', 'nearFailureSets28d', 'trend'], ds.dailyMuscleLoad.muscles)
  files['07_daily_recovery.csv'] = toCsv(['day', 'energy', 'postFatigue', 'soreness', 'jointPain', 'tags', 'updatedAt'], ds.dailyRecovery)
  files['08_body_measurements.csv'] = toCsv(['day', 'weight', 'bodyFat', 'skeletalMuscle', 'muscleMass', 'leanMass', 'fatMass', 'boneMass', 'bodyWater', 'bodyWaterMass', 'bmr', 'visceralFat', 'bmi', 'height', 'chest', 'waist', 'hips', 'arm', 'thigh', 'calf', 'neck', 'measureDevice', 'measureCondition', 'measuredAt', 'dataSource', 'sameDayCount'], ds.bodyMeasurements)
  files['09_sleep.csv'] = toCsv(['day', 'startTime', 'endTime', 'normalizedValue', 'normalizedUnit', 'source', 'qualityFlags', 'meta'], ds.sleepRawRecords)
  files['10_daily_activity.csv'] = toCsv(['day', 'steps', 'stepsMethod', 'stepsSource', 'calories', 'caloriesMethod', 'sourceConflict'], ds.dailyActivity)
  files['11_heart_rate.csv'] = toCsv(['day', 'value', 'min', 'max', 'median', 'samples', 'source', 'method', 'unit'], ds.heartRateSummary)
  files['12_hrv.csv'] = toCsv(['day', 'startTime', 'metricType', 'normalizedValue', 'normalizedUnit', 'source', 'qualityFlags'], ds.hrvRecords)
  files['13_workouts.csv'] = toCsv(['day', 'startTime', 'endTime', 'metricType', 'normalizedValue', 'normalizedUnit', 'source', 'qualityFlags', 'meta'], ds.workouts)
  files['14_data_quality.json'] = JSON.stringify({ ...ds.dataQuality, algorithmVersion: `${ANALYTICS_ALGORITHM_VERSION}+${MUSCLE_MAP_VERSION}+${ESTIMATOR_VERSION}`, missingData: ds.missingData, estimatedDaysCount: ds.estimatedTrainingDays.length, confirmedDaysCount: ds.confirmedTrainingDays.length }, null, 2)
  files['15_readme.md'] = [
    '# Easy Pro 数据字典与导出说明',
    '',
    `- 架构版本：${AI_EXPORT_SCHEMA_VERSION}`,
    `- 算法版本：${ANALYTICS_ALGORITHM_VERSION}+${MUSCLE_MAP_VERSION}+${ESTIMATOR_VERSION}`,
    `- 时间范围：${ds.win.startDay === '0000-01-01' ? '全部历史' : ds.win.startDay} 至 ${ds.win.endDay}`,
    `- 时区：${ds.tz || '未指定'}`,
    `- 匿名化：${ds.anon.enabled ? '已开启（嵌套 ID 已映射替换）' : '未开启'}`,
    '',
    '## 口径说明',
    '- 空白单元格表示缺失/未知，绝不等于 0。',
    '- `10_daily_activity.csv` 中 `steps` 严格按分时增量去重求和或选用设备全天汇总（绝不做均值）。',
    '- `08_body_measurements.csv` 融合手动记录与体脂秤记录，异常体重（如 0kg）已排除出代表值与趋势。',
    '- 骨骼肌量（`skeletalMuscle`）、全身肌肉量（`muscleMass`）与去脂体重（`leanMass`）严格分开。',
    '- HRV 严格按 `metricType`（`RMSSD`/`SDNN`/`avg_hrv`/`hrv_median`/`vendor_unspecified`）分开。',
    '- 历史组别字段仅为原始记录兼容，所有有效组统一统计；`rirCapped=true` 表示 4+。',
    '- `estimatedTrainingDays` 与真实日志严格分离；敏感性通过比例不是真实概率。',
    `- ${ds.sourceMetadata.reidentificationWarning}`,
  ].join('\n')
  return files
}
