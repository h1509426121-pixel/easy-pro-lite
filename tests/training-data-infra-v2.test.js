import { describe, expect, it, beforeEach } from 'vitest'
import presetsData from '../src/data/presets.json'
import { emptyDocument, exportBackup, makeBodyStat, makeProfile, makeSet, parseBackup, patchSet, validateDocument, withSet } from '../src/core/schema.js'
import { convertWeight, normalizeRir, normalizeSetType, setMetaSuffix, SET_SCHEMA_VERSION } from '../src/core/trainingMetricsMeta.js'
import { assignSetSessionId, groupTrainingSessions, summarizeTrainingTime } from '../src/core/trainingSessionTiming.js'
import { buildLoadSnapshot, standardizeSetLoad } from '../src/core/loadStandardization.js'
import { PRESET_MUSCLE_MAP, musclesForMovement, summarizeMuscleLoad } from '../src/core/muscleMap.js'
import { analyzeBodyTrends, analyzeMuscleRecovery, analyzeStrengthProgress, analyzeTrainingLoad, buildDataQualityReport, estimate1RM, targetStrengthGap } from '../src/core/analyticsEngine.js'
import { buildHealthBaselines, deduplicateHealthRecords, makeHealthRecord } from '../src/core/healthDataSchema.js'
import { deleteHealthImportSource, listHealthRecords, putHealthRecords, resetMemoryHealthStore, saveDailyRecovery, listDailyRecovery } from '../src/core/healthStore.js'
import { detectHealthImportFormat, parseHealthJsonText, parseMiFitnessCsvText } from '../src/core/miFitnessImporter.js'
import { healthConnectBridgeStatus } from '../src/core/healthConnectBridge.js'
import { backtestEstimator, estimateHistoricalTrainingDay } from '../src/core/historicalEstimator.js'
import { buildAiAnalysisSummary, buildAiExportJson, buildAiExportTables } from '../src/core/aiExport.js'

const TODAY = '2026-12-30'

describe('训练数据基础设施 v2', () => {
  beforeEach(() => resetMemoryHealthStore())

  it('记组元数据：RIR 0/4+/空、热身/正式/未知、补录与编辑不改原时间，兼容旧备份校验', () => {
    const p = makeProfile('测试甲')
    const legacy = makeSet({ profileId: p.id, day: '2026-12-01', movementId: 'preset:bench-press', mode: 'total', weight: 60, reps: 8 })
    expect(legacy.rir).toBeUndefined()
    expect(legacy.setType).toBeUndefined()
    expect(normalizeSetType(legacy)).toBe('unknown')
    expect(normalizeRir(legacy).bucket).toBe('missing')

    const liveFail = makeSet({
      profileId: p.id, day: TODAY, movementId: 'preset:bench-press', mode: 'total', weight: 80, reps: 5,
      setType: 'work', rir: 0, performedAt: '2026-12-30T10:00:00.000Z', recordedAt: '2026-12-30T10:00:00.000Z',
      recordSource: 'live', timeAccuracy: 'estimated', timezone: 'Asia/Shanghai', weightUnit: 'kg', schemaVersion: SET_SCHEMA_VERSION,
    })
    expect(liveFail.rir).toBe(0)
    expect(liveFail.rirCapped).toBeUndefined()
    expect(setMetaSuffix(liveFail)).toBe('力竭')

    const liveReserve4 = makeSet({
      profileId: p.id, day: TODAY, movementId: 'preset:bench-press', mode: 'total', weight: 60, reps: 10,
      setType: 'warmup', rir: 4, recordSource: 'backfill', performedAt: null, timeAccuracy: 'unknown',
    })
    expect(liveReserve4.rir).toBe(4)
    expect(liveReserve4.rirCapped).toBe(true)
    expect(liveReserve4.performedAt).toBeNull()
    expect(setMetaSuffix(liveReserve4)).toBe('热身 · 余4+ · 补录')

    // 编辑历史不覆盖原始完成时间与录入时间
    let doc = emptyDocument()
    doc.profiles = [p]
    doc = withSet(doc, liveFail)
    doc = patchSet(doc, liveFail.id, { reps: 6, rir: null, rirCapped: null })
    const edited = doc.sets[0]
    expect(edited.reps).toBe(6)
    expect(edited.rir).toBeNull()
    expect(edited.performedAt).toBe('2026-12-30T10:00:00.000Z')
    expect(edited.recordedAt).toBe('2026-12-30T10:00:00.000Z')

    // 备份往返与校验保持 _schemaVersion = 1，所有新增字段原样保留
    expect(validateDocument(doc)).toBe('')
    const roundtrip = parseBackup(exportBackup(doc))
    expect(roundtrip._schemaVersion).toBe(1)
    expect(roundtrip.sets[0].performedAt).toBe('2026-12-30T10:00:00.000Z')
    expect(roundtrip.sets[0].recordSource).toBe('live')
  })

  it('时间与场次：4小时拆分同日两场、跨午夜连续、补录隔离、异常长间隔排除、双人独立', () => {
    const a = 'p-a'
    const b = 'p-b'
    const mk = (id, profileId, day, performedAt, movementId = 'preset:bench-press', extra = {}) => ({
      id, profileId, day, movementId, mode: 'total', weight: 60, reps: 8, performedAt, timeAccuracy: performedAt ? 'estimated' : 'unknown', recordSource: performedAt ? 'live' : 'backfill', ...extra,
    })
    const sets = [
      // 早场
      mk('1', a, '2026-12-28', '2026-12-28T01:00:00.000Z'),
      mk('2', a, '2026-12-28', '2026-12-28T01:03:00.000Z'),
      mk('3', a, '2026-12-28', '2026-12-28T01:35:00.000Z', 'preset:lat-pulldown'), // 32 min 异常长间隔
      // 晚场（>4h 之后）
      mk('4', a, '2026-12-28', '2026-12-28T10:00:00.000Z'),
      mk('5', a, '2026-12-28', '2026-12-28T10:02:00.000Z'),
      // 跨午夜（间隔 20 分钟）
      mk('6', a, '2026-12-29', '2026-12-29T15:50:00.000Z'),
      mk('7', a, '2026-12-30', '2026-12-29T16:10:00.000Z'),
      // 历史补录无时间
      mk('8', a, '2026-12-20', null),
      // 搭子独立场次
      mk('9', b, '2026-12-28', '2026-12-28T01:01:00.000Z'),
    ]

    const sessA = groupTrainingSessions(sets, { profileId: a })
    expect(sessA.length).toBe(4) // 早场、晚场、跨午夜场、无时间补录场
    const morning = sessA.find(s => s.setIds.includes('1'))
    expect(morning.excludedIntervalCount).toBe(1) // 32 min 异常保留原值但从均值排除
    expect(morning.avgIntervalSec).toBe(180)
    const cross = sessA.find(s => s.setIds.includes('6'))
    expect(cross.isCrossMidnight).toBe(true)
    expect(cross.days).toEqual(['2026-12-29', '2026-12-30'])
    const backfill = sessA.find(s => s.setIds.includes('8'))
    expect(backfill.timeQuality).toBe('unknown')
    expect(backfill.spanMinutes).toBeNull()

    // 手动修正场次归属
    const overridden = groupTrainingSessions(sets, { profileId: a, sessionOverrides: { '8': 'manual:fix-1' } })
    expect(overridden.some(s => s.sessionId === 'manual:fix-1' && s.manualOverride)).toBe(true)

    // 搭子不串场次
    const sessB = groupTrainingSessions(sets, { profileId: b })
    expect(sessB.length).toBe(1)
    expect(sessB[0].setIds).toEqual(['9'])

    // 新组自动沿用4h内 sessionId
    expect(assignSetSessionId(sets, { profileId: a, day: '2026-12-30', performedAt: '2026-12-29T16:25:00.000Z' })).toBeTruthy()
    const timeSum = summarizeTrainingTime(sessA, { today: '2026-12-30' })
    expect(timeSum.spanDisclosure).toContain('不等同于精确运动时长')
  })

  it('重量标准化与单位换算：杠铃确认/未确认、哑铃单只、辅助训练、快照冻结、lb/jin 转换', () => {
    expect(convertWeight(100, 'kg', 'lb')).toBeCloseTo(220.4623, 2)
    expect(convertWeight(20, 'jin', 'kg')).toBe(10)
    expect(convertWeight(null, 'kg', 'lb')).toBeNull()

    // 未确认杆重绝不假设 20kg
    const unverified = standardizeSetLoad({ movementId: 'preset:bench-press', mode: 'plates', weight: 20, perSide: true })
    expect(unverified.standardizedKg).toBeNull()
    expect(unverified.verified).toBe(false)
    expect(unverified.reason).toBe('bar_weight_unverified')

    // 已确认 20kg 杠铃：单侧20kg → 60kg；双侧合计20kg → 40kg；总重60kg → 60kg
    const snap = buildLoadSnapshot({ barWeightKg: 20, loadVerified: true }, { movementId: 'preset:bench-press', mode: 'plates' })
    expect(standardizeSetLoad({ movementId: 'preset:bench-press', mode: 'plates', weight: 20, perSide: true, loadSnapshot: snap }).standardizedKg).toBe(60)
    expect(standardizeSetLoad({ movementId: 'preset:bench-press', mode: 'plates', weight: 20, perSide: false, loadSnapshot: snap }).standardizedKg).toBe(40)
    expect(standardizeSetLoad({ movementId: 'preset:bench-press', mode: 'total', weight: 60 }).standardizedKg).toBe(60)

    // 即使之后设备参数改成 15kg，旧记录快照不变
    const newSnap = buildLoadSnapshot({ barWeightKg: 15, loadVerified: true }, { movementId: 'preset:bench-press', mode: 'plates' })
    expect(snap.barWeightKg).toBe(20)
    expect(newSnap.barWeightKg).toBe(15)

    // 哑铃单只不翻倍；辅助训练保留助力并可结合当天体重
    expect(standardizeSetLoad({ movementId: 'preset:dumbbell-bench-press', mode: 'dumbbell', weight: 25 }).standardizedKg).toBe(25)
    const assisted = standardizeSetLoad({ movementId: 'preset:assisted-pull-up', mode: 'assisted', weight: 30 }, { bodyWeightKg: 75 })
    expect(assisted.assistanceKg).toBe(30)
    expect(assisted.effectiveBodyweightKg).toBe(45)
  })

  it('动作肌群映射：全部 111 个内置动作均有主辅映射，主辅分离不重复累计总组数', () => {
    const allIds = [...presetsData.presets, ...presetsData.genericPresets, ...presetsData.trainingPresets].map(p => p.id)
    expect(allIds.length).toBe(111)
    const missing = allIds.filter(id => !PRESET_MUSCLE_MAP[id])
    expect(missing).toEqual([])

    const bench = musclesForMovement('preset:bench-press')
    expect(bench.primary).toEqual(['胸大肌'])
    expect(bench.secondary).toContain('肱三头肌')

    const sum = summarizeMuscleLoad([
      { id: '1', profileId: 'p1', day: TODAY, movementId: 'preset:bench-press', mode: 'total', weight: 60, reps: 10, setType: 'work' },
      { id: '2', profileId: 'p1', day: TODAY, movementId: 'preset:bench-press', mode: 'total', weight: 40, reps: 10, setType: 'warmup' },
    ], { profileId: 'p1', today: TODAY })
    expect(sum.countedTotalSets).toBe(1) // 热身不计入，也不因多肌群重复累加
    expect(sum.muscles.find(m => m.muscle === '胸大肌').todayDirectSets).toBe(1)
    expect(sum.muscles.find(m => m.muscle === '肱三头肌').todaySecondarySets).toBe(1)
  })

  it('力量分析、e1RM、恢复线索与数据质量：不输出虚假恢复百分比、不混算公式', () => {
    expect(estimate1RM(100, 15, { rir: null }).epley).toBeNull() // 高次数排除
    const e1 = estimate1RM(80, 5, { rir: 2, rirCapped: false, verified: true })
    expect(e1.epley).toBeCloseTo(98.7, 1) // 80 * (1 + 7/30)
    expect(e1.brzycki).toBeCloseTo(96, 1) // 80 * 36 / 30
    expect(e1.usedRir).toBe(true)
    const capped = estimate1RM(80, 5, { rir: 4, rirCapped: true, verified: true })
    expect(capped.usedRir).toBe(false)

    const sets = [
      { id: 's1', profileId: 'p1', day: '2026-12-20', movementId: 'preset:bench-press', loadContext: 'standard-free-weight', mode: 'total', weight: 70, reps: 8, setType: 'work', rir: 1 },
      { id: 's2', profileId: 'p1', day: '2026-12-25', movementId: 'preset:bench-press', loadContext: 'standard-free-weight', mode: 'total', weight: 75, reps: 8, setType: 'work', rir: 1 },
      { id: 's3', profileId: 'p1', day: '2026-12-29', movementId: 'preset:bench-press', loadContext: 'standard-free-weight', mode: 'total', weight: 80, reps: 8, setType: 'work', rir: 1 },
    ]
    const bodyStats = [makeBodyStat({ profileId: 'p1', day: '2026-12-29', weight: 72, bodyFat: 15, height: 175 })]
    const progress = analyzeStrengthProgress(sets, { profileId: 'p1', today: TODAY, bodyStats })
    expect(progress[0].trend).toBe('力量明显进步')
    const gap = targetStrengthGap(progress, { movementId: 'preset:bench-press', targetKg: 100 })
    expect(gap.gapActualKg).toBe(20)
    const load = analyzeTrainingLoad(sets, { profileId: 'p1', today: TODAY })
    expect(load.setsLast7d).toBe(2)
    const rec = analyzeMuscleRecovery(sets, { profileId: 'p1', today: TODAY, strengthProgress: progress })
    expect(JSON.stringify(rec)).not.toMatch(/恢复\d+%/)
    const bodyTrend = analyzeBodyTrends(bodyStats, { profileId: 'p1', today: TODAY })
    expect(bodyTrend.bmi).toBeCloseTo(23.5, 1)
    expect(bodyTrend.leanBodyMassKg).toBeCloseTo(61.2, 1)
    const dq = buildDataQualityReport(sets, { profileId: 'p1', today: TODAY })
    expect(dq.withRirSets).toBe(3)
  })

  it('健康数据层：小米 CSV 表头识别、重复去重、跨源运动去重、跨午夜睡眠、私密隔离、来源删除', async () => {
    expect(healthConnectBridgeStatus().available).toBe(false)
    expect(detectHealthImportFormat([], 'MiFitness_健康运动数据总表.xlsx').supported).toBe(false)
    expect(detectHealthImportFormat([], 'export.zip').supported).toBe(false)

    const ts = (iso) => Math.floor(Date.parse(iso) / 1000)
    const csv = [
      'Uid,Sid,Key,Time,Value,UpdateTime',
      `u1,band10,sleep,${ts('2026-12-28T22:00:00Z')},"{""bedtime"":${ts('2026-12-28T16:00:00Z')},""wake_up_time"":${ts('2026-12-29T00:00:00Z')},""duration"":480,""sleep_deep_duration"":110}",${ts('2026-12-29T00:00:00Z')}`,
      `u1,band10,indoor_running,${ts('2026-12-29T09:00:00Z')},"{""duration"":1200,""avg_hrm"":118,""steps"":1500}",${ts('2026-12-29T09:20:00Z')}`,
      `u1,band10,resting_heart_rate,${ts('2026-12-29T09:00:00Z')},"{""bpm"":58}",${ts('2026-12-29T09:20:00Z')}`,
      `u1,band10,resting_heart_rate,${ts('2026-12-29T09:00:00Z')},"{""bpm"":58}",${ts('2026-12-29T09:20:00Z')}`, // 重复行
      `u1,band10,hrv,${ts('2026-12-29T09:00:00Z')},"{""rmssd"":62}",${ts('2026-12-29T09:20:00Z')}`,
      `u1,band10,heart_rate,${ts('2026-12-29T09:00:00Z')},"",${ts('2026-12-29T09:20:00Z')}`, // 缺失值应跳过而非填 0
    ].join('\n')
    const parsed = parseMiFitnessCsvText(csv, { profileId: 'p1', fileName: 'sample.csv', timezone: 'Asia/Shanghai' })
    expect(parsed.ok).toBe(true)
    expect(parsed.duplicateCount).toBe(1)
    expect(parsed.rowsSkipped).toBe(1)
    const workout = parsed.records.find(r => r.kind === 'workout')
    expect(workout.metricType).toBe('indoor_running') // 保留原始设备标签

    // 跨源重叠运动标记 duplicate，不重复统计
    const hcWorkout = makeHealthRecord({
      profileId: 'p1', kind: 'workout', source: 'health_connect', sourceRecordId: 'hc-1',
      day: workout.day, startTime: workout.startTime, endTime: workout.endTime, normalizedValue: 20, normalizedUnit: 'min', granularity: 'interval', metricType: 'walking',
    })
    const dedup = deduplicateHealthRecords([workout, hcWorkout])
    expect(dedup.records.find(r => r.source === 'mi_fitness_csv').qualityFlags).toContain('cross_source_duplicate')

    // 写入与跨档案隔离
    const res1 = await putHealthRecords('p1', parsed.records, { sourceId: parsed.sourceId, fileName: 'sample.csv', dateRange: parsed.dateRange, importedAt: new Date().toISOString() })
    expect(res1.inserted).toBe(parsed.records.length)
    const res2 = await putHealthRecords('p1', parsed.records)
    expect(res2.inserted).toBe(0)
    expect(await listHealthRecords('p2')).toEqual([]) // 搭子无法读到私密健康数据

    await saveDailyRecovery('p1', TODAY, { energy: 4, soreness: { '胸': 1 } })
    expect((await listDailyRecovery('p2')).length).toBe(0)

    const base = buildHealthBaselines(await listHealthRecords('p1'), { profileId: 'p1', today: TODAY, days: 28 })
    expect(base.hrvByType.RMSSD.samples).toBe(1)

    // 删除导入来源不会影响训练记录
    const removed = await deleteHealthImportSource('p1', parsed.sourceId)
    expect(removed).toBe(parsed.records.length)
    expect(await listHealthRecords('p1')).toEqual([])

    const jsonParsed = parseHealthJsonText(JSON.stringify({ records: [{ kind: 'steps', sourceRecordId: 'j1', day: TODAY, normalizedValue: 8500, normalizedUnit: 'steps', granularity: 'daily_summary' }] }), { profileId: 'p1' })
    expect(jsonParsed.ok).toBe(true)
    expect(jsonParsed.records[0].normalizedValue).toBe(8500)
  })

  it('历史训练识别与回测：隔离候选、区分通过比例与概率', () => {
    const baseMs = Date.parse('2026-10-01T10:00:00Z')
    const hrSamples = Array.from({ length: 10 }, (_, i) => ({ ms: baseMs + i * 5 * 60000, bpm: 118 }))
    const stepSamples = Array.from({ length: 10 }, (_, i) => ({ ms: baseMs + i * 5 * 60000, steps: 20 }))
    const est = estimateHistoricalTrainingDay({ day: '2026-10-01', restingHeartRate: 60, heartRateSamples: hrSamples, stepSamples, workouts: [] })
    expect(est.classification).toBe('有较充分依据的力量训练候选')
    expect(est.passRatioLabel).toContain('非真实训练概率')

    const restDay = estimateHistoricalTrainingDay({ day: '2026-10-02', manualConfirmation: { status: '已确认休息' } })
    expect(restDay.classification).toBe('已确认休息')

    const bt = backtestEstimator([est, restDay], { '2026-10-01': 'training', '2026-10-02': 'rest' })
    expect(bt.recall).toBe(1)
    expect(bt.precision).toBe(1)
    expect(bt.insufficientSample).toBe(true)
  })

  it('AI 专用导出：21+ 字段结构化 JSON、15 张分表、匿名脱敏与密钥过滤', () => {
    const p = makeProfile('张三')
    const doc = emptyDocument()
    doc.profiles = [p]
    doc.sets = [{ id: 's1', profileId: p.id, day: TODAY, movementId: 'preset:bench-press', movementName: '平板杠铃卧推', loadContext: 'standard-free-weight', mode: 'total', weight: 80, reps: 5, setType: 'work', rir: 1, performedAt: '2026-12-30T10:00:00Z', timeAccuracy: 'estimated' }]
    doc.bodyStats = [makeBodyStat({ profileId: p.id, day: TODAY, weight: 72 })]
    const jsonStr = buildAiExportJson({ document: doc, profile: p, healthBundle: { goals: { benchTargetKg: 100, token: 'SECRET_SHOULD_STRIP' } }, today: TODAY, range: '30d', anonymize: true })
    expect(jsonStr).not.toContain('SECRET_SHOULD_STRIP')
    expect(jsonStr).not.toContain('张三')
    const parsed = JSON.parse(jsonStr)
    for (const key of ['schemaVersion', 'exportedAt', 'timezone', 'profile', 'goals', 'trainingSessions', 'trainingSets', 'movementDefinitions', 'equipmentDefinitions', 'muscleGroupMappings', 'dailyRecovery', 'bodyMeasurements', 'dailyActivity', 'sleepRecords', 'heartRateSummary', 'hrvRecords', 'workouts', 'trainingLoad', 'strengthProgress', 'dataQuality', 'algorithmVersion', 'estimatedTrainingDays']) {
      expect(Object.hasOwn(parsed, key)).toBe(true)
    }

    const tables = buildAiExportTables({ document: doc, profile: p, today: TODAY, range: '30d', anonymize: true })
    expect(Object.keys(tables).length).toBe(15)
    expect(tables['15_readme.md']).toContain('空白单元格表示缺失/未知')

    const summary = buildAiAnalysisSummary({ document: doc, profile: p, today: TODAY, range: '30d' })
    expect(summary).toContain('平板杠铃卧推')
    expect(summary).toContain('无虚构恢复百分比')
  })
})
