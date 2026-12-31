// Pure sports-science analytics engine: strength trends, e1RM, training load,
// fatigue clues, explainable local muscle recovery, body trends, and data quality.
// Never produces unvalidated recovery percentages or invented completion dates.
import { canonicalMovementId, isDistance, isTimed } from './movements.js'
import { comparableLoad, equipmentContextKey, hasUncertainLoadNote } from './loadContext.js'
import { standardizeSetLoad } from './loadStandardization.js'
import { isPendingTrainingSet } from './dataProgress.js'
import { normalizeRir, normalizeSetType } from './trainingMetricsMeta.js'
import { groupTrainingSessions } from './trainingSessionTiming.js'
import { summarizeMuscleLoad } from './muscleMap.js'

export const ANALYTICS_ALGORITHM_VERSION = 'analytics-v1'

const round = (v, d = 2) => {
  const f = 10 ** d
  return Math.round(v * f) / f
}

const dayOffset = (dayIso, days) => new Date(Date.parse(dayIso + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10)
const median = (values) => {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : round((s[mid - 1] + s[mid]) / 2)
}
const mean = (values) => values.length ? round(values.reduce((a, b) => a + b, 0) / values.length) : null

/**
 * Estimate 1RM separately with Epley and Brzycki (never blended).
 * Rejects high reps (> 12), uncertain/unverified weights, and RIR 4+ capped guesses.
 */
export function estimate1RM(weightKg, reps, { rir = null, rirCapped = false, verified = true } = {}) {
  if (!verified || !Number.isFinite(weightKg) || weightKg <= 0 || !Number.isInteger(reps) || reps <= 0) {
    return { epley: null, brzycki: null, confidence: 'unavailable', basisReps: null, usedRir: false }
  }
  if (reps === 1 && (rir === null || rir === 0)) {
    return { epley: weightKg, brzycki: weightKg, confidence: 'high', basisReps: 1, usedRir: rir === 0 }
  }
  const canUseRir = Number.isInteger(rir) && rir >= 0 && rir <= 3 && !rirCapped
  const basisReps = canUseRir ? reps + rir : reps
  if (basisReps > 15 || (!canUseRir && reps > 12)) {
    return { epley: null, brzycki: null, confidence: 'low_excluded', basisReps, usedRir: canUseRir }
  }
  const epley = round(weightKg * (1 + basisReps / 30), 1)
  const brzycki = basisReps < 37 ? round((weightKg * 36) / (37 - basisReps), 1) : null
  const confidence = !canUseRir
    ? (reps <= 8 ? 'medium' : 'low')
    : (basisReps <= 8 ? 'high' : 'medium')
  return { epley, brzycki, confidence, basisReps, usedRir: canUseRir }
}

/**
 * Build comparable strength progression summary for every distinct
 * (movement, equipment/loadContext, mode, perSide, unit) stream.
 */
export function analyzeStrengthProgress(sets, { profileId, today, bodyStats = [], sessionOverrides = null } = {}) {
  const bwByDay = new Map()
  for (const b of bodyStats || []) {
    if (b?.profileId === profileId && Number.isFinite(b.weight) && b.weight > 0) bwByDay.set(b.day, b.weight)
  }
  const sessions = groupTrainingSessions(sets, { profileId, sessionOverrides })
  const intervalBySetId = new Map()
  for (const s of sessions) {
    for (const row of s.intervals) intervalBySetId.set(row.setId, row.sameMoveIntervalSec)
  }

  const streams = new Map()
  for (const set of sets || []) {
    if (set?.profileId !== profileId || !set?.day || set.day > today) continue
    if (isPendingTrainingSet(set)) continue
    if (normalizeSetType(set) === 'warmup') continue
    if (hasUncertainLoadNote(set)) continue
    if (isTimed(set.movementId) || isDistance(set.movementId)) continue
    if (!comparableLoad(set)) continue

    const std = standardizeSetLoad(set, { bodyWeightKg: bwByDay.get(set.day) ?? null })
    const key = JSON.stringify([
      canonicalMovementId(set.movementId),
      equipmentContextKey(set) || null,
      set.mode || '',
      Boolean(set.perSide),
      std.rawUnit,
    ])
    if (!streams.has(key)) {
      streams.set(key, {
        key,
        movementId: canonicalMovementId(set.movementId),
        movementName: set.movementName || '',
        equipmentId: set.equipmentId || '',
        loadContext: set.loadContext || '',
        mode: set.mode || '',
        perSide: Boolean(set.perSide),
        unit: std.rawUnit,
        isAssisted: std.isAssisted,
        rows: [],
      })
    }
    const rir = normalizeRir(set)
    const canEstimate = !std.isAssisted && std.mode !== 'body' && std.verified && Number.isFinite(std.standardizedKg) && std.standardizedKg > 0
    const e1rm = canEstimate ? estimate1RM(std.standardizedKg, set.reps, { rir: rir.rir, rirCapped: rir.rirCapped, verified: true }) : null
    streams.get(key).rows.push({
      id: set.id,
      day: set.day,
      weight: std.rawWeight,
      standardizedKg: std.standardizedKg,
      verifiedLoad: std.verified,
      reps: set.reps,
      rir: rir.rir,
      rirCapped: rir.rirCapped,
      sameMoveIntervalSec: intervalBySetId.get(set.id) ?? null,
      volume: canEstimate ? round(std.standardizedKg * set.reps, 1) : null,
      e1rmEpley: e1rm?.epley ?? null,
      e1rmBrzycki: e1rm?.brzycki ?? null,
      e1rmConfidence: e1rm?.confidence ?? 'unavailable',
      bodyWeightKg: bwByDay.get(set.day) ?? null,
    })
  }

  const cut30 = dayOffset(today, -29)
  const cut90 = dayOffset(today, -89)

  return [...streams.values()].map(stream => {
    const byDay = new Map()
    for (const r of stream.rows) {
      if (!byDay.has(r.day)) byDay.set(r.day, [])
      byDay.get(r.day).push(r)
    }
    const orderedDays = [...byDay.keys()].sort()
    const pickBest = rows => {
      if (!rows.length) return null
      return [...rows].sort((a, b) => {
        if (stream.isAssisted) {
          return (a.weight ?? Infinity) - (b.weight ?? Infinity) || b.reps - a.reps || (b.rir ?? -1) - (a.rir ?? -1)
        }
        return (b.e1rmEpley ?? -1) - (a.e1rmEpley ?? -1) || (b.weight ?? -1) - (a.weight ?? -1) || b.reps - a.reps || (b.rir ?? -1) - (a.rir ?? -1)
      })[0]
    }
    const daily = orderedDays.map(day => ({ day, sets: byDay.get(day), best: pickBest(byDay.get(day)) }))
    const allBest = pickBest(stream.rows)
    const maxWeight = stream.isAssisted
      ? Math.min(...stream.rows.map(r => r.weight).filter(Number.isFinite))
      : Math.max(...stream.rows.map(r => r.weight).filter(Number.isFinite))
    const sameWeightMap = new Map()
    for (const r of stream.rows) {
      if (!Number.isFinite(r.weight)) continue
      const k = String(r.weight)
      if (!sameWeightMap.has(k) || r.reps > sameWeightMap.get(k).reps) sameWeightMap.set(k, r)
    }
    const latest = daily[daily.length - 1] || null
    const recent3 = daily.slice(-3)
    const recent5 = daily.slice(-5)
    const last30 = daily.filter(d => d.day >= cut30)
    const last90 = daily.filter(d => d.day >= cut90)

    // Multi-session trend classification (never based on a single noisy dip).
    let trend = '数据不足'
    if (daily.length >= 3) {
      const prev = daily.slice(-3, -1).map(d => d.best)
      const cur = latest.best
      const score = r => stream.isAssisted ? -(r.weight ?? 0) * 100 + r.reps : (r.e1rmEpley ?? (r.weight ?? 0) * 100 + r.reps)
      const prevScores = prev.map(score)
      const curScore = score(cur)
      const allSameWeight = prev.every(p => p.weight === cur.weight)
      const prevRirKnown = prev.every(p => p.rir !== null && !p.rirCapped) && cur.rir !== null && !cur.rirCapped
      if (allSameWeight && prevRirKnown && cur.reps === prev[prev.length - 1].reps && cur.rir > prev[prev.length - 1].rir) {
        trend = '重复能力提高'
      } else if (allSameWeight && cur.reps > Math.max(...prev.map(p => p.reps))) {
        trend = '重复能力提高'
      } else if (curScore > Math.max(...prevScores) * 1.01) {
        trend = '力量进步'
      } else if (daily.length >= 3 && daily[daily.length - 1].best && daily[daily.length - 2].best && daily[daily.length - 3].best &&
        score(daily[daily.length - 1].best) < score(daily[daily.length - 2].best) &&
        score(daily[daily.length - 2].best) < score(daily[daily.length - 3].best)) {
        trend = '连续下降'
      } else if (curScore < prevScores[prevScores.length - 1] * 0.98) {
        trend = '单次波动'
      } else {
        trend = '表现稳定'
      }
    }

    const bestWithE1rm = stream.rows.filter(r => r.e1rmEpley !== null).sort((a, b) => b.e1rmEpley - a.e1rmEpley)[0] || null
    const bestBw = allBest?.bodyWeightKg && Number.isFinite(allBest.standardizedKg) && !stream.isAssisted
      ? round(allBest.standardizedKg / allBest.bodyWeightKg, 2)
      : null
    const benchVolumeLast30 = round(stream.rows.filter(r => r.day >= cut30 && r.volume !== null).reduce((s, r) => s + r.volume, 0), 1)

    return {
      key: stream.key,
      movementId: stream.movementId,
      movementName: stream.movementName,
      equipmentId: stream.equipmentId,
      loadContext: stream.loadContext,
      mode: stream.mode,
      perSide: stream.perSide,
      unit: stream.unit,
      isAssisted: stream.isAssisted,
      sessionCount: daily.length,
      setCount: stream.rows.length,
      maxWeight: Number.isFinite(maxWeight) ? maxWeight : null,
      allTimeBest: allBest,
      latestSession: latest ? { day: latest.day, best: latest.best, setCount: latest.sets.length } : null,
      recent3: recent3.map(d => ({ day: d.day, best: d.best })),
      recent5: recent5.map(d => ({ day: d.day, best: d.best })),
      last30Sessions: last30.length,
      last90Sessions: last90.length,
      volumeLast30Kg: benchVolumeLast30,
      bestE1RM: bestWithE1rm ? {
        epley: bestWithE1rm.e1rmEpley,
        brzycki: bestWithE1rm.e1rmBrzycki,
        confidence: bestWithE1rm.e1rmConfidence,
        day: bestWithE1rm.day,
        sourceWeightKg: bestWithE1rm.standardizedKg,
        sourceReps: bestWithE1rm.reps,
      } : null,
      relativeToBodyweight: bestBw,
      sameWeightBests: [...sameWeightMap.values()].sort((a, b) => b.weight - a.weight).slice(0, 6).map(r => ({ weight: r.weight, reps: r.reps, day: r.day, rir: r.rir, rirCapped: r.rirCapped })),
      trend,
    }
  }).sort((a, b) => (b.latestSession?.day || '').localeCompare(a.latestSession?.day || '') || b.sessionCount - a.sessionCount)
}

/** Factual gap from verified free-weight barbell bench best/e1RM to a user target (no predicted date). */
export function targetStrengthGap(progressStreams, { movementId = 'preset:bench-press', targetKg = 100 } = {}) {
  if (!Number.isFinite(targetKg) || targetKg <= 0) return null
  const matches = (progressStreams || []).filter(s => s.movementId === movementId && !s.isAssisted && s.loadContext !== 'machine:' && s.mode !== 'dumbbell')
  if (!matches.length) return { movementId, targetKg, status: 'insufficient_data', bestActualKg: null, bestE1RMEpleyKg: null, gapActualKg: null, gapE1RMKg: null }
  const actualCandidates = matches.map(s => s.allTimeBest?.standardizedKg).filter(Number.isFinite)
  const e1rmCandidates = matches.map(s => s.bestE1RM?.epley).filter(Number.isFinite)
  const bestActualKg = actualCandidates.length ? Math.max(...actualCandidates) : null
  const bestE1RMEpleyKg = e1rmCandidates.length ? Math.max(...e1rmCandidates) : null
  return {
    movementId,
    targetKg,
    status: bestActualKg !== null ? 'available' : 'insufficient_verified_load',
    bestActualKg,
    bestE1RMEpleyKg,
    gapActualKg: bestActualKg !== null ? round(Math.max(0, targetKg - bestActualKg), 1) : null,
    gapE1RMKg: bestE1RMEpleyKg !== null ? round(Math.max(0, targetKg - bestE1RMEpleyKg), 1) : null,
    note: '仅展示已确认可比负荷下的客观差距，不预测具体达标日期。',
  }
}

/** Training load, intensity, density, and rolling deltas (no fake combined tonnage ranking). */
export function analyzeTrainingLoad(sets, { profileId, today, sessionOverrides = null } = {}) {
  const valid = (sets || []).filter(s => s?.profileId === profileId && s?.day && s.day <= today && !isPendingTrainingSet(s))
  const workSets = valid.filter(s => normalizeSetType(s) !== 'warmup')
  const sessions = groupTrainingSessions(valid, { profileId, sessionOverrides })

  const inRange = (arr, start, end) => arr.filter(r => r.day >= start && r.day <= end)
  const r7 = inRange(workSets, dayOffset(today, -6), today)
  const p7 = inRange(workSets, dayOffset(today, -13), dayOffset(today, -7))
  const r28 = inRange(workSets, dayOffset(today, -27), today)
  const p28 = inRange(workSets, dayOffset(today, -55), dayOffset(today, -28))

  const rirCounts = { missing: 0, failure: 0, nearFailure: 0, reserve: 0 }
  for (const s of r28) {
    const r = normalizeRir(s)
    if (r.bucket === 'missing') rirCounts.missing += 1
    else if (r.bucket === 'failure') rirCounts.failure += 1
    else if (r.bucket === 'near-failure') rirCounts.nearFailure += 1
    else rirCounts.reserve += 1
  }
  const timed28 = sessions.filter(s => s.day >= dayOffset(today, -27) && s.day <= today && s.spanMinutes && s.spanMinutes > 0)
  const densities = timed28.map(s => round(s.setCount / s.spanMinutes, 2))
  const knownRirCount = rirCounts.failure + rirCounts.nearFailure + rirCounts.reserve

  return {
    algorithmVersion: ANALYTICS_ALGORITHM_VERSION,
    setsLast7d: r7.length,
    setsPrev7d: p7.length,
    setsLast28d: r28.length,
    setsPrev28d: p28.length,
    weeklyAvgSets28d: round(r28.length / 4, 1),
    rirDistribution28d: rirCounts,
    nearFailureRatio28d: knownRirCount > 0 ? round((rirCounts.failure + rirCounts.nearFailure) / knownRirCount, 3) : null,
    avgSetsPerMin28d: mean(densities),
    medianSetsPerMin28d: median(densities),
    avgSpanMinutes28d: mean(timed28.map(s => s.spanMinutes)),
    note: '未将自由重量、器械配重和自重混算成单一总吨位排名；训练负荷不等同于实际增肌量。',
  }
}

/**
 * Explainable local muscle recovery status (ZERO fake percentages like "恢复92%").
 */
export function analyzeMuscleRecovery(sets, {
  profileId,
  today,
  dailyRecovery = [],
  strengthProgress = [],
  healthSummary = null,
  overrides = null,
} = {}) {
  const muscleSummary = summarizeMuscleLoad(sets, { profileId, today, overrides })
  const latestRecovery = [...(dailyRecovery || [])].filter(r => r?.day && r.day <= today).sort((a, b) => b.day.localeCompare(a.day))[0] || null
  const recentEnergy = latestRecovery?.day === today && Number.isInteger(latestRecovery.energy) ? latestRecovery.energy : null
  const jointPainList = latestRecovery?.day === today && Array.isArray(latestRecovery.jointPain) ? latestRecovery.jointPain : []
  const sorenessMap = latestRecovery?.day === today && latestRecovery.soreness ? latestRecovery.soreness : {}

  const items = muscleSummary.muscles.map(m => {
    const evidence = []
    if (m.hoursSinceLast !== null) {
      evidence.push(`上次直接训练距今 ${Math.round(m.hoursSinceLast)} 小时${m.hoursTimeExact ? '' : '（按日期估算）'}`)
    }
    evidence.push(`最近7天直接 ${m.direct7d} 组 / 辅助 ${m.secondary7d} 组`)
    if (m.nearFailureSets28d > 0) evidence.push(`近28天接近力竭 ${m.nearFailureSets28d} 组`)

    const sore = Number.isInteger(sorenessMap[m.region]) ? sorenessMap[m.region] : (Number.isInteger(sorenessMap[m.muscle]) ? sorenessMap[m.muscle] : null)
    if (sore !== null) evidence.push(`今日主观酸痛 ${['不酸', '轻微', '明显', '影响动作'][sore]}`)
    if (recentEnergy !== null) evidence.push(`今日精力 ${recentEnergy}/5`)

    const relevantStreams = strengthProgress.filter(s => s.movementId && s.trend !== '数据不足').slice(0, 6)
    const declining = relevantStreams.some(s => s.trend === '连续下降')
    const severePain = jointPainList.some(j => Number.isFinite(j.score) && j.score >= 6)
    const sleepLow = healthSummary?.sleepDeltaMinutes !== null && healthSummary?.sleepDeltaMinutes !== undefined && healthSummary.sleepDeltaMinutes <= -90

    if (sleepLow) evidence.push(`近期睡眠低于基线 ${Math.abs(Math.round(healthSummary.sleepDeltaMinutes))} 分钟`)
    if (declining) evidence.push('近期部分动作存在连续下降线索')

    let status = '数据不足'
    if (m.totalDirectSets < 2 && m.hoursSinceLast === null) {
      status = '数据不足'
    } else if (sore === 3 || severePain) {
      status = '建议暂停相关高强度动作'
      if (severePain) evidence.push('记录了较明显关节不适')
    } else if ((m.hoursSinceLast !== null && m.hoursSinceLast < 24 && m.direct7d >= 8) || (sore === 2 && declining)) {
      status = '建议减少训练量'
    } else if ((m.hoursSinceLast !== null && m.hoursSinceLast < 48) || sore === 2 || sleepLow || recentEnergy === 1 || recentEnergy === 2) {
      status = '建议热身后评估'
    } else {
      status = '可按计划尝试'
    }

    return {
      muscle: m.muscle,
      region: m.region,
      status,
      hoursSinceLast: m.hoursSinceLast,
      direct7d: m.direct7d,
      secondary7d: m.secondary7d,
      direct28d: m.direct28d,
      sorenessToday: sore,
      trend: m.trend,
      evidence,
    }
  })

  return {
    algorithmVersion: ANALYTICS_ALGORITHM_VERSION,
    items,
    disclaimer: '基于实际记录间隔、组数、主观反馈及可用健康基线的客观线索，不输出无验证依据的恢复百分比，也不构成医疗建议。',
  }
}

/** Body composition trends per device (never mixes different scales or confuses skeletal muscle with LBM). */
export function analyzeBodyTrends(bodyStats, { profileId, today, goals = null } = {}) {
  const rows = (bodyStats || [])
    .filter(b => b?.profileId === profileId && b?.day && b.day <= today)
    .sort((a, b) => a.day.localeCompare(b.day))

  const withHeight = [...rows].reverse().find(r => Number.isFinite(r.height) && r.height > 0)
  const heightM = withHeight ? withHeight.height / 100 : null
  const cut7 = dayOffset(today, -6)
  const cut28 = dayOffset(today, -27)

  const weights7 = rows.filter(r => r.day >= cut7 && Number.isFinite(r.weight)).map(r => r.weight)
  const weights28 = rows.filter(r => r.day >= cut28 && Number.isFinite(r.weight)).map(r => r.weight)
  const latest = rows[rows.length - 1] || null
  const latestWeight = [...rows].reverse().find(r => Number.isFinite(r.weight)) || null
  const latestFat = [...rows].reverse().find(r => Number.isFinite(r.bodyFat)) || null
  const latestWaist = [...rows].reverse().find(r => Number.isFinite(r.waist)) || null
  const latestMuscle = [...rows].reverse().find(r => Number.isFinite(r.skeletalMuscle)) || null

  const bmi = latestWeight && heightM ? round(latestWeight.weight / (heightM * heightM), 1) : null
  const fatMassKg = latestWeight && latestFat && latestWeight.day === latestFat.day
    ? round(latestWeight.weight * (latestFat.bodyFat / 100), 2)
    : Number.isFinite(latest?.fatMass) ? latest.fatMass : null
  const leanBodyMassKg = latestWeight && fatMassKg !== null
    ? round(latestWeight.weight - fatMassKg, 2)
    : Number.isFinite(latest?.leanMass) ? latest.leanMass : null

  const byMonth = new Map()
  for (const r of rows) {
    if (!Number.isFinite(r.weight)) continue
    const m = r.day.slice(0, 7)
    if (!byMonth.has(m)) byMonth.set(m, [])
    byMonth.get(m).push(r.weight)
  }
  const byDevice = {}
  for (const r of rows) {
    const dev = r.measureDevice || 'default'
    if (!byDevice[dev]) byDevice[dev] = []
    byDevice[dev].push({ day: r.day, weight: r.weight ?? null, bodyFat: r.bodyFat ?? null, skeletalMuscle: r.skeletalMuscle ?? null })
  }

  return {
    sampleCount: rows.length,
    latestWeightKg: latestWeight?.weight ?? null,
    latestWeightDay: latestWeight?.day ?? null,
    weightAvg7d: mean(weights7),
    weightAvg28d: mean(weights28),
    monthlyWeightMedian: [...byMonth.entries()].map(([month, arr]) => ({ month, medianKg: median(arr), samples: arr.length })),
    latestBodyFatPct: latestFat?.bodyFat ?? null,
    latestSkeletalMuscleKg: latestMuscle?.skeletalMuscle ?? null,
    latestWaistCm: latestWaist?.waist ?? null,
    bmi,
    fatMassKg,
    leanBodyMassKg,
    perDeviceSeries: byDevice,
    goalGaps: goals ? {
      weightGapKg: Number.isFinite(goals.targetWeightKg) && latestWeight ? round(latestWeight.weight - goals.targetWeightKg, 1) : null,
      bodyFatGapPct: Number.isFinite(goals.targetBodyFat) && latestFat ? round(latestFat.bodyFat - goals.targetBodyFat, 1) : null,
      leanMassGapKg: Number.isFinite(goals.targetLeanMassKg) && leanBodyMassKg !== null ? round(goals.targetLeanMassKg - leanBodyMassKg, 1) : null,
    } : null,
    note: '骨骼肌量（体脂秤估算）与去脂体重分开记录；不同测量设备不自动混算平均。',
  }
}

/** Audit dataset completeness, missingness, and time/load/RIR reliability. */
export function buildDataQualityReport(sets, { profileId, today, healthRecordCount = 0, recoveryCount = 0 } = {}) {
  const mine = (sets || []).filter(s => s?.profileId === profileId && s?.day && s.day <= today)
  let warmupSets = 0
  let workSets = 0
  let unknownTypeSets = 0
  let withRir = 0
  let nearFailureSets = 0
  let pendingSets = 0
  let uncertainSets = 0
  let reliableTimeSets = 0
  let verifiedLoadSets = 0

  for (const s of mine) {
    const t = normalizeSetType(s)
    if (t === 'warmup') warmupSets += 1
    else if (t === 'work') workSets += 1
    else unknownTypeSets += 1
    const r = normalizeRir(s)
    if (r.rir !== null) withRir += 1
    if (r.bucket === 'failure' || r.bucket === 'near-failure') nearFailureSets += 1
    if (isPendingTrainingSet(s)) pendingSets += 1
    if (hasUncertainLoadNote(s)) uncertainSets += 1
    if (s.performedAt && s.timeAccuracy !== 'unknown') reliableTimeSets += 1
    if (s.loadSnapshot?.loadVerified) verifiedLoadSets += 1
  }

  return {
    algorithmVersion: ANALYTICS_ALGORITHM_VERSION,
    totalSets: mine.length,
    workSets,
    warmupSets,
    unknownTypeSets,
    completeWorkSets: mine.filter(s => normalizeSetType(s) !== 'warmup' && !isPendingTrainingSet(s)).length,
    withRirSets: withRir,
    nearFailureSets,
    pendingOrMissingSets: pendingSets,
    uncertainNoteSets: uncertainSets,
    reliableTimeSets,
    verifiedLoadSets,
    healthRecordCount,
    dailyRecoveryCount: recoveryCount,
    ratio: (n) => mine.length ? round(n / mine.length, 3) : null,
    coverageNote: '缺失字段与未知历史组不会被自动填充为默认值；旧统计规则与新版真实组类型分开统计。',
  }
}
