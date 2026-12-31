// Dedicated AI-analysis export builder:
// 1) One-click readable summary text (clipboard)
// 2) Full structured JSON matching the 21-field personal archive contract (raw time-series optional/separate)
// 3) 15-file UTF-8 CSV/JSON/Markdown table export bundle
// Strictly exports only the active profile's data, strips credentials/tokens,
// supports anonymization, keeps missing values blank (never 0), and NEVER uploads automatically.

import { EQUIPMENT, EQUIPMENT_BY_ID, movementName } from './movements.js'
import { groupTrainingSessions, summarizeTrainingTime } from './trainingSessionTiming.js'
import { MUSCLE_MAP_VERSION, musclesForMovement, summarizeMuscleLoad } from './muscleMap.js'
import { ANALYTICS_ALGORITHM_VERSION, analyzeBodyTrends, analyzeMuscleRecovery, analyzeStrengthProgress, analyzeTrainingLoad, buildDataQualityReport } from './analyticsEngine.js'
import { buildHealthBaselines } from './healthDataSchema.js'
import { localTimeZone, normalizeRir, normalizeSetType } from './trainingMetricsMeta.js'
import { isPendingTrainingSet } from './dataProgress.js'

export const AI_EXPORT_SCHEMA_VERSION = 'easy-pro-ai-export-v1'

const FORBIDDEN_EXPORT_KEYS = /^(access_?token|refresh_?token|anon_?key|service_?key|service_?role_?key|api_?key|authorization|password|passphrase|room_?key|credential|credentials|jwt|token|secret|recovery_?code)$/i

function scrubSecrets(value) {
  if (Array.isArray(value)) return value.map(scrubSecrets)
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_EXPORT_KEYS.test(k)) continue
    out[k] = scrubSecrets(v)
  }
  return out
}

const dayOffset = (dayIso, days) => new Date(Date.parse(dayIso + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10)

export function resolveExportRange({ range = '30d', today, startDay = '', endDay = '' }) {
  const end = endDay || today
  if (range === 'all') return { range: 'all', startDay: '0000-01-01', endDay: end }
  if (range === 'custom' && startDay) return { range: 'custom', startDay, endDay: end }
  const days = { '7d': 7, '14d': 14, '30d': 30, '90d': 90 }[range] || 30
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

function buildDataset({ document, profile, healthBundle = null, today, range = '30d', startDay = '', endDay = '', anonymize = false, estimatedTrainingDays = [] }) {
  const win = resolveExportRange({ range, today, startDay, endDay })
  const inWin = day => typeof day === 'string' && day >= win.startDay && day <= win.endDay
  const hb = healthBundle || {}
  const tz = localTimeZone()

  const sets = (document.sets || []).filter(s => s?.profileId === profile.id && inWin(s.day))
  const allMySets = (document.sets || []).filter(s => s?.profileId === profile.id && s.day <= today)
  const bodyStats = (document.bodyStats || []).filter(b => b?.profileId === profile.id && inWin(b.day)).sort((a, b) => a.day.localeCompare(b.day))
  const sports = (document.sports || []).filter(s => s?.profileId === profile.id && inWin(s.day)).sort((a, b) => a.day.localeCompare(b.day))
  const recovery = (hb.recovery || []).filter(r => inWin(r.day)).sort((a, b) => a.day.localeCompare(b.day))
  const healthRecords = (hb.records || []).filter(r => inWin(r.day))

  const sessions = groupTrainingSessions(sets, { profileId: profile.id, sessionOverrides: hb.sessionOverrides })
  const allSessions = groupTrainingSessions(allMySets, { profileId: profile.id, sessionOverrides: hb.sessionOverrides })
  const timeSummary = summarizeTrainingTime(sessions, { today })
  const muscleLoad = summarizeMuscleLoad(allMySets, { profileId: profile.id, today, overrides: hb.movementMuscles })
  const strengthProgress = analyzeStrengthProgress(allMySets, { profileId: profile.id, today, bodyStats: document.bodyStats, sessionOverrides: hb.sessionOverrides })
  const trainingLoad = analyzeTrainingLoad(allMySets, { profileId: profile.id, today, sessionOverrides: hb.sessionOverrides })
  const healthBaselines = buildHealthBaselines(hb.records || [], { profileId: profile.id, today, startDay: win.startDay === '0000-01-01' ? dayOffset(today, -27) : win.startDay, endDay: win.endDay })
  const recoveryAnalysis = analyzeMuscleRecovery(allMySets, {
    profileId: profile.id,
    today,
    dailyRecovery: hb.recovery || [],
    strengthProgress,
    healthSummary: { sleepDeltaMinutes: healthBaselines.sleepDeltaMinutes },
    overrides: hb.movementMuscles,
  })
  const bodyTrends = analyzeBodyTrends(document.bodyStats || [], { profileId: profile.id, today, goals: hb.goals })
  const dataQuality = buildDataQualityReport(sets, { profileId: profile.id, today: win.endDay, healthRecordCount: healthRecords.length, recoveryCount: recovery.length })

  const usedMovementIds = [...new Set(sets.map(s => s.movementId).filter(Boolean))]
  const movementDefinitions = usedMovementIds.map(id => {
    const map = musclesForMovement(id, { overrides: hb.movementMuscles })
    return { movementId: id, name: movementName(id, document.movements), primaryMuscles: map.primary, secondaryMuscles: map.secondary, muscleSource: map.source }
  })
  const usedEqIds = [...new Set(sets.map(s => s.equipmentId).filter(Boolean))]
  const equipmentDefinitions = usedEqIds.map(id => {
    const eq = EQUIPMENT_BY_ID[id] || EQUIPMENT.find(e => e.id === id)
    const spec = hb.equipmentSpecs?.[id] || null
    return { equipmentId: id, name: eq?.name || id, category: eq?.category || '', modelHint: eq?.modelHint || '', verifiedSpec: spec ? { barWeightKg: spec.barWeightKg ?? null, baseWeightKg: spec.baseWeightKg ?? null, startingResistanceKg: spec.startingResistanceKg ?? null, loadVerified: Boolean(spec.loadVerified), loadContextVersion: spec.loadContextVersion ?? 1 } : null }
  })

  const maskProfileId = anonymize ? 'athlete-anon' : profile.id
  const maskName = anonymize ? '匿名训练者' : (profile.name || '我')
  const sanitizeSetRow = s => {
    const r = normalizeRir(s)
    return {
      id: s.id,
      profileId: maskProfileId,
      ...(s.recordedByProfileId ? { recordedByProfileId: anonymize ? 'buddy-anon' : s.recordedByProfileId } : {}),
      sessionId: sessions.find(sess => sess.setIds.includes(s.id))?.sessionId || s.sessionId || null,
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
      note: s.note || '',
      pendingMeasurement: isPendingTrainingSet(s),
    }
  }

  return {
    win,
    tz,
    profile: { id: maskProfileId, name: maskName, gymMode: profile.gymMode || 'default' },
    goals: hb.goals ? scrubSecrets({ ...hb.goals, profileId: maskProfileId }) : {},
    trainingSessions: sessions.map(s => ({ ...s, profileId: maskProfileId })),
    allSessionsCount: allSessions.length,
    timeSummary,
    trainingSets: sets.map(sanitizeSetRow),
    sports,
    movementDefinitions,
    equipmentDefinitions,
    muscleGroupMappings: movementDefinitions.map(m => ({ movementId: m.movementId, primaryMuscles: m.primaryMuscles, secondaryMuscles: m.secondaryMuscles, version: MUSCLE_MAP_VERSION })),
    muscleLoad,
    recoveryAnalysis,
    dailyRecovery: recovery.map(r => scrubSecrets({ ...r, profileId: maskProfileId })),
    bodyMeasurements: bodyStats.map(b => scrubSecrets({ ...b, profileId: maskProfileId })),
    bodyTrends,
    dailyActivity: healthRecords.filter(r => r.kind === 'steps' || r.kind === 'daily_activity'),
    sleepRecords: healthRecords.filter(r => r.kind === 'sleep'),
    heartRateSummary: healthRecords.filter(r => r.kind === 'resting_heart_rate'),
    heartRateRaw: healthRecords.filter(r => r.kind === 'heart_rate'),
    hrvRecords: healthRecords.filter(r => r.kind === 'hrv'),
    workouts: healthRecords.filter(r => r.kind === 'workout'),
    trainingLoad,
    strengthProgress,
    healthBaselines,
    dataQuality,
    estimatedTrainingDays: (estimatedTrainingDays || []).filter(e => inWin(e.day)),
  }
}

/** Build the 21-field structured JSON export (raw point-level HR kept out unless includeRaw=true). */
export function buildAiExportJson(opts) {
  const ds = buildDataset(opts)
  const payload = {
    schemaVersion: AI_EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    timezone: ds.tz,
    dateRange: ds.win,
    profile: ds.profile,
    goals: ds.goals,
    trainingSessions: ds.trainingSessions,
    trainingSets: ds.trainingSets,
    movementDefinitions: ds.movementDefinitions,
    equipmentDefinitions: ds.equipmentDefinitions,
    muscleGroupMappings: ds.muscleGroupMappings,
    dailyRecovery: ds.dailyRecovery,
    bodyMeasurements: ds.bodyMeasurements,
    dailyActivity: opts.includeRaw ? ds.dailyActivity : ds.dailyActivity.filter(r => r.granularity === 'daily_summary'),
    sleepRecords: ds.sleepRecords,
    heartRateSummary: ds.heartRateSummary,
    ...(opts.includeRaw ? { rawHeartRateSamples: ds.heartRateRaw } : {}),
    hrvRecords: ds.hrvRecords,
    workouts: ds.workouts,
    trainingLoad: ds.trainingLoad,
    strengthProgress: ds.strengthProgress,
    dataQuality: ds.dataQuality,
    algorithmVersion: `${ANALYTICS_ALGORITHM_VERSION}+${MUSCLE_MAP_VERSION}`,
    estimatedTrainingDays: ds.estimatedTrainingDays,
  }
  return JSON.stringify(scrubSecrets(payload), null, 2)
}

/** Build concise plain-text AI prompt summary (local clipboard only). */
export function buildAiAnalysisSummary(opts) {
  const ds = buildDataset(opts)
  const lines = [
    `# Easy Pro 个人训练与健康分析摘要（${ds.win.startDay === '0000-01-01' ? '全部历史' : ds.win.startDay} 至 ${ds.win.endDay}）`,
    `训练人：${ds.profile.name} | 时区：${ds.tz || '未指定'} | 数据标准：${AI_EXPORT_SCHEMA_VERSION}`,
    '',
    '## 一、训练概览与数据覆盖',
    `- 场次数：${ds.trainingSessions.length} 场（覆盖 ${ds.timeSummary.distinctDays} 个自然日）`,
    `- 组数明细：总计 ${ds.dataQuality.totalSets} 组（正式 ${ds.dataQuality.workSets} / 热身 ${ds.dataQuality.warmupSets} / 历史未知 ${ds.dataQuality.unknownTypeSets} / 缺数据 ${ds.dataQuality.pendingOrMissingSets}）`,
    `- 有余力(RIR)记录：${ds.dataQuality.withRirSets} 组 | 可靠时间戳：${ds.dataQuality.reliableTimeSets} 组`,
    ds.timeSummary.avgSpanMinutes !== null ? `- 平均记录跨度：${ds.timeSummary.avgSpanMinutes} 分钟（首末组间隔估算，不等同于精确运动时长）` : '- 平均记录跨度：暂无足够可靠时间数据',
    `- 近7天工作组：${ds.trainingLoad.setsLast7d} 组（前7天 ${ds.trainingLoad.setsPrev7d} 组） | 近28天周均：${ds.trainingLoad.weeklyAvgSets28d} 组`,
    '',
    '## 二、肌群负荷与恢复线索（直/辅分离，无虚假百分比）',
  ]
  if (ds.recoveryAnalysis.items.length) {
    for (const item of ds.recoveryAnalysis.items.slice(0, 10)) {
      lines.push(`- ${item.muscle}：7天直接 ${item.direct7d} 组 / 辅助 ${item.secondary7d} 组 | 状态：${item.status} | ${item.evidence.join('；')}`)
    }
  } else {
    lines.push('- 暂无足够肌群数据')
  }

  lines.push('', '## 三、主要动作力量趋势（仅同器械同计重可比）')
  const topStrength = ds.strengthProgress.slice(0, 12)
  if (topStrength.length) {
    for (const s of topStrength) {
      const e1 = s.bestE1RM ? ` | e1RM(Epley) ${s.bestE1RM.epley}kg / (Brzycki) ${s.bestE1RM.brzycki ?? '—'}kg [${s.bestE1RM.confidence}]` : ''
      const best = s.allTimeBest ? `${s.allTimeBest.weight ?? '自重'}${s.unit}×${s.allTimeBest.reps}` : '—'
      lines.push(`- ${s.movementName || s.movementId}（${s.mode}）：最佳 ${best} | 趋势：${s.trend}（${s.sessionCount}次）${e1}`)
    }
  } else {
    lines.push('- 暂无足够可比力量记录')
  }

  lines.push('', '## 四、身体与健康基线')
  if (ds.bodyTrends.latestWeightKg !== null) {
    lines.push(`- 最新体重：${ds.bodyTrends.latestWeightKg}kg（${ds.bodyTrends.latestWeightDay}），7日均 ${ds.bodyTrends.weightAvg7d ?? '—'}kg，28日均 ${ds.bodyTrends.weightAvg28d ?? '—'}kg`)
    if (ds.bodyTrends.latestBodyFatPct !== null) lines.push(`- 最新体脂率：${ds.bodyTrends.latestBodyFatPct}% | 骨骼肌量：${ds.bodyTrends.latestSkeletalMuscleKg ?? '—'}kg | 腰围：${ds.bodyTrends.latestWaistCm ?? '—'}cm`)
  } else {
    lines.push('- 暂无身体数据记录')
  }
  const b = ds.healthBaselines
  if (b.sleep.samples > 0) lines.push(`- 睡眠（${b.sleep.samples}天）：平均 ${b.sleep.avg} 分钟，近7天 ${b.sleep.recent7Avg ?? '—'} 分钟`)
  if (b.restingHeartRate.samples > 0) lines.push(`- 静息心率（${b.restingHeartRate.samples}天）：平均 ${b.restingHeartRate.avg} bpm，近7天 ${b.restingHeartRate.recent7Avg ?? '—'} bpm`)
  for (const [t, stat] of Object.entries(b.hrvByType)) {
    if (stat.samples > 0) lines.push(`- HRV [${t}]（${stat.samples}天）：平均 ${stat.avg} ${stat.unit}`)
  }
  if (ds.dailyRecovery.length) {
    const r = ds.dailyRecovery[ds.dailyRecovery.length - 1]
    lines.push(`- 最近主观反馈（${r.day}）：精力 ${r.energy ?? '未填'}/5 | 训后疲劳 ${r.postFatigue ?? '未填'}/5 | 标签：${(r.tags || []).join('、') || '无'}`)
  }

  lines.push('', '## 五、数据缺失与可信度说明', '- 真实训练记录与算法候选严格分开；未知历史组和未填字段均未补造默认值。', '- 相关性不代表因果关系；请勿基于样本不足的指标给出确定性医疗或恢复结论。')
  return lines.join('\n')
}

/** Build the 15-file UTF-8 export table map (filename -> file content string). */
export function buildAiExportTables(opts) {
  const ds = buildDataset(opts)
  const files = {}
  files['01_profile.json'] = JSON.stringify(scrubSecrets({ schemaVersion: AI_EXPORT_SCHEMA_VERSION, exportedAt: new Date().toISOString(), timezone: ds.tz, profile: ds.profile, goals: ds.goals }), null, 2)
  files['02_training_sessions.csv'] = toCsv(
    ['sessionId', 'profileId', 'day', 'isCrossMidnight', 'sessionIndex', 'firstAt', 'lastAt', 'spanMinutes', 'timeQuality', 'setCount', 'workSetCount', 'warmupSetCount', 'unknownTypeCount', 'avgIntervalSec', 'medianIntervalSec', 'sameMoveAvgIntervalSec'],
    ds.trainingSessions,
  )
  files['03_training_sets.csv'] = toCsv(
    ['id', 'profileId', 'recordedByProfileId', 'sessionId', 'day', 'movementId', 'movementName', 'equipmentId', 'setType', 'mode', 'weight', 'weightUnit', 'perSide', 'reps', 'rir', 'rirCapped', 'performedAt', 'recordedAt', 'createdAt', 'updatedAt', 'recordSource', 'timeAccuracy', 'note', 'pendingMeasurement'],
    ds.trainingSets,
  )
  files['04_movements.csv'] = toCsv(['movementId', 'name', 'primaryMuscles', 'secondaryMuscles', 'muscleSource'], ds.movementDefinitions)
  files['05_equipment.csv'] = toCsv(['equipmentId', 'name', 'category', 'modelHint', 'verifiedSpec'], ds.equipmentDefinitions)
  files['06_muscle_load.csv'] = toCsv(['muscle', 'region', 'todayDirectSets', 'todaySecondarySets', 'direct7d', 'secondary7d', 'direct14d', 'secondary14d', 'direct28d', 'secondary28d', 'thisWeekSessions', 'lastWeekSessions', 'lastDirectDay', 'hoursSinceLast', 'nearFailureSets28d', 'trend'], ds.muscleLoad.muscles)
  files['07_daily_recovery.csv'] = toCsv(['day', 'energy', 'postFatigue', 'soreness', 'jointPain', 'tags', 'note', 'updatedAt'], ds.dailyRecovery)
  files['08_body_measurements.csv'] = toCsv(['day', 'weight', 'bodyFat', 'skeletalMuscle', 'leanMass', 'fatMass', 'bodyWater', 'bmr', 'visceralFat', 'height', 'chest', 'waist', 'hips', 'arm', 'thigh', 'calf', 'neck', 'measureDevice', 'measureCondition', 'measuredAt', 'dataSource'], ds.bodyMeasurements)
  files['09_sleep.csv'] = toCsv(['day', 'startTime', 'endTime', 'normalizedValue', 'normalizedUnit', 'source', 'qualityFlags', 'meta'], ds.sleepRecords)
  files['10_daily_activity.csv'] = toCsv(['day', 'kind', 'metricType', 'granularity', 'normalizedValue', 'normalizedUnit', 'source', 'qualityFlags'], ds.dailyActivity)
  files['11_heart_rate.csv'] = toCsv(['day', 'startTime', 'kind', 'normalizedValue', 'normalizedUnit', 'source', 'granularity'], [...ds.heartRateSummary, ...(opts.includeRaw ? ds.heartRateRaw : [])])
  files['12_hrv.csv'] = toCsv(['day', 'startTime', 'metricType', 'normalizedValue', 'normalizedUnit', 'source', 'qualityFlags'], ds.hrvRecords)
  files['13_workouts.csv'] = toCsv(['day', 'startTime', 'endTime', 'metricType', 'normalizedValue', 'normalizedUnit', 'source', 'qualityFlags', 'meta'], ds.workouts)
  files['14_data_quality.json'] = JSON.stringify({ ...ds.dataQuality, algorithmVersion: `${ANALYTICS_ALGORITHM_VERSION}+${MUSCLE_MAP_VERSION}`, spanDisclosure: ds.timeSummary.spanDisclosure }, null, 2)
  files['15_readme.md'] = [
    '# Easy Pro 数据导出说明',
    '',
    `- 架构版本：${AI_EXPORT_SCHEMA_VERSION}`,
    `- 算法版本：${ANALYTICS_ALGORITHM_VERSION}+${MUSCLE_MAP_VERSION}`,
    `- 时间范围：${ds.win.startDay === '0000-01-01' ? '全部历史' : ds.win.startDay} 至 ${ds.win.endDay}`,
    `- 时区：${ds.tz || '未指定'}`,
    '',
    '## 口径说明',
    '- 空白单元格表示缺失/未知，绝不等于 0。',
    '- `spanMinutes` 为首末组记组时间的记录跨度，不等同于精确运动时长。',
    '- `setType` 区分 `warmup`（热身）、`work`（正式）与 `unknown`（历史未标记）。',
    '- `rirCapped=true` 表示 4+（至少还能做 4 次），不得视为精确 4 次。',
    '- 主要肌群与辅助肌群分开统计，未折算为虚假等效组数。',
    '- 真实记录与 `estimatedTrainingDays` 算法候选严格分离。',
    '- 本导出不包含登录凭据、Token、恢复码或房间密钥。',
  ].join('\n')
  return files
}
