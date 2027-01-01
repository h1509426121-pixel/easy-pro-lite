// Secondary bottom sheet (v2) for:
// - recovery: muscle/joint localized clues, strict vs lenient counts, quality check center,
//             historical day estimation + confirm/reject/undo, explainable rule-based advice
// - import: Health Connect honest 12-state status, true streaming Mi CSV/JSON import with
//           batch flush/cancel/rollback, daily baselines, source delete, independent health backup/restore
// - export: AI-ready export (default anonymize=true, 7d-365d/all, summary / 28+ field JSON / 15 tables)
// Strictly race-safe across profile switches: clears stale state & aborts active imports on profile.id change!
import { useEffect, useMemo, useRef, useState } from 'react'
import { localDate } from '../core/date.js'
import {
  deleteHealthImportSource,
  finalizeHealthImport,
  loadProfileHealthBundle,
  putHealthBatch,
  saveDayConfirmation,
} from '../core/healthStore.js'
import { healthConnectBridgeStatus } from '../core/healthConnectBridge.js'
import { importHealthFileChunked } from '../core/miFitnessImporter.js'
import { HEALTH_PARSER_VERSION, buildHealthBaselines } from '../core/healthDataSchema.js'
import { exportHealthBackup, parseAndVerifyHealthBackup, restoreHealthBackup } from '../core/healthBackup.js'
import { groupTrainingSessions, summarizeTrainingTime } from '../core/trainingSessionTiming.js'
import {
  analyzeBodyTrends,
  analyzeMuscleRecovery,
  analyzeStrengthProgress,
  analyzeTrainingLoad,
  buildDataQualityReport,
  targetStrengthGap,
} from '../core/analyticsEngine.js'
import { buildHistoricalDaySummaries } from '../core/historicalEstimator.js'
import { generateTrainingAdvice } from '../core/trainingAdvice.js'
import { buildAiAnalysisSummary, buildAiExportJson, buildAiExportTables } from '../core/aiExport.js'
import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'
import { displayNumber, movementContextText, strengthBestText, dayRangeText } from './recordPresentation.js'
import MuscleReadiness from './MuscleReadiness.jsx'
import { Sheet } from './Sheet.jsx'
import { showToast } from './toast.js'
import './health-data.css'

const RANGES = [
  { key: '7d', label: '7天' },
  { key: '14d', label: '14天' },
  { key: '30d', label: '30天' },
  { key: '90d', label: '90天' },
  { key: '180d', label: '180天' },
  { key: '365d', label: '1年' },
  { key: 'all', label: '全部' },
]

function downloadTextFile(filename, content, mime = 'application/json;charset=utf-8') {
  try {
    const blob = new Blob([content], { type: mime })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return true
  } catch {
    return false
  }
}

export default function HealthDataSheet({ mode = 'recovery', open, onClose }) {
  const { document, profile } = useStore()
  const [nowMs,setNowMs] = useState(Date.now)
  const today = localDate(new Date(nowMs))
  useEffect(() => {
    if (!open) return
    const update = () => setNowMs(Date.now())
    update()
    const timer = setInterval(update, 60000)
    window.addEventListener('focus', update)
    globalThis.document.addEventListener('visibilitychange', update)
    globalThis.document.addEventListener('resume', update)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', update)
      globalThis.document.removeEventListener('visibilitychange', update)
      globalThis.document.removeEventListener('resume', update)
    }
  }, [open, document.sets, profile.id])
  const activeProfileRef = useRef(profile.id)
  activeProfileRef.current = profile.id
  const importAbortRef = useRef(null)

  const [loadedBundle, setBundle] = useState(null)
  const bundle = loadedBundle?.profileId === profile.id ? loadedBundle : null
  const [refreshTick, setRefreshTick] = useState(0)
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState(null)
  const [importSummary, setImportSummary] = useState(null)
  const [importError, setImportError] = useState('')
  const [backupPreview, setBackupPreview] = useState(null)
  const [backupMsg, setBackupMsg] = useState('')
  const [range, setRange] = useState('30d')
  const [anonymize, setAnonymize] = useState(true) // Default ON for privacy safety!
  const [includeNotes, setIncludeNotes] = useState(false)
  const [summaryPreview, setSummaryPreview] = useState('')

  // Race-safe reset on profile switch: abort active import & drop previous profile's data immediately!
  useEffect(() => {
    if (importAbortRef.current) {
      importAbortRef.current.abort()
      importAbortRef.current = null
    }
    setBundle(null)
    setImportSummary(null)
    setImportError('')
    setProgress(null)
    setBackupPreview(null)
    setBackupMsg('')
    setSummaryPreview('')
  }, [profile.id])

  useEffect(() => {
    if (!open) return
    let alive = true
    const requestedProfile = profile.id
    loadProfileHealthBundle(requestedProfile)
      .then(data => {
        if (alive && activeProfileRef.current === requestedProfile) setBundle({ ...data, profileId:requestedProfile })
      })
      .catch(() => {
        if (alive && activeProfileRef.current === requestedProfile) setBundle(null)
      })
    return () => { alive = false }
  }, [open, profile.id, refreshTick])

  const hcStatus = useMemo(() => healthConnectBridgeStatus(), [open])
  const myRecords = useMemo(() => (bundle?.records || []).filter(r => r?.profileId === profile.id), [bundle?.records, profile.id])
  const mySets = useMemo(() => (document.sets || []).filter(s => s?.profileId === profile.id && s.day <= today), [document.sets, profile.id, today])
  const mySports = useMemo(() => (document.sports || []).filter(s => s?.profileId === profile.id && s.day <= today), [document.sports, profile.id, today])
  const sessions = useMemo(() => groupTrainingSessions(mySets, { profileId: profile.id, sessionOverrides: bundle?.sessionOverrides }), [mySets, profile.id, bundle?.sessionOverrides])
  const timeSummary = useMemo(() => summarizeTrainingTime(sessions, { today }), [sessions, today])
  const strength = useMemo(() => analyzeStrengthProgress(mySets, {
    profileId: profile.id, today, bodyStats: document.bodyStats, healthRecords: myRecords,
    sessionOverrides: bundle?.sessionOverrides, movementMuscleOverrides: bundle?.movementMuscles,
  }), [mySets, profile.id, today, document.bodyStats, myRecords, bundle?.sessionOverrides, bundle?.movementMuscles])
  const load = useMemo(() => analyzeTrainingLoad(mySets, { profileId: profile.id, today, sessionOverrides: bundle?.sessionOverrides }), [mySets, profile.id, today, bundle?.sessionOverrides])
  const baselines = useMemo(() => buildHealthBaselines(myRecords, { profileId: profile.id, today, days: 28 }), [myRecords, profile.id, today])
  const recovery = useMemo(() => analyzeMuscleRecovery(mySets, {
    profileId: profile.id, today, nowMs, sessionOverrides: bundle?.sessionOverrides, dailyRecovery: bundle?.recovery || [],
    healthSummary: {
      hrvByType: baselines.hrvByType,
      sleepDeltaMinutes: baselines.sleepDeltaMinutes,
      rhrDeltaBpm: baselines.restingHeartRate?.delta7VsBaseline ?? null,
    },
    overrides: bundle?.movementMuscles,
  }), [mySets, profile.id, today, nowMs, bundle?.sessionOverrides, bundle?.recovery, baselines, bundle?.movementMuscles])
  const bodyTrends = useMemo(() => analyzeBodyTrends(document.bodyStats || [], { profileId: profile.id, today, healthRecords: myRecords, goals: bundle?.goals }), [document.bodyStats, profile.id, today, myRecords, bundle?.goals])
  const historical = useMemo(() => buildHistoricalDaySummaries({
    sets: mySets, sports: mySports, healthRecords: myRecords,
    dayConfirmations: bundle?.dayConfirmations || [], trainingPhases: bundle?.trainingPhases || [],
    profileId: profile.id, today, sessionOverrides: bundle?.sessionOverrides,
  }), [mySets, mySports, myRecords, bundle?.dayConfirmations, bundle?.trainingPhases, profile.id, today, bundle?.sessionOverrides])
  const quality = useMemo(() => buildDataQualityReport(mySets, {
    profileId: profile.id, today, healthRecords: myRecords, recoveryCount: bundle?.recovery?.length || 0, estimatedDays: historical.days,
  }), [mySets, profile.id, today, myRecords, bundle?.recovery?.length, historical.days])
  const advice = useMemo(() => generateTrainingAdvice({ strengthProgress: strength, recoveryAnalysis: recovery, healthBaselines: baselines, dataQuality: quality }), [strength, recovery, baselines, quality])
  const benchGap = useMemo(() => targetStrengthGap(strength, { movementId: 'preset:bench-press', targetKg: bundle?.goals?.benchTargetKg || 100 }), [strength, bundle?.goals?.benchTargetKg])

  const outdatedBatches = (bundle?.imports || []).filter(imp => imp.format?.startsWith('mi_') && imp.parserVersion !== HEALTH_PARSER_VERSION)
  const candidateDays = historical.days.filter(d => d.candidateStrengthTraining || d.manualConfirmation).slice(-8).reverse()

  const handleFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const targetProfile = profile.id
    const ctrl = new AbortController()
    importAbortRef.current = ctrl
    setImportError('')
    setImportSummary(null)
    setImporting(true)
    setProgress({ ratio: 0, rowsParsed: 0, records: 0 })
    let batchSourceId = ''
    let writtenTotal = 0
    try {
      const parsed = await importHealthFileChunked(file, {
        profileId: targetProfile,
        signal: ctrl.signal,
        onProgress: info => {
          if (activeProfileRef.current === targetProfile) setProgress(info)
        },
        onBatch: async (batch) => {
          if (activeProfileRef.current !== targetProfile || ctrl.signal.aborted) return
          if (!batchSourceId && batch[0]?.sourceId) batchSourceId = batch[0].sourceId
          const res = await putHealthBatch(targetProfile, batch)
          writtenTotal += res.written
        },
      })
      if (activeProfileRef.current !== targetProfile) {
        if (batchSourceId) await deleteHealthImportSource(targetProfile, batchSourceId).catch(() => {})
        return
      }
      if (!parsed.ok) {
        if (batchSourceId) await deleteHealthImportSource(targetProfile, batchSourceId).catch(() => {})
        setImportError(parsed.message || '导入失败')
      } else if ((parsed.flushedCount || writtenTotal) === 0 && !parsed.records?.length) {
        setImportError('未识别到有效健康记录，已跳过空文件或格式不匹配行。')
      } else {
        await finalizeHealthImport(targetProfile, {
          sourceId: parsed.sourceId,
          fileName: parsed.fileName,
          format: parsed.format,
          parserVersion: parsed.parserVersion || HEALTH_PARSER_VERSION,
          rowsParsed: parsed.rowsParsed,
          rowsSkipped: parsed.rowsSkipped,
          dateRange: parsed.dateRange,
          importedAt: new Date().toISOString(),
        })
        setImportSummary({ ...parsed, writtenTotal: parsed.flushedCount || writtenTotal })
        showToast(`已导入 ${parsed.flushedCount || writtenTotal} 条（跳过 ${parsed.rowsSkipped} 行）`)
        setRefreshTick(t => t + 1)
      }
    } catch (error) {
      if (batchSourceId) await deleteHealthImportSource(targetProfile, batchSourceId).catch(() => {})
      if (activeProfileRef.current === targetProfile) setImportError(String(error?.message || '解析文件失败'))
    } finally {
      if (importAbortRef.current === ctrl) importAbortRef.current = null
      if (activeProfileRef.current === targetProfile) setImporting(false)
    }
  }

  const cancelImport = () => {
    if (importAbortRef.current) importAbortRef.current.abort()
  }

  const removeSource = async (sourceId) => {
    const count = await deleteHealthImportSource(profile.id, sourceId)
    showToast(`已移除该来源 ${count} 条数据`)
    setRefreshTick(t => t + 1)
  }

  const confirmHistoricalDay = async (day, status) => {
    await saveDayConfirmation(profile.id, day, { status, source: 'user_confirmed' })
    setRefreshTick(t => t + 1)
  }

  const doExportHealthBackup = async () => {
    const content = await exportHealthBackup(profile.id)
    const name = `easy-pro-backup-${today}.json`
    if (downloadTextFile(name, content)) showToast('已导出个人健康备份')
    else showToast('当前环境不支持直接下载文件')
  }

  const handleHealthBackupFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBackupMsg('')
    const text = await file.text()
    const check = await parseAndVerifyHealthBackup(text, { expectedProfileId: profile.id })
    if (!check.ok) {
      setBackupPreview(null)
      setBackupMsg(check.message)
      return
    }
    setBackupPreview(check)
  }

  const confirmRestoreHealthBackup = async () => {
    if (!backupPreview?.backup) return
    try {
      await restoreHealthBackup(profile.id, backupPreview.backup)
      showToast('已恢复个人健康备份')
      setBackupPreview(null)
      setBackupMsg('')
      setRefreshTick(t => t + 1)
    } catch (error) {
      setBackupMsg(String(error?.message || '恢复失败，已回滚本次写入'))
    }
  }

  const exportOpts = { document, profile, healthBundle: bundle, today, range, anonymize, includeNotes }
  const copySummary = async () => {
    const text = buildAiAnalysisSummary(exportOpts)
    setSummaryPreview(text)
    try {
      await navigator.clipboard.writeText(text)
      showToast('已复制分析摘要')
    } catch {
      showToast('已生成摘要，请手动全选复制')
    }
  }
  const exportJson = (includeRaw = false) => {
    const content = buildAiExportJson({ ...exportOpts, includeRaw })
    const name = `easy-pro-ai-${range}${includeRaw ? '-raw' : ''}-${today}.json`
    if (downloadTextFile(name, content)) showToast(`已导出 ${name}`)
    else showToast('当前环境不支持直接下载文件')
  }
  const exportTables = () => {
    const tables = buildAiExportTables({ ...exportOpts, includeRaw: false })
    const content = JSON.stringify({ format: 'easy-pro-ai-tables-v2', exportedAt: new Date().toISOString(), files: tables }, null, 2)
    const name = `easy-pro-ai-tables-${range}-${today}.json`
    if (downloadTextFile(name, content)) showToast('已导出 15 张分析分表合集')
    else showToast('当前环境不支持直接下载文件')
  }

  const title = mode === 'import' ? '健康数据与导入' : mode === 'export' ? 'AI 分析导出' : '肌群与恢复'

  return (
    <Sheet open={open} onClose={onClose} label={title} className="health-sheet">
      <header className="sheet-head">
        <h2 className="t-head">{title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>

      <div className="sheet-body">
        {mode === 'recovery' && (
          <>
            <MuscleReadiness key={profile.id} report={recovery} today={today}/>
            <details className="more mr-extra">
              <summary>专业数据<Icon name="chevronDown" size={14}/></summary>
            <section className="health-section">
              <div className="health-section-head">
                <h3 className="t-head">训练节奏与数据质量</h3>
                <span className="t-cap">{sessions.length} 场</span>
              </div>
              <p className="t-sub">
                近7天：明确正式 {load.strictConfirmedSetsLast7d} 组 / 含历史未知 {load.setsLast7d} 组 · 近28天周均 {load.weeklyAvgSets28d} 组
              </p>
              {timeSummary.avgSpanMinutes !== null && (
                <p className="t-sub">平均记录跨度 {timeSummary.avgSpanMinutes} 分钟（首末组间隔估算，非精确运动时长）</p>
              )}
              <p className="t-cap">
                组分类：正式 {quality.confirmedWorkSets} / 热身 {quality.confirmedWarmupSets} / 未知 {quality.unknownTypeSets} / 不完整 {quality.incompleteSets} / 排除 {quality.excludedSets} · 已填余力 {quality.withRirSets} 组
              </p>
              {benchGap?.status === 'available' && (
                <p className="t-sub">卧推距 {benchGap.targetKg}kg：实测最佳差 {benchGap.gapActualKg}kg{benchGap.gapE1RMKg !== null ? ` · 估算1RM差 ${benchGap.gapE1RMKg}kg` : ''}</p>
              )}
              {bodyTrends.latestWeightKg !== null && (
                <p className="t-cap">
                  最新体重 {bodyTrends.latestWeightKg}kg{bodyTrends.bmi !== null ? ` · BMI ${bodyTrends.bmi}` : ''}{bodyTrends.leanBodyMassKg !== null ? ` · 去脂 ${bodyTrends.leanBodyMassKg}kg` : ''}{bodyTrends.deviceSwitched ? ' · 跨设备已分段' : ''}
                </p>
              )}
              {quality.suggestions.length > 0 && (
                <details className="more">
                  <summary><span>数据质量建议（{quality.suggestions.length}）</span><Icon name="chevronDown" size={14} /></summary>
                  {quality.suggestions.map(msg => <p className="t-cap" key={msg}>· {msg}</p>)}
                </details>
              )}
            </section>

            {historical.days.length > 0 && (
              <section className="health-section">
                <div className="health-section-head">
                  <h3 className="t-head">历史训练日分类</h3>
                  <span className="t-cap">{dayRangeText(historical.totals.rangeEstimate.strictMinDays,historical.totals.rangeEstimate.withAllCandidates)}</span>
                </div>
                <p className="t-cap">
                  有记录力量 {historical.totals.recordedStrengthDays} 天 · 人工确认 {historical.totals.manualConfirmedStrengthDays} 天 · 纯有氧 {historical.totals.cardioOnlyDays} 天 · 候选 {historical.totals.strongCandidateDays + historical.totals.weakCandidateDays} 天 · 无法判断/不足 {historical.totals.unknownDays + historical.totals.insufficientDays} 天
                </p>
                {candidateDays.map(d => (
                  <div className="health-import-item" key={d.day}>
                    <div>
                      <div className="t-sub">{d.day} · {d.classification}</div>
                      <div className="t-cap">{d.supportEvidence[0] || d.conflictEvidence[0] || ''}</div>
                    </div>
                    <div className="health-actions" style={{ flex: 'none' }}>
                      {!d.manualConfirmation ? (
                        <>
                          <button type="button" className="text-btn" onClick={() => confirmHistoricalDay(d.day, '已确认力量训练')}>确认为训练</button>
                          <button type="button" className="text-btn" onClick={() => confirmHistoricalDay(d.day, '已确认休息')}>休息</button>
                        </>
                      ) : (
                        <button type="button" className="text-btn" onClick={() => confirmHistoricalDay(d.day, '')}>撤销</button>
                      )}
                    </div>
                  </div>
                ))}
              </section>
            )}

            {advice.items.length > 0 && (
              <section className="health-section">
                <h3 className="t-head">可解释训练建议</h3>
                {advice.items.slice(0, 6).map((item, idx) => (
                  <div className="health-row" key={`${item.target}-${idx}`}>
                    <div className="health-row-top">
                      <strong>{item.target}</strong>
                      <span className="health-status-tag">{item.type}</span>
                    </div>
                    <p className="t-cap">{item.reason}</p>
                    <p className="t-cap">验证：{item.verifyNext}</p>
                  </div>
                ))}
              </section>
            )}

            {strength.length > 0 && (
              <section className="health-section">
                <h3 className="t-head">动作力量与估算 1RM</h3>
                {strength.map(s => (
                  <div className="health-row" key={s.key}>
                    <div className="health-row-top">
                      <strong>{s.movementName || s.movementId}</strong>
                      <span className="t-cap">{s.trend}</span>
                    </div>
                    <p className="t-sub">{movementContextText(s)}</p>
                    <p className="t-sub">最佳 <strong>{strengthBestText(s)}</strong></p>
                    {s.bestE1RM && <details className="more strength-formulas">
                      <summary><span>估算 1RM：{displayNumber(s.bestE1RM.epley)} kg</span><span className="t-cap mr-confidence">{s.bestE1RM.confidence === 'high' ? '可信度较高' : s.bestE1RM.confidence === 'medium' ? '仅供参考' : '参考有限'}</span><Icon name="chevronDown" size={14}/></summary>
                      <p className="t-cap">Epley {displayNumber(s.bestE1RM.epley)} kg · Brzycki {s.bestE1RM.brzycki == null ? '—' : displayNumber(s.bestE1RM.brzycki) + ' kg'}。估算非实测，仅同口径比较。</p>
                    </details>}
                  </div>
                ))}
              </section>
            )}
            </details>
          </>
        )}

        {mode === 'import' && (
          <>
            <section className="health-section">
              <div className="health-section-head">
                <h3 className="t-head">手机健康数据</h3>
                <span className="health-status-tag">{hcStatus.available ? '可用' : '需新安装包'}</span>
              </div>
              <p className="t-sub">{hcStatus.message}</p>
            </section>

            <section className="health-section">
              <h3 className="t-head">小米健康数据</h3>
              <p className="t-sub">仅保存至当前训练人的本机档案，不共享。</p><details className="more"><summary>格式与计算<Icon name="chevronDown" size={14}/></summary><p className="t-cap">按 1MB 分块流式读取并分批写入本机私密 IndexedDB；体重仅读 weight 字段，步数按增量求和。</p></details>
              {outdatedBatches.length > 0 && (
                <p className="error" role="status">检测到 {outdatedBatches.length} 个旧版解析器导入批次，建议移除后用当前版本重新导入以修正体重/步数口径。</p>
              )}
              <label className="health-file-label">
                <Icon name="plus" size={16} />
                <span>{importing ? '正在导入…' : '选择文件'}</span>
                <input type="file" accept=".csv,.json,.xlsx,.xls,.zip" disabled={importing} onChange={handleFile} />
              </label>
              {importing && progress && (
                <>
                  <div className="health-progress"><i style={{ width: `${Math.min(100, Math.round((progress.ratio || 0) * 100))}%` }} /></div>
                  <div className="health-row-top">
                    <p className="t-cap">已解析 {progress.rowsParsed} 行，写入 {progress.records || 0} 条</p>
                    <button type="button" className="text-btn" onClick={cancelImport}>取消</button>
                  </div>
                </>
              )}
              {importError && <p className="error" role="alert">{importError}</p>}
              {importSummary && (
                <p className="t-sub" role="status">
                  导入完成：写入 {importSummary.writtenTotal} 条（跳过 {importSummary.rowsSkipped} 行{importSummary.dateRange ? ` · ${importSummary.dateRange.start} ~ ${importSummary.dateRange.end}` : ''}）
                </p>
              )}
            </section>

            {(baselines.steps.samples > 0 || baselines.sleep.samples > 0 || baselines.restingHeartRate.samples > 0 || baselines.weight.samples > 0 || Object.keys(baselines.hrvByType).length > 0) && (
              <section className="health-section">
                <h3 className="t-head">健康参考值</h3>
                {baselines.steps.samples > 0 && <p className="t-sub">步数（{baselines.steps.samples}天）：基线均 {Math.round(baselines.steps.avg)} 步{baselines.steps.recent7Avg !== null ? ` · 近7天 ${Math.round(baselines.steps.recent7Avg)} 步` : ''}</p>}
                {baselines.sleep.samples > 0 && <p className="t-sub">睡眠（{baselines.sleep.samples}天）：基线均 {baselines.sleep.avg} 分钟</p>}
                {baselines.restingHeartRate.samples > 0 && <p className="t-sub">静息心率（{baselines.restingHeartRate.samples}天）：基线均 {baselines.restingHeartRate.avg} bpm</p>}
                {baselines.weight.samples > 0 && <p className="t-sub">体重（{baselines.weight.samples}天）：基线均 {baselines.weight.avg} kg</p>}
                {Object.entries(baselines.hrvByType).map(([type, stat]) => stat.samples > 0 && (
                  <p className="t-sub" key={type}>HRV [{type}]（{stat.samples}天）：基线均 {stat.avg} {stat.unit}</p>
                ))}
                <p className="t-cap">{baselines.caveat}</p>
              </section>
            )}

            <section className="health-section">
              <h3 className="t-head">健康备份与恢复</h3>
              <p className="t-cap">含完整性校验，仅备份本机当前训练人健康数据，不混入搭子共享空间。</p>
              <div className="health-actions">
                <button type="button" className="btn btn-ghost" onClick={doExportHealthBackup}>导出健康备份</button>
                <label className="health-file-label" style={{ flex: '1 1 130px' }}>
                  <span>导入健康备份</span>
                  <input type="file" accept=".json" onChange={handleHealthBackupFile} />
                </label>
              </div>
              {backupMsg && <p className="error" role="alert">{backupMsg}</p>}
              {backupPreview && (
                <div className="health-row">
                  <p className="t-sub">待恢复：{backupPreview.preview.records} 条健康记录、{backupPreview.preview.recovery} 条状态反馈、{backupPreview.preview.dayConfirmations} 条历史确认</p>
                  <div className="health-actions">
                    <button type="button" className="btn btn-primary" onClick={confirmRestoreHealthBackup}>确认恢复</button>
                    <button type="button" className="btn btn-ghost" onClick={() => setBackupPreview(null)}>取消</button>
                  </div>
                </div>
              )}
            </section>

            {(bundle?.imports || []).length > 0 && (
              <section className="health-section">
                <h3 className="t-head">已导入来源</h3>
                {bundle.imports.map(imp => (
                  <div className="health-import-item" key={imp.sourceId}>
                    <div>
                      <div className="t-sub">{imp.fileName}</div>
                      <div className="t-cap">{imp.dateRange ? `${imp.dateRange.start} ~ ${imp.dateRange.end}` : '无日期范围'} · {imp.parserVersion || 'legacy'}</div>
                    </div>
                    <button type="button" className="text-btn" onClick={() => removeSource(imp.sourceId)}>移除</button>
                  </div>
                ))}
              </section>
            )}
          </>
        )}

        {mode === 'export' && (
          <>
            <section className="health-section">
              <h3 className="t-head">选择时间范围</h3>
              <div className="health-range-row" role="group" aria-label="导出时间范围">
                {RANGES.map(r => (
                  <button key={r.key} type="button" className="health-range-pill" aria-pressed={range === r.key} onClick={() => setRange(r.key)}>{r.label}</button>
                ))}
              </div>
              <label className="check">
                <input type="checkbox" checked={anonymize} onChange={e => setAnonymize(e.target.checked)} />
                匿名导出
              </label>
              {anonymize && (
                <p className="t-cap">匿名后，精确时间、动作及体重仍可能识别本人；默认不含备注与城市地点。</p>
              )}
              {!anonymize && (
                <label className="check">
                  <input type="checkbox" checked={includeNotes} onChange={e => setIncludeNotes(e.target.checked)} />
                  包含私人备注
                </label>
              )}
            </section>

            <section className="health-section">
              <div className="health-actions">
                <button type="button" className="btn btn-primary" onClick={copySummary}>复制分析摘要</button>
                <button type="button" className="btn btn-ghost" onClick={() => exportJson(false)}>导出分析文件</button>
              </div>
              <details className="more"><summary>高级导出<Icon name="chevronDown" size={14}/></summary><p className="t-cap">JSON · 研究版含分时原始数据。</p>
                <div className="health-actions"><button type="button" className="btn btn-ghost" onClick={exportTables}>导出 15 张分表</button>
                <button type="button" className="btn btn-ghost" onClick={() => exportJson(true)}>完整研究数据（含分时）</button></div>
              </details>
              {summaryPreview && <pre className="health-export-preview">{summaryPreview}</pre>}
            </section>
          </>
        )}
      </div>
    </Sheet>
  )
}
