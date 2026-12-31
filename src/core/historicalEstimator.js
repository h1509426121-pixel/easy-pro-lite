// Strictly isolated historical training-day candidate estimator.
// NEVER writes into formal training sets, NEVER fabricates weights/reps/movements,
// and contains zero hardcoded personal names, cities, or private timelines.
// Exploratory grid defaults serve strictly as a starting baseline and report
// parameter pass ratio (NOT true training probability) plus real backtest metrics.

export const ESTIMATOR_VERSION = 'hist-est-v1'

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

function evaluateComboForDay(dayInput, combo, grid) {
  const hrSamples = (dayInput.heartRateSamples || []).filter(s => Number.isFinite(s.ms) && Number.isFinite(s.bpm)).sort((a, b) => a.ms - b.ms)
  const stepSamples = (dayInput.stepSamples || []).filter(s => Number.isFinite(s.ms) && Number.isFinite(s.steps))
  const rhr = Number.isFinite(dayInput.restingHeartRate) ? dayInput.restingHeartRate : null
  if (rhr === null || hrSamples.length < 6) return { matched: false, reason: 'insufficient_data' }

  const cardio = (dayInput.workouts || []).filter(w => w.startMs && w.endMs && w.metricType !== 'strength_training')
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

  if (!hits.length) return { matched: false, reason: 'no_hr_segments' }

  // Cluster consecutive elevated-HR low-step points separated by <= 15 minutes.
  const segments = []
  for (const pt of hits) {
    const cur = segments[segments.length - 1]
    if (!cur || pt.ms - cur.endMs > 15 * 60000) {
      segments.push({ startMs: pt.ms, endMs: pt.ms, pts: [pt] })
    } else {
      cur.endMs = pt.ms
      cur.pts.push(pt)
    }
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
  return { matched: false, reason: 'segment_rules_not_met' }
}

/**
 * Classify one day with full evidence trail and explicit sensitivity pass ratio.
 * Categories:
 *   '已确认力量训练' | '历史补录' | '有依据的训练候选' | '普通运动候选' | '明确休息' | '资料不足' | '无法判断'
 */
export function estimateHistoricalTrainingDay(dayInput, { grid = DEFAULT_EXPLORATORY_GRID } = {}) {
  const { day, confirmedTraining = false, isBackfill = false, confirmedRest = false } = dayInput
  if (confirmedTraining) {
    return { day, classification: isBackfill ? '历史补录' : '已确认力量训练', supportEvidence: ['存在真实记录或用户确认'], conflictEvidence: [], comboPassRatio: null, combosPassed: null, combosTotal: null, algorithmVersion: ESTIMATOR_VERSION }
  }
  if (confirmedRest) {
    return { day, classification: '明确休息', supportEvidence: ['用户确认当日休息'], conflictEvidence: [], comboPassRatio: null, combosPassed: null, combosTotal: null, algorithmVersion: ESTIMATOR_VERSION }
  }
  const hrCount = (dayInput.heartRateSamples || []).length
  const hasRhr = Number.isFinite(dayInput.restingHeartRate)
  if (!hasRhr || hrCount < 6) {
    const hasSport = (dayInput.workouts || []).length > 0
    return {
      day,
      classification: hasSport ? '普通运动候选' : '资料不足',
      supportEvidence: hasSport ? ['存在专项运动记录'] : [],
      conflictEvidence: ['缺少足够心率采样或静息心率基线'],
      comboPassRatio: null,
      combosPassed: null,
      combosTotal: null,
      algorithmVersion: ESTIMATOR_VERSION,
    }
  }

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
  const hasSport = (dayInput.workouts || []).length > 0
  const supportEvidence = []
  const conflictEvidence = []

  if (sampleSeg) supportEvidence.push(`存在约 ${sampleSeg.durMin} 分钟低步数心率升高片段（峰值 ${sampleSeg.peakHr} bpm，约 ${sampleSeg.segSteps} 步）`)
  if (hasSport) supportEvidence.push(`存在 ${dayInput.workouts.length} 条设备专项运动记录`)
  if (passed === 0) conflictEvidence.push('所有探索性参数组合均未识别到符合条件的高心率低步数片段')
  else if (passRatio < 0.5) conflictEvidence.push('仅部分探索性参数组合通过，结果对阈值较敏感')

  const classification = passRatio >= 0.5
    ? '有依据的训练候选'
    : hasSport
      ? '普通运动候选'
      : passRatio > 0
        ? '无法判断'
        : '无法判断'

  return {
    day,
    classification,
    supportEvidence,
    conflictEvidence,
    combosPassed: passed,
    combosTotal: combos.length,
    // Explicitly a parameter-sensitivity ratio, NOT a true training probability!
    comboPassRatio: passRatio,
    passRatioLabel: '探索性参数组合通过比例（非真实训练概率）',
    algorithmVersion: ESTIMATOR_VERSION,
  }
}

/** Backtest estimator candidates against known confirmed training/rest days. */
export function backtestEstimator(estimates, groundTruthMap) {
  let tp = 0, fp = 0, tn = 0, fn = 0
  for (const est of estimates || []) {
    const truth = groundTruthMap?.[est.day]
    if (truth !== 'training' && truth !== 'rest') continue
    const predPositive = est.classification === '有依据的训练候选'
    if (truth === 'training' && predPositive) tp += 1
    else if (truth === 'training' && !predPositive) fn += 1
    else if (truth === 'rest' && predPositive) fp += 1
    else if (truth === 'rest' && !predPositive) tn += 1
  }
  const sampleSize = tp + fp + tn + fn
  const round3 = v => v === null ? null : Math.round(v * 1000) / 1000
  return {
    algorithmVersion: ESTIMATOR_VERSION,
    sampleSize,
    insufficientSample: sampleSize < 14,
    tp, fp, tn, fn,
    recall: tp + fn > 0 ? round3(tp / (tp + fn)) : null,
    precision: tp + fp > 0 ? round3(tp / (tp + fp)) : null,
    falsePositiveRate: fp + tn > 0 ? round3(fp / (fp + tn)) : null,
    note: sampleSize < 14 ? '已标注样本少于 14 天，指标仅供参考。' : '仅反映当前参数组合在已确认样本上的回测表现。',
  }
}
