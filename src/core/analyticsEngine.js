// Pure sports-science analytics engine (v2):
// - Strict 5-bucket set quality: confirmedWorkSets / confirmedWarmupSets / unknownTypeSets / incompleteSets / excludedSets
// - Localized movement ↔ muscle ↔ joint recovery (bench decline NEVER flags legs; knee pain NEVER flags upper body!)
// - Unified body data integration (manual + Mi scale + Health Connect + JSON) with per-device segmentation
// - Separate Epley/Brzycki e1RM, multi-session strength trends, zero fake recovery percentages.
import { canonicalMovementId, isDistance, isTimed } from './movements.js'
import { comparableLoad, equipmentContextKey, hasUncertainLoadNote } from './loadContext.js'
import { standardizeSetLoad } from './loadStandardization.js'
import { isPendingTrainingSet } from './dataProgress.js'
import { mentionsDeload, normalizeRir, normalizeSetType } from './trainingMetricsMeta.js'
import { groupTrainingSessions } from './trainingSessionTiming.js'
import { MUSCLE_REGION, jointsForMuscle, musclesForJoint, musclesForMovement } from './muscleMap.js'
import { muscleFatigue } from './muscleFatigue.js'
import { recoveryTrial } from './recoveryTrial.js'
import { buildUnifiedBodyMeasurements } from './bodyDataLayer.js'

export const ANALYTICS_ALGORITHM_VERSION = 'analytics-v2'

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

/** Classify every set into exactly one primary data-quality bucket. */
export function classifySetQuality(set) {
  if (!set || !set.day || !set.profileId) return 'excluded'
  if (isPendingTrainingSet(set)) return 'incomplete'
  const type = normalizeSetType(set)
  if (hasUncertainLoadNote(set)) return 'excluded'
  if (type === 'warmup') return 'confirmed_warmup'
  if (type === 'work') return 'confirmed_work'
  return 'unknown_type'
}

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
  const confidence = !canUseRir ? (reps <= 8 ? 'medium' : 'low') : (basisReps <= 8 ? 'high' : 'medium')
  return { epley, brzycki, confidence, basisReps, usedRir: canUseRir }
}

/**
 * Build comparable strength progression summary for every distinct
 * (movement, equipment/loadContext, mode, perSide, unit) stream.
 */
export function analyzeStrengthProgress(sets, { profileId, today, bodyStats = [], healthRecords = [], sessionOverrides = null, movementMuscleOverrides = null } = {}) {
  const unifiedBody = buildUnifiedBodyMeasurements({ documentBodyStats: bodyStats, healthRecords, profileId, today })
  const bwByDay = new Map()
  for (const b of unifiedBody.dailyRepresentatives) {
    if (Number.isFinite(b.weight) && b.weight > 0) bwByDay.set(b.day, b.weight)
  }
  const sessions = groupTrainingSessions(sets, { profileId, sessionOverrides })
  const intervalBySetId = new Map()
  for (const s of sessions) {
    for (const row of s.intervals) intervalBySetId.set(row.setId, row.sameMoveIntervalSec)
  }

  const streams = new Map()
  for (const set of sets || []) {
    if (set?.profileId !== profileId || !set?.day || set.day > today) continue
    if (isPendingTrainingSet(set) || typeof set.movementId !== 'string' || !set.movementId.trim()) continue
    if (set.deleted || normalizeSetType(set) === 'warmup' || hasUncertainLoadNote(set)) continue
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
      const mInfo = musclesForMovement(set.movementId, { overrides: movementMuscleOverrides, equipmentId: set.equipmentId, recordedName:set.movementName })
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
        primaryMuscles: mInfo.primary,
        secondaryMuscles: mInfo.secondary,
        rows: [],
      })
    }
    const rir = normalizeRir(set)
    const canEstimate = !std.isAssisted && std.mode !== 'body' && std.verified && Number.isFinite(std.standardizedKg) && std.standardizedKg > 0
    const e1rm = canEstimate ? estimate1RM(std.standardizedKg, set.reps, { rir: rir.rir, rirCapped: rir.rirCapped, verified: true }) : null
    streams.get(key).rows.push({
      id: set.id,
      day: set.day,
      setType: normalizeSetType(set),
      weight: std.rawWeight,
      standardizedKg: std.standardizedKg,
      verifiedLoad: std.verified,
      ...(mentionsDeload(set) ? {deload:true} : {}),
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
        if (stream.isAssisted) return (a.weight ?? Infinity) - (b.weight ?? Infinity) || b.reps - a.reps || (b.rir ?? -1) - (a.rir ?? -1)
        return (b.e1rmEpley ?? -1) - (a.e1rmEpley ?? -1) || (b.weight ?? -1) - (a.weight ?? -1) || b.reps - a.reps || (b.rir ?? -1) - (a.rir ?? -1)
      })[0]
    }
    const daily = orderedDays.map(day => {
      const ds = byDay.get(day)
      const vols = ds.map(r => r.volume).filter(Number.isFinite)
      const repsArr = ds.map(r => r.reps).filter(Number.isFinite)
      const dropoff = ds.length >= 2 && repsArr[0] > 0 ? round((repsArr[repsArr.length - 1] - repsArr[0]) / repsArr[0], 2) : null
      return { day, sets: ds, best: pickBest(ds), avgVolume: mean(vols), intraSessionRepDropoff: dropoff }
    })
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

    // Multi-session trend classification (aligned with Round 2 exact labels).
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
        trend = '力量明显进步'
      } else if (score(daily[daily.length - 1].best) < score(daily[daily.length - 2].best) &&
        score(daily[daily.length - 2].best) < score(daily[daily.length - 3].best)) {
        trend = '近期持续下降'
      } else if (curScore < prevScores[prevScores.length - 1] * 0.98) {
        trend = '单次波动'
      } else {
        trend = '表现基本稳定'
      }
    }

    const bestWithE1rm = stream.rows.filter(r => r.e1rmEpley !== null).sort((a, b) => b.e1rmEpley - a.e1rmEpley)[0] || null
    const bestBw = allBest?.bodyWeightKg && Number.isFinite(allBest.standardizedKg) && !stream.isAssisted
      ? round(allBest.standardizedKg / allBest.bodyWeightKg, 2)
      : null
    const volumeLast30 = round(stream.rows.filter(r => r.day >= cut30 && r.volume !== null).reduce((s, r) => s + r.volume, 0), 1)
    const confirmedWorkRows = stream.rows.filter(r => r.setType === 'work').length
    const unknownTypeRows = stream.rows.filter(r => r.setType !== 'work').length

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
      primaryMuscles: stream.primaryMuscles,
      secondaryMuscles: stream.secondaryMuscles,
      sessionCount: daily.length,
      setCount: stream.rows.length,
      confirmedWorkRows,
      unknownTypeRows,
      maxWeight: Number.isFinite(maxWeight) ? maxWeight : null,
      allTimeBest: allBest,
      latestSession: latest ? { day: latest.day, best: latest.best, setCount: latest.sets.length, avgVolume: latest.avgVolume, intraSessionRepDropoff: latest.intraSessionRepDropoff } : null,
      recent3: daily.slice(-3).map(d => ({ day: d.day, best: d.best })),
      recent5: daily.slice(-5).map(d => ({ day: d.day, best: d.best })),
      last30Sessions: daily.filter(d => d.day >= cut30).length,
      last90Sessions: daily.filter(d => d.day >= cut90).length,
      volumeLast30Kg: volumeLast30,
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

export function targetStrengthGap(progressStreams, { movementId = 'preset:bench-press', targetKg = 100 } = {}) {
  if (!Number.isFinite(targetKg) || targetKg <= 0) return null
  const matches = (progressStreams || []).filter(s => s.movementId === movementId && !s.isAssisted && !s.loadContext.startsWith('machine:') && s.mode !== 'dumbbell')
  if (!matches.length) return { movementId, targetKg, status: 'insufficient_data', bestActualKg: null, bestE1RMEpleyKg: null, gapActualKg: null, gapE1RMKg: null }
  const actualCandidates = matches.map(s => s.allTimeBest?.standardizedKg).filter(Number.isFinite)
  const e1rmCandidates = matches.map(s => s.bestE1RM?.epley).filter(Number.isFinite)
  const bestActualKg = actualCandidates.length ? Math.max(...actualCandidates) : null
  const bestE1RMEpleyKg = e1rmCandidates.length ? Math.max(...e1rmCandidates) : null
  return {
    movementId, targetKg,
    status: bestActualKg !== null ? 'available' : 'insufficient_verified_load',
    bestActualKg, bestE1RMEpleyKg,
    gapActualKg: bestActualKg !== null ? round(Math.max(0, targetKg - bestActualKg), 1) : null,
    gapE1RMKg: bestE1RMEpleyKg !== null ? round(Math.max(0, targetKg - bestE1RMEpleyKg), 1) : null,
    note: '仅展示已确认可比负荷下的客观差距，不预测具体达标日期。',
  }
}

/** Training load reporting STRICT (confirmed work only) vs LENIENT (includes valid unknown historical sets). */
export function analyzeTrainingLoad(sets, { profileId, today, sessionOverrides = null } = {}) {
  const mine = (sets || []).filter(s => s?.profileId === profileId && s?.day && s.day <= today)
  const classified = mine.map(set => ({ set, quality: classifySetQuality(set) }))
  const confirmedWork = classified.filter(x => x.quality === 'confirmed_work').map(x => x.set)
  const lenientWork = classified.filter(x => ['confirmed_work', 'confirmed_warmup', 'unknown_type'].includes(x.quality)).map(x => x.set)
  const validForSessions = classified.filter(x => x.quality !== 'incomplete' && x.quality !== 'excluded').map(x => x.set)
  const sessions = groupTrainingSessions(validForSessions, { profileId, sessionOverrides })

  const inRange = (arr, start, end) => arr.filter(r => r.day >= start && r.day <= end)
  const s7 = inRange(confirmedWork, dayOffset(today, -6), today).length
  const sPrev7 = inRange(confirmedWork, dayOffset(today, -13), dayOffset(today, -7)).length
  const s28 = inRange(confirmedWork, dayOffset(today, -27), today).length
  const sPrev28 = inRange(confirmedWork, dayOffset(today, -55), dayOffset(today, -28)).length
  const l7 = inRange(lenientWork, dayOffset(today, -6), today).length
  const lPrev7 = inRange(lenientWork, dayOffset(today, -13), dayOffset(today, -7)).length
  const l28 = inRange(lenientWork, dayOffset(today, -27), today).length
  const lPrev28 = inRange(lenientWork, dayOffset(today, -55), dayOffset(today, -28)).length

  const rirCounts = { missing: 0, failure: 0, nearFailure: 0, reserve: 0 }
  for (const s of inRange(lenientWork, dayOffset(today, -27), today)) {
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
    // Canonical analysis counts include every measured, non-uncertain group.
    // Dashboard counts all complete measurements; uncertain measurements
    // are visible as recorded activity but not used for fatigue/intensity.
    recordedSetsLast7d: inRange(mine.filter(s=>!isPendingTrainingSet(s)),dayOffset(today,-6),today).length,
    setsLast7d: l7,
    setsPrev7d: lPrev7,
    setsLast28d: l28,
    setsPrev28d: lPrev28,
    weeklyAvgSets28d: round(l28 / 4, 1),
    strictConfirmedSetsLast7d: s7,
    strictConfirmedSetsPrev7d: sPrev7,
    strictConfirmedSetsLast28d: s28,
    strictConfirmedSetsPrev28d: sPrev28,
    strictWeeklyAvgSets28d: round(s28 / 4, 1),
    unknownIncludedLast7d: inRange(classified.filter(x => x.quality === 'unknown_type').map(x=>x.set),dayOffset(today,-6),today).length,
    unknownIncludedLast28d: inRange(classified.filter(x => x.quality === 'unknown_type').map(x=>x.set),dayOffset(today,-27),today).length,
    rirDistribution28d: rirCounts,
    nearFailureRatio28d: knownRirCount > 0 ? round((rirCounts.failure + rirCounts.nearFailure) / knownRirCount, 3) : null,
    avgSetsPerMin28d: mean(densities),
    medianSetsPerMin28d: median(densities),
    avgSpanMinutes28d: mean(timed28.map(s => s.spanMinutes)),
    note: '所有有效训练组统一统计，不混算不同器械或自重负荷。',
  }
}

/**
 * Localized muscle recovery analysis (Round 2 bug fix!):
 * - Declining movement ONLY affects its own primary/secondary muscles (never legs for bench press!).
 * - Joint pain ONLY affects muscles anatomically linked to that joint (never upper body for knee pain!).
 * - Global cues (illness tag, poor sleep vs prior baseline, low energy 1-2, high post-fatigue) are separated cleanly.
 * - ZERO fabricated recovery percentages!
 */
export function analyzeMuscleRecovery(sets, {
  profileId,
  today,
  dailyRecovery = [],
  healthSummary = null,
  sessionOverrides = null,
  overrides = null,
  nowMs = Date.now(),
  includeRecordDetails = false,
} = {}) {
  const feedback = (dailyRecovery || []).filter(r => r?.profileId === profileId && r.day && r.day <= today)
  const excludedDays = new Set(), excludedLocalDays = new Map()
  for (const r of feedback) {
    if (r.tags?.includes?.('感冒/生病')) excludedDays.add(r.day)
    const affected = new Set(Object.keys(r.localDiscomfort||{}).filter(name=>r.localDiscomfort[name]===true && Object.hasOwn(MUSCLE_REGION,name)))
    for (const pain of Array.isArray(r.jointPain) ? r.jointPain : []) {
      if (pain?.score >= 6) for (const muscle of musclesForJoint(pain.joint)) affected.add(muscle)
    }
    for (const [muscle,region] of Object.entries(MUSCLE_REGION)) {
      if ((r.soreness?.[muscle] ?? r.soreness?.[region]) === 3) affected.add(muscle)
    }
    for (const muscle of affected) {
      if (!excludedLocalDays.has(muscle)) excludedLocalDays.set(muscle,new Set())
      excludedLocalDays.get(muscle).add(r.day)
    }
  }
  const summary = muscleFatigue(sets, { profileId, today, overrides, nowMs, sessionOverrides, excludedDays, excludedLocalDays, includeRecordDetails },
    { classifySetQuality, estimate1RM })
  const latestRecovery = feedback.sort((a, b) => b.day.localeCompare(a.day))[0] || null
  const isTodayRec = latestRecovery?.day === today
  const recentEnergy = isTodayRec && Number.isInteger(latestRecovery.energy) ? latestRecovery.energy : null
  const postFatigue = isTodayRec && Number.isInteger(latestRecovery.postFatigue) ? latestRecovery.postFatigue : null
  const tagsToday = isTodayRec && Array.isArray(latestRecovery.tags) ? latestRecovery.tags : []
  const jointPainList = isTodayRec && Array.isArray(latestRecovery.jointPain) ? latestRecovery.jointPain : []
  const sorenessMap = isTodayRec && latestRecovery.soreness ? latestRecovery.soreness : {}

  // Global systemic factors kept distinct from local muscle fatigue!
  const globalCues = []
  const isIll = tagsToday.includes('感冒/生病')
  if (isIll) globalCues.push('今日标记感冒/生病（全身因素）')
  const sleepLow = Number.isFinite(healthSummary?.sleepDeltaMinutes) && healthSummary.sleepDeltaMinutes <= -90
  if (sleepLow) globalCues.push(`近7天睡眠低于基线 ${Math.abs(Math.round(healthSummary.sleepDeltaMinutes))} 分钟（全身因素）`)
  if (Number.isFinite(healthSummary?.rhrDeltaBpm) && healthSummary.rhrDeltaBpm >= 5) {
    globalCues.push(`近7天静息心率高于基线 ${round(healthSummary.rhrDeltaBpm, 1)} bpm（全身因素）`)
  }
  if (recentEnergy !== null && recentEnergy <= 2) globalCues.push(`今日主观精力偏低 ${recentEnergy}/5`)
  if (postFatigue !== null && postFatigue >= 4) globalCues.push(`近期训后整体疲劳 ${postFatigue}/5`)

  // Only compare like HRV metrics on one source/device, with coverage in both windows.
  for (const [metric, series] of Object.entries(healthSummary?.hrvByType || {})) {
    if (!['RMSSD','SDNN','avg_hrv','hrv_median'].includes(metric) || !series?.baselineWindow ||
        !(series.samples >= 7) || series.sourceConflictDays || !(series.avg > 0)) continue
    const samples = series.series || []
    const sources = new Set(samples.map(p => p.source))
    const recent = samples.filter(p => p.day >= series.recentWindow?.start)
    if (series.consistentDevice && sources.size === 1 && recent.length >= 3 && series.delta7VsBaseline < -0.15 * series.avg) {
      globalCues.push(`近7天心率变异性（${metric}）低于个人基线，仅作全身参考`)
    }
  }

  const items = summary.items.map(m => {
    const region = MUSCLE_REGION[m.muscle]
    const joints = jointsForMuscle(m.muscle)
    const localJointPain = jointPainList.filter(j => joints.includes(j?.joint) && j.score > 0)
    const sorenessToday = sorenessMap[m.muscle] ?? sorenessMap[region] ?? null
    const localDecliningMovements = m.performances.filter(p => p.trend === '近期持续下降').map(p => p.name)
    const reportedDiscomfort=latestRecovery?.day===today && latestRecovery.localDiscomfort?.[m.muscle]===true
    const pause = reportedDiscomfort || sorenessToday === 3 || localJointPain.some(j => j.score >= 6)
    const cautious = sorenessToday === 2 || localJointPain.some(j => j.score >= 3)
    const state = pause ? 'high' : cautious && ['ready','unknown'].includes(m.state) ? 'recovering' : m.state
    const status = pause ? '建议暂停相关高强度动作' : {
      high:'建议减少训练量', recovering:'建议先热身评估', ready:'可按计划尝试', unknown:'数据不足',
    }[state]
    const trial = recoveryTrial({...m,state,pause,cautious},{nowMs,isIll,hasCues:globalCues.length>0})
    const advice = trial.text
    const evidence = []
    if (m.lastTraining) {
      const when = m.lastTraining.accuracy === 'unknown' ? m.lastTraining.day + '（仅日期）'
        : m.lastTraining.hours < 1 ? '不到1小时' : '约' + Math.round(m.lastTraining.hours) + '小时'
      evidence.push(`上次${m.lastTraining.role}训练${m.lastTraining.accuracy === 'unknown' ? '在' : '距今'}${when}`)
      if (m.nearFailure7d) evidence.push(`近7天有${m.nearFailure7d}组记录为力竭或仅余1次`)
      if (m.state !== 'unknown') {
        const remaining = {ready:'已较低', recovering:'仍有累积', high:'仍较高'}[m.state]
        evidence.push(`综合训练量与间隔，估计局部负荷${remaining}`)
      }
    }
    if (reportedDiscomfort) evidence.push('今日已记录局部不适')
    if (sorenessToday !== null) evidence.push('今日酸痛' + ['不明显','轻微','明显','影响动作'][sorenessToday])
    if (localJointPain.length) evidence.push(localJointPain.map(j => j.joint + '不适 ' + j.score + '/10').join('、'))
    if (localDecliningMovements.length) evidence.push(localDecliningMovements.slice(0,2).join('、') + '近期持续下降')
    return {
      direct7d:0, secondary7d:0, direct28d:0, secondary28d:0, direct90d:0, secondary90d:0,
      direct24h:0, direct48h:0, direct72h:0, hoursSinceLast:null, hoursSinceSecondary:null,
      ...m, region, joints, state, status, advice, trial, evidence, sorenessToday, localJointPain,
      localDecliningMovements, pause, cautious, reportedDiscomfort,
    }
  }).sort((a,b) => Number(b.pause) - Number(a.pause) || b.fatigue - a.fatigue || b.stimulus90d - a.stimulus90d)

  return {
    ...summary, algorithmVersion: ANALYTICS_ALGORITHM_VERSION, globalCues, isIll, items,
    disclaimer: '依据有效训练记录、强度、时间与个人可比表现估算。颜色是训练参考，不能测量肌肉修复程度或替代医疗诊断。',
  }
}

/** Body composition trends powered by unified bodyDataLayer (manual + scale + HC + JSON). */
export function analyzeBodyTrends(bodyStats, { profileId, today, healthRecords = [], goals = null } = {}) {
  const unified = buildUnifiedBodyMeasurements({ documentBodyStats: bodyStats, healthRecords, profileId, today })
  const rows = unified.dailyRepresentatives
  const withHeight = [...rows].reverse().find(r => Number.isFinite(r.height) && r.height > 0)
  const heightM = withHeight ? withHeight.height / 100 : null
  const cut7 = dayOffset(today, -6)
  const cut28 = dayOffset(today, -27)
  const weights7 = rows.filter(r => r.day >= cut7 && Number.isFinite(r.weight)).map(r => r.weight)
  const weights28 = rows.filter(r => r.day >= cut28 && Number.isFinite(r.weight)).map(r => r.weight)
  const latestWeight = [...rows].reverse().find(r => Number.isFinite(r.weight)) || null
  const latestFat = [...rows].reverse().find(r => Number.isFinite(r.bodyFat)) || null
  const latestWaist = [...rows].reverse().find(r => Number.isFinite(r.waist)) || null
  const latestMuscle = [...rows].reverse().find(r => Number.isFinite(r.skeletalMuscle)) || null
  const latestTotalMuscle = [...rows].reverse().find(r => Number.isFinite(r.muscleMass)) || null
  const latestBone = [...rows].reverse().find(r => Number.isFinite(r.boneMass)) || null
  const latestWater = [...rows].reverse().find(r => Number.isFinite(r.bodyWater)) || null
  const latestBmr = [...rows].reverse().find(r => Number.isFinite(r.bmr)) || null
  const latestVisceral = [...rows].reverse().find(r => Number.isFinite(r.visceralFat)) || null

  const bmi = latestWeight?.bmi ?? (latestWeight && heightM ? round(latestWeight.weight / (heightM * heightM), 1) : null)
  const fatMassKg = latestWeight?.fatMass ?? (latestWeight && latestFat && latestWeight.day === latestFat.day
    ? round(latestWeight.weight * (latestFat.bodyFat / 100), 2)
    : null)
  const leanBodyMassKg = latestWeight?.leanMass ?? (latestWeight && fatMassKg !== null
    ? round(latestWeight.weight - fatMassKg, 2)
    : null)

  const byMonth = new Map()
  for (const r of rows) {
    if (!Number.isFinite(r.weight)) continue
    const m = r.day.slice(0, 7)
    if (!byMonth.has(m)) byMonth.set(m, [])
    byMonth.get(m).push(r.weight)
  }

  return {
    sampleCount: rows.length,
    rawRecordCount: unified.allRaw.length,
    anomalyCount: unified.anomalyCount,
    devices: unified.devices,
    deviceSwitched: unified.deviceSwitched,
    selectionPolicy: unified.selectionPolicy,
    latestWeightKg: latestWeight?.weight ?? null,
    latestWeightDay: latestWeight?.day ?? null,
    latestWeightSource: latestWeight?.dataSource ?? null,
    weightAvg7d: mean(weights7),
    weightAvg28d: mean(weights28),
    monthlyWeightMedian: [...byMonth.entries()].map(([month, arr]) => ({ month, medianKg: median(arr), samples: arr.length })),
    latestBodyFatPct: latestFat?.bodyFat ?? null,
    latestSkeletalMuscleKg: latestMuscle?.skeletalMuscle ?? null,
    latestMuscleMassKg: latestTotalMuscle?.muscleMass ?? null,
    latestBoneMassKg: latestBone?.boneMass ?? null,
    latestBodyWaterPct: latestWater?.bodyWater ?? null,
    latestBmr: latestBmr?.bmr ?? null,
    latestVisceralFat: latestVisceral?.visceralFat ?? null,
    latestWaistCm: latestWaist?.waist ?? null,
    bmi,
    fatMassKg,
    leanBodyMassKg,
    perDeviceSeries: unified.perDevice,
    goalGaps: goals ? {
      weightGapKg: Number.isFinite(goals.targetWeightKg) && latestWeight ? round(latestWeight.weight - goals.targetWeightKg, 1) : null,
      bodyFatGapPct: Number.isFinite(goals.targetBodyFat) && latestFat ? round(latestFat.bodyFat - goals.targetBodyFat, 1) : null,
      leanMassGapKg: Number.isFinite(goals.targetLeanMassKg) && leanBodyMassKg !== null ? round(goals.targetLeanMassKg - leanBodyMassKg, 1) : null,
    } : null,
    note: '骨骼肌量、全身肌肉量、去脂体重与骨量严格分开记录；跨设备数据分段展示，异常体重（如 0kg）已自动排除出趋势。',
  }
}

/** Comprehensive Data Quality Check Center report (no fake composite health score!). */
export function buildDataQualityReport(sets, {
  profileId,
  today,
  healthRecords = [],
  recoveryCount = 0,
  estimatedDays = [],
  healthRecordCount = null,
} = {}) {
  const mine = (sets || []).filter(s => s?.profileId === profileId && s?.day && s.day <= today)
  let confirmedWorkSets = 0
  let confirmedWarmupSets = 0
  let unknownTypeSets = 0
  let incompleteSets = 0
  let excludedSets = 0
  let withRirSets = 0
  let nearFailureSets = 0
  let reliableTimeSets = 0
  let verifiedLoadSets = 0
  let comparableSets = 0
  let withEquipmentSets = 0
  let withSessionSets = 0

  for (const s of mine) {
    const q = classifySetQuality(s)
    if (q === 'confirmed_work') confirmedWorkSets += 1
    else if (q === 'confirmed_warmup') confirmedWarmupSets += 1
    else if (q === 'unknown_type') unknownTypeSets += 1
    else if (q === 'incomplete') incompleteSets += 1
    else excludedSets += 1
    const r = normalizeRir(s)
    if (r.rir !== null) withRirSets += 1
    if (r.bucket === 'failure' || r.bucket === 'near-failure') nearFailureSets += 1
    if (s.performedAt && s.timeAccuracy !== 'unknown') reliableTimeSets += 1
    if (s.loadSnapshot?.loadVerified) verifiedLoadSets += 1
    if (comparableLoad(s)) comparableSets += 1
    if (s.equipmentId || s.loadContext) withEquipmentSets += 1
    if (s.sessionId) withSessionSets += 1
  }

  const ratio = (n) => mine.length ? round(n / mine.length, 3) : null
  const myHealth = (healthRecords || []).filter(r => r?.profileId === profileId)
  const sleepDays = new Set(myHealth.filter(r => r.kind === 'sleep' && r.day >= dayOffset(today, -27) && r.day <= today).map(r => r.day)).size
  const rhrDays = new Set(myHealth.filter(r => r.kind === 'resting_heart_rate' && r.day >= dayOffset(today, -27) && r.day <= today).map(r => r.day)).size
  const weightDays = new Set(myHealth.filter(r => (r.kind === 'weight' || r.kind === 'body_comp') && r.day >= dayOffset(today, -27) && r.day <= today).map(r => r.day)).size
  const hrvDays = new Set(myHealth.filter(r => r.kind === 'hrv' && r.day >= dayOffset(today, -27) && r.day <= today).map(r => r.day)).size
  const anomalyHealth = myHealth.filter(r => r.qualityFlags?.some(f => f.startsWith('anomaly_'))).length
  const dupHealth = myHealth.filter(r => r.qualityFlags?.includes('cross_source_duplicate')).length
  const decidableEst = (estimatedDays || []).filter(d => d.classification !== '数据不足' && d.classification !== '无法判断').length

  const suggestions = []
  const workLike = confirmedWorkSets + confirmedWarmupSets + unknownTypeSets
  if (workLike >= 10 && withRirSets / workLike < 0.3) {
    suggestions.push(`最近 ${workLike} 组有效训练中仅 ${withRirSets} 组记录了余力(RIR)，可在每个动作最后一组顺手点一下「还能做几次」。`)
  }
  if (sleepDays > 0 && sleepDays < 24) {
    suggestions.push(`近 28 天中有 ${28 - sleepDays} 天缺少睡眠记录，恢复线索仅供参考。`)
  }
  if (mine.length > 0 && verifiedLoadSets === 0) {
    suggestions.push('尚未确认杠铃杆重/器械起始阻力，加片模式暂不自动假设 20kg 杆重。')
  }
  if (anomalyHealth > 0) {
    suggestions.push(`发现 ${anomalyHealth} 条健康异常记录（如 0kg），已自动排除出趋势分析。`)
  }

  return {
    algorithmVersion: ANALYTICS_ALGORITHM_VERSION,
    totalSets: mine.length,
    confirmedWorkSets,
    confirmedWarmupSets,
    unknownTypeSets,
    incompleteSets,
    excludedSets,
    // Compatibility aliases
    workSets: confirmedWorkSets,
    warmupSets: confirmedWarmupSets,
    completeWorkSets: workLike,
    validSets: workLike,
    pendingOrMissingSets: incompleteSets,
    uncertainNoteSets: excludedSets,
    withRirSets,
    nearFailureSets,
    reliableTimeSets,
    verifiedLoadSets,
    comparableSets,
    withEquipmentSets,
    withSessionSets,
    coverageRatios: {
      confirmedWork: ratio(confirmedWorkSets),
      warmup: ratio(confirmedWarmupSets),
      unknownType: ratio(unknownTypeSets),
      rir: ratio(withRirSets),
      comparableLoad: ratio(comparableSets),
      equipment: ratio(withEquipmentSets),
      reliableTime: ratio(reliableTimeSets),
      session: ratio(withSessionSets),
      sleep28d: round(sleepDays / 28, 3),
      rhr28d: round(rhrDays / 28, 3),
      weight28d: round(weightDays / 28, 3),
      hrv28d: round(hrvDays / 28, 3),
      decidableHistoricalDays: estimatedDays?.length ? round(decidableEst / estimatedDays.length, 3) : null,
    },
    healthRecordCount: healthRecordCount !== null ? healthRecordCount : myHealth.length,
    healthAnomalyCount: anomalyHealth,
    healthDuplicateCount: dupHealth,
    dailyRecoveryCount: recoveryCount,
    suggestions,
    ratio,
    coverageNote: '未填写 RIR 不代表力竭，未填重量不代表 0kg，无记录不代表休息；不生成无依据的综合健康总分。',
  }
}
