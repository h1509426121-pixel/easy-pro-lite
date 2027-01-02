// Isolated historical training-day estimator (v2) with:
// - 9 exact day classifications
// - Configurable personal trainingPhase context (ZERO hardcoded personal names/cities/dates!)
// - Strict guard: >7000 steps / single high HR / gym card purchase NEVER classify as strength training
// - Full backtest: TP/TN/FP/FN, Precision, Recall, F1, Specificity, coverage, time-split & negative control
// Never writes into formal training sets or invents weights/reps/movements.

import { aggregateDayRecords } from './healthDataSchema.js'
import { groupTrainingSessions } from './trainingSessionTiming.js'

export const ESTIMATOR_VERSION = 'hist-est-v2'

export const DEFAULT_EXPLORATORY_GRID = Object.freeze({
  rhrDeltas: Object.freeze([25, 30, 35]),
  nearby5MinStepCaps: Object.freeze([80, 100, 120]),
  postCardioExcludeMins: Object.freeze([0, 5, 10]),
  minPeakHrWithoutCardio: Object.freeze([105, 110, 115]),
  minSegmentMinutes: 20,
  maxSegmentMinutes: 60,
  minTenMinBuckets: 3,
  maxSegmentSteps: 600,
  cardioWindowMinutes: 90,
})

function buildGridCombos(grid = DEFAULT_EXPLORATORY_GRID) {
  const combos = []
  for (const rhrDelta of grid.rhrDeltas) {
    for (const stepCap of grid.nearby5MinStepCaps) {
      for (const excludeMin of grid.postCardioExcludeMins) {
        for (const peakMin of grid.minPeakHrWithoutCardio) {
          combos.push({ rhrDelta, stepCap, excludeMin, peakMin })
        }
      }
    }
  }
  return combos
}

function phaseForDay(phases, day) {
  return (phases || []).find(p => p && p.startDay && p.endDay && day >= p.startDay && day <= p.endDay) || null
}

function evaluateComboForDay(dayInput, combo, grid) {
  const hrSamples = (dayInput.heartRateSamples || []).filter(s => Number.isFinite(s.ms) && Number.isFinite(s.bpm)).sort((a, b) => a.ms - b.ms)
  const stepSamples = (dayInput.stepSamples || []).filter(s => Number.isFinite(s.ms) && Number.isFinite(s.steps))
  const rhr = Number.isFinite(dayInput.restingHeartRate) ? dayInput.restingHeartRate : null
  if (rhr === null || hrSamples.length < 6) return { matched: false }

  const cardio = (dayInput.workouts || []).filter(w => w.startMs && w.endMs && w.metricType !== 'strength_training' && w.metricType !== 'esport')
  const inExcludedCardio = ms => cardio.some(w => ms >= w.startMs && ms <= w.endMs + combo.excludeMin * 60000)
  const nearCardioWindow = ms => !cardio.length || cardio.some(w => ms >= w.startMs - grid.cardioWindowMinutes * 60000 && ms <= w.endMs + grid.cardioWindowMinutes * 60000)
  const stepsNear5m = ms => stepSamples.filter(s => Math.abs(s.ms - ms) <= 2.5 * 60000).reduce((sum, s) => sum + s.steps, 0)

  const hits = hrSamples.filter(s => {
    if (inExcludedCardio(s.ms)) return false
    if (!nearCardioWindow(s.ms)) return false
    if (s.bpm < rhr + combo.rhrDelta) return false
    if (stepsNear5m(s.ms) > combo.stepCap) return false
    return true
  })
  if (!hits.length) return { matched: false }

  const segments = []
  for (const pt of hits) {
    const cur = segments[segments.length - 1]
    if (!cur || pt.ms - cur.endMs > 15 * 60000) segments.push({ startMs: pt.ms, endMs: pt.ms, pts: [pt] })
    else { cur.endMs = pt.ms; cur.pts.push(pt) }
  }
  for (const seg of segments) {
    const durMin = (seg.endMs - seg.startMs) / 60000
    const buckets = new Set(seg.pts.map(p => Math.floor(p.ms / 600000))).size
    const peakHr = Math.max(...seg.pts.map(p => p.bpm))
    const segSteps = stepSamples.filter(s => s.ms >= seg.startMs && s.ms <= seg.endMs).reduce((sum, s) => sum + s.steps, 0)
    if (durMin >= grid.minSegmentMinutes && durMin <= grid.maxSegmentMinutes &&
        buckets >= grid.minTenMinBuckets && segSteps <= grid.maxSegmentSteps &&
        (cardio.length > 0 || peakHr >= combo.peakMin)) {
      return { matched: true, segment: { startMs: seg.startMs, endMs: seg.endMs, durMin: Math.round(durMin), peakHr, segSteps } }
    }
  }
  return { matched: false }
}

/**
 * Classify one day into one of 9 exact states with full evidence trail.
 * Manual confirmation always takes precedence over algorithmic inference.
 */
export function estimateHistoricalTrainingDay(dayInput, { grid = DEFAULT_EXPLORATORY_GRID, trainingPhases = [] } = {}) {
  const {
    day,
    hasStrengthLogs = false,
    sessionCount = 0,
    workouts = [],
    totalSteps = null,
    restingHeartRate = null,
    heartRateSamples = [],
    manualConfirmation = null, // { status, note, source, confirmedAt }
  } = dayInput
  const cardioWorkouts = workouts.filter(w => w.metricType !== 'strength_training' && w.metricType !== 'esport' && w.metricType !== 'outdoor_walking' && w.metricType !== 'walking')
  const walkWorkouts = workouts.filter(w => w.metricType === 'outdoor_walking' || w.metricType === 'walking')
  const deviceStrength = workouts.some(w => w.metricType === 'strength_training')
  const hasCardio = cardioWorkouts.length > 0
  const phase = phaseForDay(trainingPhases, day)
  const hrCount = heartRateSamples.length
  const dataCoverage = {
    hrSamples: hrCount,
    hasRhr: Number.isFinite(restingHeartRate),
    hasSteps: Number.isFinite(totalSteps),
    hasWorkouts: workouts.length > 0,
    hasStrengthLogs,
    phaseLabel: phase?.label || null,
  }
  const base = {
    day,
    sessionCount,
    dataCoverage,
    manualConfirmation: manualConfirmation || null,
    algorithmVersion: ESTIMATOR_VERSION,
    updatedAt: new Date().toISOString(),
  }

  // 1) User manual confirmation ALWAYS overrides inference.
  if (manualConfirmation?.status) {
    const s = manualConfirmation.status
    return {
      ...base,
      classification: s,
      actualStrengthTraining: s === '已确认力量训练' || s === '已确认力量加有氧',
      actualCardioTraining: s === '已确认力量加有氧' || s === '已确认纯有氧',
      candidateStrengthTraining: false,
      supportEvidence: [`人工确认：${s}${manualConfirmation.note ? `（${manualConfirmation.note}）` : ''}`],
      conflictEvidence: [],
      parameterPassRatio: null,
    }
  }

  // 2) Confirmed logs in Easy Pro (or explicit strength_training workout)
  if (hasStrengthLogs || deviceStrength) {
    const both = hasCardio
    return {
      ...base,
      classification: both ? '已确认力量加有氧' : '已确认力量训练',
      actualStrengthTraining: true,
      actualCardioTraining: both,
      candidateStrengthTraining: false,
      supportEvidence: [
        hasStrengthLogs ? `存在 Easy Pro 真实训练记录（${sessionCount || 1} 场）` : '存在手环力量训练运动模式记录',
        ...(both ? [`同日另有 ${cardioWorkouts.length} 条有氧记录（训练天数不重复累计）`] : []),
      ],
      conflictEvidence: [],
      parameterPassRatio: null,
    }
  }

  // 3) Insufficient HR/RHR baseline — cannot infer strength training from steps or gym membership alone!
  if (!Number.isFinite(restingHeartRate) || hrCount < 6) {
    if (hasCardio) {
      return {
        ...base,
        classification: '已确认纯有氧',
        actualStrengthTraining: false,
        actualCardioTraining: true,
        candidateStrengthTraining: false,
        supportEvidence: [`存在专项有氧记录（${cardioWorkouts.map(w => w.metricType).join('、')}）`],
        conflictEvidence: ['缺少足够心率采样，无法排除同日未记录力量训练'],
        parameterPassRatio: null,
      }
    }
    if (walkWorkouts.length > 0) {
      return {
        ...base,
        classification: '已确认普通步行',
        actualStrengthTraining: false,
        actualCardioTraining: false,
        candidateStrengthTraining: false,
        supportEvidence: ['仅存在步行/户外行走记录'],
        conflictEvidence: ['未见力量训练日志或心率片段'],
        parameterPassRatio: null,
      }
    }
    return {
      ...base,
      classification: '数据不足',
      actualStrengthTraining: false,
      actualCardioTraining: false,
      candidateStrengthTraining: false,
      supportEvidence: [],
      conflictEvidence: ['缺少静息心率或足够分时心率采样；高步数/会员卡不作为训练依据'],
      parameterPassRatio: null,
    }
  }

  // 4) Run exploratory multi-parameter sensitivity grid
  const combos = buildGridCombos(grid)
  let passed = 0
  let sampleSeg = null
  for (const combo of combos) {
    const res = evaluateComboForDay(dayInput, combo, grid)
    if (res.matched) {
      passed += 1
      if (!sampleSeg) sampleSeg = res.segment
    }
  }
  const passRatio = Math.round((passed / combos.length) * 1000) / 1000
  const supportEvidence = []
  const conflictEvidence = []
  if (sampleSeg) supportEvidence.push(`存在约 ${sampleSeg.durMin} 分钟低步数心率升高片段（峰值 ${sampleSeg.peakHr} bpm，约 ${sampleSeg.segSteps} 步）`)
  if (hasCardio) supportEvidence.push(`同日有 ${cardioWorkouts.length} 条有氧记录`)
  if (phase?.typicalTimeWindow) supportEvidence.push(`参考阶段习惯：${phase.typicalTimeWindow}（仅作辅助线索）`)
  if (passed === 0) conflictEvidence.push('所有探索性参数组合均未识别到符合条件的高心率低步数片段')
  else if (passRatio < 0.5) conflictEvidence.push('仅少数探索性参数组合通过，阈值敏感')

  // Guard: step count > 7000 or single HR spike NEVER counts alone as strength candidate!
  let classification = '无法判断'
  if (passRatio >= 0.5) classification = '有较充分依据的力量训练候选'
  else if (passRatio >= 0.15) classification = '弱证据候选'
  else if (hasCardio) classification = '已确认纯有氧'
  else if (walkWorkouts.length > 0 && passRatio === 0) classification = '已确认普通步行'

  return {
    ...base,
    classification,
    actualStrengthTraining: false,
    actualCardioTraining: hasCardio,
    candidateStrengthTraining: passRatio >= 0.15,
    supportEvidence,
    conflictEvidence,
    combosPassed: passed,
    combosTotal: combos.length,
    parameterPassRatio: passRatio,
    passRatioLabel: '探索性参数组合通过比例（非真实训练概率）',
  }
}

/** End-to-end daily historical estimation uniting Easy Pro logs, sessions, healthStore, confirmations, and phases. */
export function buildHistoricalDaySummaries({
  sets = [],
  sports = [],
  healthRecords = [],
  dayConfirmations = [],
  trainingPhases = [],
  profileId,
  today = '',
  sessionOverrides = null,
  grid = DEFAULT_EXPLORATORY_GRID,
}) {
  const mySets = (sets || []).filter(s => s?.profileId === profileId && s.day && (!today || s.day <= today))
  const myHealth = (healthRecords || []).filter(r => r?.profileId === profileId && r.day && (!today || r.day <= today))
  const mySports = (sports || []).filter(s => s?.profileId === profileId && s.day && (!today || s.day <= today))
  const confMap = Object.fromEntries((dayConfirmations || []).filter(c => c?.profileId === profileId).map(c => [c.day, c]))

  const sessions = groupTrainingSessions(mySets, { profileId, sessionOverrides })
  const daySet = new Set([
    ...mySets.map(s => s.day),
    ...myHealth.map(r => r.day),
    ...mySports.map(s => s.day),
    ...Object.keys(confMap),
  ])

  // Index once rather than rescanning a high-volume archive for every day.
  const bucket=(index,day,row)=>{
    let rows=index.get(day)
    if(!rows)index.set(day,rows=[])
    rows.push(row)
  }
  const healthByDay=new Map(), sportsByDay=new Map(), sessionsByDay=new Map()
  for(const row of myHealth)bucket(healthByDay,row.day,row)
  for(const row of mySports)bucket(sportsByDay,row.day,row)
  for(const session of sessions)for(const day of new Set(session.days))bucket(sessionsByDay,day,session)
  const summaries = []
  for (const day of [...daySet].sort()) {
    const daySessions = sessionsByDay.get(day)||[]
    const dayHealth = healthByDay.get(day)||[]
    const rhrAgg = aggregateDayRecords('resting_heart_rate', dayHealth)
    const stepsAgg = aggregateDayRecords('steps', dayHealth)
    const hrSamples = dayHealth
      .filter(r => r.kind === 'heart_rate' && r.startTime && Number.isFinite(r.normalizedValue))
      .map(r => ({ ms: Date.parse(r.startTime), bpm: r.normalizedValue }))
    const stepSamples = dayHealth
      .filter(r => r.kind === 'steps' && r.granularity !== 'daily_summary' && r.startTime && Number.isFinite(r.normalizedValue))
      .map(r => ({ ms: Date.parse(r.startTime), steps: r.normalizedValue }))
    const workouts = [
      ...dayHealth.filter(r => r.kind === 'workout').map(r => ({
        metricType: r.metricType,
        startMs: r.startTime ? Date.parse(r.startTime) : null,
        endMs: r.endTime ? Date.parse(r.endTime) : null,
      })),
      ...(sportsByDay.get(day)||[]).map(s => ({ metricType: s.sportName || 'cardio', startMs: null, endMs: null })),
    ]

    summaries.push(estimateHistoricalTrainingDay({
      day,
      hasStrengthLogs: daySessions.length > 0,
      sessionCount: daySessions.length,
      workouts,
      totalSteps: stepsAgg?.value ?? null,
      restingHeartRate: rhrAgg?.value ?? null,
      heartRateSamples: hrSamples,
      stepSamples,
      manualConfirmation: confMap[day] || null,
    }, { grid, trainingPhases }))
  }

  const count = fn => summaries.filter(fn).length
  return {
    algorithmVersion: ESTIMATOR_VERSION,
    days: summaries,
    totals: {
      totalObservedDays: summaries.length,
      recordedStrengthDays: count(d => d.actualStrengthTraining && !d.manualConfirmation),
      manualConfirmedStrengthDays: count(d => d.actualStrengthTraining && Boolean(d.manualConfirmation)),
      strengthAndCardioDays: count(d => d.classification === '已确认力量加有氧'),
      cardioOnlyDays: count(d => d.classification === '已确认纯有氧'),
      walkingDays: count(d => d.classification === '已确认普通步行'),
      restDays: count(d => d.classification === '已确认休息'),
      strongCandidateDays: count(d => d.classification === '有较充分依据的力量训练候选'),
      weakCandidateDays: count(d => d.classification === '弱证据候选'),
      insufficientDays: count(d => d.classification === '数据不足'),
      unknownDays: count(d => d.classification === '无法判断'),
      totalSessions: sessions.length,
      rangeEstimate: {
        strictMinDays: count(d => d.actualStrengthTraining),
        withStrongCandidates: count(d => d.actualStrengthTraining || d.classification === '有较充分依据的力量训练候选'),
        withAllCandidates: count(d => d.actualStrengthTraining || d.candidateStrengthTraining),
      },
    },
  }
}

/** Backtest estimator strictly against ground-truth confirmed training/rest days (never self-validates). */
export function backtestEstimator(estimates, groundTruthMap, { splitDay = '' } = {}) {
  const compute = (subset) => {
    let tp = 0, fp = 0, tn = 0, fn = 0, unknown = 0
    for (const est of subset) {
      const truth = groundTruthMap?.[est.day]
      if (truth !== 'training' && truth !== 'rest') continue
      if (est.classification === '数据不足' || est.classification === '无法判断') { unknown += 1; continue }
      const predPos = est.classification === '有较充分依据的力量训练候选' || est.classification === '已确认力量训练' || est.classification === '已确认力量加有氧'
      if (truth === 'training' && predPos) tp += 1
      else if (truth === 'training' && !predPos) fn += 1
      else if (truth === 'rest' && predPos) fp += 1
      else if (truth === 'rest' && !predPos) tn += 1
    }
    const decided = tp + fp + tn + fn
    const total = decided + unknown
    const r3 = v => v === null ? null : Math.round(v * 1000) / 1000
    const precision = tp + fp > 0 ? r3(tp / (tp + fp)) : null
    const recall = tp + fn > 0 ? r3(tp / (tp + fn)) : null
    const f1 = (precision !== null && recall !== null && precision + recall > 0) ? r3((2 * precision * recall) / (precision + recall)) : null
    const specificity = tn + fp > 0 ? r3(tn / (tn + fp)) : null
    return {
      totalLabeled: total,
      decided,
      unknown,
      coverage: total > 0 ? r3(decided / total) : null,
      unknownRatio: total > 0 ? r3(unknown / total) : null,
      tp, fp, tn, fn,
      precision, recall, f1, specificity,
      insufficientSample: total < 14,
    }
  }

  const all = compute(estimates || [])
  const timeSplit = splitDay ? {
    splitDay,
    trainPeriod: compute((estimates || []).filter(e => e.day < splitDay)),
    holdoutPeriod: compute((estimates || []).filter(e => e.day >= splitDay)),
  } : null

  return {
    algorithmVersion: ESTIMATOR_VERSION,
    ...all,
    timeSplit,
    note: all.insufficientSample
      ? '已标注训练/休息样本少于 14 天，回测指标仅供参考；敏感性通过比例非真实概率。'
      : '使用独立确认标签评估；建议结合时间分离 holdoutPeriod 判断泛化能力。',
  }
}

/** Negative control: shift sample timestamps by +6 hours and verify false-positive rate does not stay artificially high. */
export function runNegativeControlShift(dayInput, shiftHours = 6) {
  const shiftMs = shiftHours * 3600000
  const shifted = {
    ...dayInput,
    hasStrengthLogs: false,
    manualConfirmation: null,
    heartRateSamples: (dayInput.heartRateSamples || []).map(s => ({ ...s, ms: s.ms + shiftMs })),
    workouts: (dayInput.workouts || []).map(w => ({ ...w, startMs: w.startMs ? w.startMs + shiftMs : null, endMs: w.endMs ? w.endMs + shiftMs : null })),
  }
  return estimateHistoricalTrainingDay(shifted)
}
