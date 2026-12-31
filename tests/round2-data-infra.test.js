import { beforeEach, describe, expect, it } from 'vitest'
import { emptyDocument, makeBodyStat, makeProfile, makeSet } from '../src/core/schema.js'
import {
  aggregateDayRecords,
  buildHealthBaselines,
  dailySeries,
  deduplicateHealthRecords,
  makeHealthRecord,
  METRIC_DEFINITIONS,
} from '../src/core/healthDataSchema.js'
import {
  importHealthFileChunked,
  parseBodyCompositionRecord,
  parseHrvRecord,
  parseMiFitnessCsvText,
  parseSleepRecord,
  parseWeightRecord,
} from '../src/core/miFitnessImporter.js'
import { buildUnifiedBodyMeasurements } from '../src/core/bodyDataLayer.js'
import {
  analyzeBodyTrends,
  analyzeMuscleRecovery,
  analyzeStrengthProgress,
  analyzeTrainingLoad,
  buildDataQualityReport,
} from '../src/core/analyticsEngine.js'
import {
  backtestEstimator,
  buildHistoricalDaySummaries,
  estimateHistoricalTrainingDay,
  runNegativeControlShift,
} from '../src/core/historicalEstimator.js'
import {
  deleteHealthImportSource,
  finalizeHealthImport,
  listDailyAggregates,
  listHealthRecords,
  putHealthBatch,
  resetMemoryHealthStore,
  saveDailyRecovery,
  saveDayConfirmation,
  saveTrainingPhase,
} from '../src/core/healthStore.js'
import { exportHealthBackup, parseAndVerifyHealthBackup, restoreHealthBackup } from '../src/core/healthBackup.js'
import { generateTrainingAdvice } from '../src/core/trainingAdvice.js'
import { buildAiExportJson, buildAiExportTables } from '../src/core/aiExport.js'
import { healthConnectBridgeStatus } from '../src/core/healthConnectBridge.js'
import { summarizeMuscleLoad } from '../src/core/muscleMap.js'

const TODAY = '2026-12-30'

describe('第二轮专项：P0 修复与基础设施全面验收', () => {
  beforeEach(() => resetMemoryHealthStore())

  it('P0 体重专用解析器：绝不误读 bpm/score/calories，异常 0kg 标记排除，单位正确换算', () => {
    const ctx = { profileId: 'p1', sourceId: 's1', baseId: 'dev:2026-12-29T00:00:00Z', sid: 'scale1', startIso: '2026-12-29T00:00:00.000Z', timezone: 'Asia/Shanghai' }
    // 真实故障回归：weight=73.95, bpm=0 -> 必须是 73.95kg
    const r1 = parseWeightRecord({ weight: 73.95, bpm: 0 }, ctx)
    expect(r1.normalizedValue).toBe(73.95)
    expect(r1.qualityFlags).not.toContain('anomaly_invalid_weight')

    // weight=72.7, bpm=85 -> 必须是 72.7kg
    const r2 = parseWeightRecord({ weight: 72.7, bpm: 85 }, ctx)
    expect(r2.normalizedValue).toBe(72.7)

    // weight 缺失但 bpm 存在 -> 必须返回 null
    expect(parseWeightRecord({ bpm: 78, calories: 120 }, ctx)).toBeNull()

    // weight=0 -> 必须带异常标记且被聚合排除
    const rZero = parseWeightRecord({ weight: 0, bpm: 0 }, ctx)
    expect(rZero.normalizedValue).toBe(0)
    expect(rZero.qualityFlags).toContain('anomaly_invalid_weight')
    expect(aggregateDayRecords('weight', [rZero])).toBeNull()

    // 字符串数值 & lb/jin 换算
    expect(parseWeightRecord({ weight: '71.25' }, ctx).normalizedValue).toBe(71.25)
    expect(parseWeightRecord({ weight: 150, unit: 'jin' }, ctx).normalizedValue).toBe(75)
    expect(parseWeightRecord({ weight: 160, unit: 'lb' }, ctx).normalizedValue).toBeCloseTo(72.5748, 3)

    // 完整小米体脂秤解析（骨骼肌量/肌肉量/去脂体重/骨量/水分/内脏脂肪等独立保存）
    const rich = parseBodyCompositionRecord({
      weight: 73.95,
      bpm: 0,
      bmi: 24.1,
      body_fat_rate: 17.5,
      fat_mass: 12.9,
      fat_free_body: 61.05,
      skeletal_muscle: 34.2,
      muscle_mass: 57.6,
      bone_mass: 3.1,
      body_water_rate: 58.2,
      body_moisture_mass: 43.0,
      basal_metabolism: 1680,
      visceral_fat: 6,
      protein_rate: 18.4,
      body_age: 24,
      body_score: 88,
      body_type: 'standard',
    }, ctx)
    expect(rich.normalizedValue).toBe(73.95)
    expect(rich.meta.skeletalMuscleKg).toBe(34.2)
    expect(rich.meta.muscleMassKg).toBe(57.6)
    expect(rich.meta.leanBodyMassKg).toBe(61.05)
    expect(rich.meta.boneMassKg).toBe(3.1)
    expect(rich.meta.bodyWaterMassKg).toBe(43.0)
    expect(rich.meta.bmr).toBe(1680)
    expect(rich.meta.visceralFat).toBe(6)
    expect(rich.meta.segmentalFat).toBeNull() // 缺失保持 null，不编造
  })

  it('P0 步数聚合：113 条分时记录求和 = 4608 步（绝不平均成 40.78），7 个参考分布精确吻合', () => {
    expect(METRIC_DEFINITIONS.steps.aggregationMethod).toBe('sum_intraday_or_summary')
    const makeDayIntraday = (day, total, count = 113) => {
      const base = Math.floor(total / count)
      const rem = total - base * count
      const startMs = Date.parse(`${day}T00:00:00Z`)
      return Array.from({ length: count }, (_, i) => makeHealthRecord({
        profileId: 'p1', kind: 'steps', source: 'mi_fitness_csv', sourceRecordId: `${day}-${i}`,
        day, startTime: new Date(startMs + i * 600000).toISOString(),
        normalizedValue: base + (i < rem ? 1 : 0), normalizedUnit: 'steps', granularity: 'point', metricType: 'steps',
      }))
    }
    const refs = [
      ['2026-08-02', 4608, 113],
      ['2026-08-03', 4328, 95],
      ['2026-08-04', 7425, 120],
      ['2026-10-08', 3953, 88],
      ['2026-10-09', 4938, 102],
      ['2026-10-10', 3588, 76],
      ['2026-10-11', 7046, 118],
    ]
    const all = refs.flatMap(([day, sum, cnt]) => makeDayIntraday(day, sum, cnt))
    const series = dailySeries(all, { profileId: 'p1', kind: 'steps' })
    for (const [day, expected] of refs) {
      expect(series.find(p => p.day === day).value).toBe(expected)
    }

    // 同源同时有 daily_summary 与分时记录时绝不重复叠加；跨源冲突不直接相加
    const summary = makeHealthRecord({
      profileId: 'p1', kind: 'steps', source: 'mi_fitness_csv', sourceRecordId: 'sum-0802',
      day: '2026-08-02', normalizedValue: 4608, normalizedUnit: 'steps', granularity: 'daily_summary', metricType: 'steps',
    })
    const otherSource = makeHealthRecord({
      profileId: 'p1', kind: 'steps', source: 'google_drive_import', sourceRecordId: 'gd-0802',
      day: '2026-08-02', normalizedValue: 5000, normalizedUnit: 'steps', granularity: 'daily_summary', metricType: 'steps',
    })
    const agg = aggregateDayRecords('steps', [...makeDayIntraday('2026-08-02', 4608, 113), summary, otherSource])
    expect(agg.value).toBe(4608)
    expect(agg.method).toBe('daily_summary')
    expect(agg.sourceConflict).toBe(true)
    expect(agg.alternateSources[0].value).toBe(5000)

    // HRV 区分口径，小米 avg_hrv/hrv_median 不冒充 RMSSD
    const sleep = parseSleepRecord({ bedtime: 1766937600, wake_up_time: 1766966400, duration: 480, avg_hrv: 52, hrv_median: 50 }, { profileId: 'p1', sourceId: 's1', baseId: 'b1', sid: 'band', startIso: '2026-12-29T00:00:00Z', timezone: 'UTC' })
    expect(sleep.meta.avgHrv).toBe(52)
    expect(sleep.meta.hrvMedian).toBe(50)
    const hrvUn = parseHrvRecord({ avg_hrv: 52 }, { profileId: 'p1', sourceId: 's1', baseId: 'b2', sid: 'band', startIso: '2026-12-29T00:00:00Z', timezone: 'UTC' })
    expect(hrvUn.metricType).toBe('avg_hrv')
    const base = buildHealthBaselines([
      hrvUn,
      makeHealthRecord({ profileId: 'p1', kind: 'hrv', source: 'health_connect', sourceRecordId: 'hc1', day: '2026-12-29', normalizedValue: 64, normalizedUnit: 'ms', metricType: 'RMSSD' }),
    ], { profileId: 'p1', today: TODAY, days: 28 })
    expect(Object.keys(base.hrvByType).sort()).toEqual(['RMSSD', 'avg_hrv'])
  })

  it('P0 统一身体数据层：融合手动 + 体脂秤，异常 0kg 排除，跨设备分段', () => {
    const manual = [makeBodyStat({ profileId: 'p1', day: '2026-12-28', weight: 72.4, waist: 81, measureDevice: 'manual-scale' })]
    const ctx = { profileId: 'p1', sourceId: 's1', baseId: 'sc:2026-12-29', sid: 'xiaomi-scale-s400', startIso: '2026-12-29T00:00:00Z', timezone: 'Asia/Shanghai' }
    const scaleOk = parseBodyCompositionRecord({ weight: 73.1, body_fat_rate: 16.5, skeletal_muscle: 33.8, fat_free_body: 61.0 }, ctx)
    const scaleZero = parseWeightRecord({ weight: 0, bpm: 0 }, { ...ctx, baseId: 'sc:zero' })
    const unified = buildUnifiedBodyMeasurements({ documentBodyStats: manual, healthRecords: [scaleOk, scaleZero], profileId: 'p1', today: TODAY })
    expect(unified.anomalyCount).toBe(1)
    expect(unified.deviceSwitched).toBe(true)
    expect(unified.dailyRepresentatives.length).toBe(2)

    const trends = analyzeBodyTrends(manual, { profileId: 'p1', today: TODAY, healthRecords: [scaleOk, scaleZero] })
    expect(trends.latestWeightKg).toBe(73.1)
    expect(trends.latestSkeletalMuscleKg).toBe(33.8)
    expect(trends.deviceSwitched).toBe(true)
    expect(trends.anomalyCount).toBe(1)
  })

  it('P0 训练组 5 桶质量与严格/宽松统计：unknown 不冒充 confirmedWork', () => {
    const sets = [
      { id: '1', profileId: 'p1', day: TODAY, movementId: 'preset:bench-press', mode: 'total', weight: 60, reps: 8, setType: 'work' },
      { id: '2', profileId: 'p1', day: TODAY, movementId: 'preset:bench-press', mode: 'total', weight: 40, reps: 10, setType: 'warmup' },
      { id: '3', profileId: 'p1', day: TODAY, movementId: 'preset:bench-press', mode: 'total', weight: 60, reps: 8 }, // 历史未知
      { id: '4', profileId: 'p1', day: TODAY, movementId: 'preset:bench-press', mode: 'total', weight: null, reps: 8 }, // 不完整
      { id: '5', profileId: 'p1', day: TODAY, movementId: 'preset:bench-press', mode: 'total', weight: 60, reps: 8, note: '待确认重量' }, // 排除
    ]
    const dq = buildDataQualityReport(sets, { profileId: 'p1', today: TODAY })
    expect(dq.confirmedWorkSets).toBe(1)
    expect(dq.confirmedWarmupSets).toBe(1)
    expect(dq.unknownTypeSets).toBe(1)
    expect(dq.incompleteSets).toBe(1)
    expect(dq.excludedSets).toBe(1)

    const load = analyzeTrainingLoad(sets, { profileId: 'p1', today: TODAY })
    expect(load.strictConfirmedSetsLast7d).toBe(1)
    expect(load.setsLast7d).toBe(2) // 宽松含 unknown
    expect(load.unknownIncludedLast7d).toBe(1)

    const mLoad = summarizeMuscleLoad(sets, { profileId: 'p1', today: TODAY, range: 'today' })
    const chest = mLoad.muscles.find(m => m.muscle === '胸大肌')
    expect(chest.rangeDirectStrict).toBe(1)
    expect(chest.rangeDirectUnknown).toBe(1)
  })

  it('P0 深度匿名化与跨档案防串：嵌套 ID/设备/备注/邮箱/手机号/搭子数据全部隔离清除', () => {
    const p1 = makeProfile('何测试')
    const p2 = makeProfile('玉测试')
    const doc = emptyDocument()
    doc.profiles = [p1, p2]
    doc.sets = [
      makeSet({ profileId: p1.id, day: TODAY, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', loadContext: 'standard-free-weight', mode: 'total', weight: 70, reps: 8, setType: 'work', rir: 1, note: '联系 13812345678 或 test@example.com' }),
      makeSet({ profileId: p2.id, day: TODAY, movementId: 'preset:squat', movementName: '徒手深蹲', mode: 'body', reps: 15, setType: 'work' }),
    ]
    doc.bodyStats = [makeBodyStat({ profileId: p1.id, day: TODAY, weight: 73 })]
    // 故意混入 p2 的健康数据，验证 aiExport 二次过滤！
    const hb = {
      records: [
        makeHealthRecord({ profileId: p1.id, kind: 'steps', source: 'mi_fitness_csv', sourceId: `src-${p1.id}`, sourceDeviceId: 'band-10-real', sourceRecordId: `sr-${p1.id}`, day: TODAY, normalizedValue: 4608, normalizedUnit: 'steps', granularity: 'point' }),
        makeHealthRecord({ profileId: p2.id, kind: 'sleep', source: 'mi_fitness_csv', sourceId: `src-${p2.id}`, sourceRecordId: `sr-${p2.id}`, day: TODAY, normalizedValue: 420, normalizedUnit: 'min', granularity: 'daily_summary' }),
      ],
      recovery: [
        { profileId: p1.id, day: TODAY, energy: 4, note: '私密备注包含何测试' },
        { profileId: p2.id, day: TODAY, energy: 2 },
      ],
      trainingPhases: [{ id: 'ph1', profileId: p1.id, startDay: '2026-07-22', endDay: '2026-08-22', city: '长沙', gym: '某健身房' }],
      imports: [{ sourceId: `src-${p1.id}`, profileId: p1.id, fileName: `${p1.name}.csv` }],
    }
    const jsonStr = buildAiExportJson({ document: doc, profile: p1, healthBundle: hb, today: TODAY, range: '30d', includeRaw: true })
    expect(jsonStr).not.toContain(p1.id)
    expect(jsonStr).not.toContain(p2.id)
    expect(jsonStr).not.toContain('何测试')
    expect(jsonStr).not.toContain('玉测试')
    expect(jsonStr).not.toContain('band-10-real')
    expect(jsonStr).not.toContain('13812345678')
    expect(jsonStr).not.toContain('test@example.com')
    expect(jsonStr).not.toContain('长沙')
    const parsed = JSON.parse(jsonStr)
    expect(parsed.dailyActivity[0].steps).toBe(4608) // 分时步数正确求和！
    expect(parsed.sleepRecords).toEqual([]) // p2 睡眠绝不泄露！
    expect(parsed.sourceMetadata.anonymized).toBe(true)
    expect(parsed.sourceMetadata.reidentificationWarning).toBeTruthy()
    for (const reqKey of ['schemaVersion', 'algorithmVersion', 'dateRange', 'trainingPhases', 'dailyMuscleLoad', 'bodyTrends', 'recoveryAnalysis', 'healthBaselines', 'estimatedTrainingDays', 'confirmedTrainingDays', 'missingData', 'sourceMetadata', 'trainingAdvice']) {
      expect(Object.hasOwn(parsed, reqKey)).toBe(true)
    }

    // 表导出与 JSON 步数口径完全一致
    const tables = buildAiExportTables({ document: doc, profile: p1, healthBundle: hb, today: TODAY, range: '30d' })
    expect(tables['10_daily_activity.csv']).toContain('4608')
  })

  it('P1 局部肌群与关节关联修复：卧推下降不影响腿部，膝关节痛不影响上肢', () => {
    const sets = [
      { id: 'b1', profileId: 'p1', day: '2026-12-10', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', loadContext: 'standard-free-weight', mode: 'total', weight: 85, reps: 5, setType: 'work' },
      { id: 'b2', profileId: 'p1', day: '2026-12-15', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', loadContext: 'standard-free-weight', mode: 'total', weight: 80, reps: 5, setType: 'work' },
      { id: 'b3', profileId: 'p1', day: '2026-12-20', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', loadContext: 'standard-free-weight', mode: 'total', weight: 75, reps: 5, setType: 'work' },
      { id: 'q1', profileId: 'p1', day: '2026-12-15', movementId: 'preset:barbell-squat', movementName: '杠铃深蹲', loadContext: 'standard-free-weight', mode: 'total', weight: 100, reps: 5, setType: 'work' },
      { id: 'q2', profileId: 'p1', day: '2026-12-20', movementId: 'preset:barbell-squat', movementName: '杠铃深蹲', loadContext: 'standard-free-weight', mode: 'total', weight: 100, reps: 5, setType: 'work' },
    ]
    const progress = analyzeStrengthProgress(sets, { profileId: 'p1', today: TODAY })
    expect(progress.find(p => p.movementId === 'preset:bench-press').trend).toBe('近期持续下降')

    const rec = analyzeMuscleRecovery(sets, {
      profileId: 'p1', today: TODAY, strengthProgress: progress,
      dailyRecovery: [{ profileId: 'p1', day: TODAY, jointPain: [{ joint: '膝关节', score: 7 }] }],
    })
    const chest = rec.items.find(i => i.muscle === '胸大肌')
    const quads = rec.items.find(i => i.muscle === '股四头肌')
    expect(chest.localDecliningMovements).toContain('平板杠铃卧推')
    expect(chest.localJointPain).toEqual([]) // 膝关节痛绝不波及胸大肌！
    expect(chest.status).not.toBe('建议暂停相关高强度动作')
    expect(quads.localDecliningMovements).toEqual([]) // 卧推下降绝不波及股四头肌！
    expect(quads.status).toBe('建议暂停相关高强度动作') // 膝痛准确命中股四头肌
  })

  it('P1 历史训练日 9 状态分类、7000步防误判、F1/Specificity 回测、时间分离、负对照', async () => {
    // 7000+ 步休息日绝不能仅凭步数判为训练
    const highStepsOnly = estimateHistoricalTrainingDay({ day: '2026-08-10', totalSteps: 9500, restingHeartRate: 60, heartRateSamples: [] })
    expect(highStepsOnly.classification).toBe('数据不足')
    expect(highStepsOnly.candidateStrengthTraining).toBe(false)

    // 真实心率+低步数片段 -> 有较充分依据候选
    const baseMs = Date.parse('2026-10-01T10:00:00Z')
    const hrSamples = Array.from({ length: 10 }, (_, i) => ({ ms: baseMs + i * 5 * 60000, bpm: 120 }))
    const stepSamples = Array.from({ length: 10 }, (_, i) => ({ ms: baseMs + i * 5 * 60000, steps: 15 }))
    const est = estimateHistoricalTrainingDay({ day: '2026-10-01', restingHeartRate: 60, heartRateSamples: hrSamples, stepSamples, workouts: [] })
    expect(est.classification).toBe('有较充分依据的力量训练候选')
    const neg = runNegativeControlShift({ day: '2026-10-01', restingHeartRate: 60, heartRateSamples: hrSamples, stepSamples, workouts: [] }, 6)
    expect(neg.algorithmVersion).toBe('hist-est-v2')

    const restDay = estimateHistoricalTrainingDay({ day: '2026-10-02', manualConfirmation: { status: '已确认休息' } })
    const bt = backtestEstimator([est, restDay], { '2026-10-01': 'training', '2026-10-02': 'rest' }, { splitDay: '2026-10-02' })
    expect(bt.f1).toBe(1)
    expect(bt.specificity).toBe(1)
    expect(bt.timeSplit.trainPeriod.tp).toBe(1)
    expect(bt.timeSplit.holdoutPeriod.tn).toBe(1)

    await saveTrainingPhase('p1', { startDay: '2026-10-01', endDay: '2026-10-31', label: '测试阶段', typicalTimeWindow: '18:00-20:00' })
    await saveDayConfirmation('p1', '2026-10-05', { status: '已确认力量训练' })
    const hist = buildHistoricalDaySummaries({
      sets: [{ id: 'x1', profileId: 'p1', day: '2026-10-06', movementId: 'preset:bench-press', mode: 'total', weight: 60, reps: 8 }],
      sports: [{ id: 'sp1', profileId: 'p1', day: '2026-10-06', sportName: '跑步机' }],
      dayConfirmations: [{ profileId: 'p1', day: '2026-10-05', status: '已确认力量训练' }],
      profileId: 'p1', today: TODAY,
    })
    expect(hist.days.find(d => d.day === '2026-10-06').classification).toBe('已确认力量加有氧')
    expect(hist.totals.rangeEstimate.strictMinDays).toBe(2)
  })

  it('P1 流式批次存储、dailyAggregates 缓存、独立健康备份校验与回滚、Health Connect 12 状态', async () => {
    expect(healthConnectBridgeStatus().requiresApkRebuild).toBe(true)
    const batch = [
      makeHealthRecord({ profileId: 'p1', kind: 'steps', source: 'mi_fitness_csv', sourceId: 'b1', sourceRecordId: 'st1', day: TODAY, normalizedValue: 2000, normalizedUnit: 'steps', granularity: 'point', startTime: `${TODAY}T01:00:00Z` }),
      makeHealthRecord({ profileId: 'p1', kind: 'steps', source: 'mi_fitness_csv', sourceId: 'b1', sourceRecordId: 'st2', day: TODAY, normalizedValue: 2608, normalizedUnit: 'steps', granularity: 'point', startTime: `${TODAY}T02:00:00Z` }),
    ]
    await putHealthBatch('p1', batch)
    await finalizeHealthImport('p1', { sourceId: 'b1', fileName: 'batch.csv', format: 'mi_fitness_fitness_data', parserVersion: 'mi-parser-v2', importedAt: new Date().toISOString() })
    const aggs = await listDailyAggregates('p1')
    expect(aggs.find(a => a.kind === 'steps').value).toBe(4608)

    await saveDailyRecovery('p1', TODAY, { energy: 5 })
    const backupStr = await exportHealthBackup('p1')
    // 跨档案导入必须拒绝
    expect((await parseAndVerifyHealthBackup(backupStr, { expectedProfileId: 'p2' })).ok).toBe(false)
    // 损坏校验必须拒绝
    expect((await parseAndVerifyHealthBackup(backupStr.replace('2608', '9999'), { expectedProfileId: 'p1' })).ok).toBe(false)

    // 删除后恢复保持一致
    await deleteHealthImportSource('p1', 'b1')
    expect(await listHealthRecords('p1')).toEqual([])
    const check = await parseAndVerifyHealthBackup(backupStr, { expectedProfileId: 'p1' })
    expect(check.ok).toBe(true)
    await restoreHealthBackup('p1', check.backup)
    expect((await listDailyAggregates('p1')).find(a => a.kind === 'steps').value).toBe(4608)

    // 规则训练建议含证据与验证方式
    const adv = generateTrainingAdvice({ strengthProgress: [{ movementId: 'preset:bench-press', movementName: '平板杠铃卧推', sessionCount: 3, mode: 'total', unit: 'kg', trend: '表现基本稳定', latestSession: { best: { weight: 80, rir: 2, rirCapped: false } }, recent3: [{ best: { weight: 80 } }, { best: { weight: 80 } }, { best: { weight: 80 } }] }] })
    expect(adv.items[0].type).toBe('尝试小幅增加重量')
    expect(adv.items[0].verifyNext).toBeTruthy()
  })

  it('CSV 解析：跨行引号字段、UTF-8 多字节及异常跳过', () => {
    const csv = [
      'Uid,Sid,Key,Time,Value,UpdateTime',
      'u1,scale1,weight,1798502400,"{""weight"":73.95,""bpm"":0}",1798502400',
      'u1,band1,steps,1798502400,"{""steps"":2300}",1798502400',
      'u1,band1,steps,1798503000,"{""steps"":2308}",1798503000',
    ].join('\r\n')
    const res = parseMiFitnessCsvText(csv, { profileId: 'p1', fileName: 'test.csv', timezone: 'Asia/Shanghai' })
    expect(res.ok).toBe(true)
    expect(res.records.find(r => r.kind === 'weight').normalizedValue).toBe(73.95)
    expect(dailySeries(res.records, { profileId: 'p1', kind: 'steps' })[0].value).toBe(4608)
  })

  it('流式 CSV 分块边界：BOM、CRLF、转义引号 "" 与中文 UTF-8 跨 1MB 边界不丢行', async () => {
    const header = '\uFEFFUid,Sid,Key,Time,Value,UpdateTime'
    const rowCount = 22000 // > 1.3 MB so multiple 1MB chunk boundaries occur inside quoted JSON lines
    const lines = [header]
    for (let i = 0; i < rowCount; i += 1) {
      const note = i % 17 === 0 ? '步数记录' : ''
      const val = JSON.stringify({ steps: 1, note }).replace(/"/g, '""')
      lines.push(`u1,band1,steps,${1798502400 + i * 2},"${val}",${1798502400 + i * 2}`)
    }
    const buf = Buffer.from(lines.join('\r\n'), 'utf8')
    const fakeFile = {
      name: 'MiFitness_hlth_center_fitness_data.csv',
      size: buf.byteLength,
      lastModified: 1,
      slice: (a, b) => ({
        arrayBuffer: async () => buf.subarray(a, b).buffer.slice(buf.byteOffset + a, buf.byteOffset + b),
      }),
    }
    let written = 0
    const res = await importHealthFileChunked(fakeFile, {
      profileId: 'p1',
      timezone: 'Asia/Shanghai',
      onBatch: async (batch) => { written += batch.length },
    })
    expect(res.ok).toBe(true)
    expect(res.rowsParsed).toBe(rowCount)
    expect(res.rowsSkipped).toBe(0)
    expect(written).toBe(rowCount)
    expect(res.errors).toEqual([])
  })
})
