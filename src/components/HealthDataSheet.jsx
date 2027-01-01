// Secondary bottom sheet (v2) for:
// - recovery: muscle/joint localized clues, strict vs lenient counts, quality check center,
//             historical day estimation + confirm/reject/undo, explainable rule-based advice
// - import: Health Connect honest 12-state status, true streaming Mi CSV/JSON import with
//           batch flush/cancel/rollback, daily baselines, source delete, independent health backup/restore
// - export: AI-ready export (default anonymize=true, 7d-365d/all, summary / 28+ field JSON / 15 tables)
// Strictly race-safe across profile switches: clears stale state & aborts active imports on profile.id change!
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { localDate } from '../core/date.js'
import {
  deleteHealthImportSource,
  finalizeHealthImport,
  loadProfileHealthBundle,
  putHealthBatch,
} from '../core/healthStore.js'
import { healthConnectBridgeStatus } from '../core/healthConnectBridge.js'
import { importHealthFileChunked } from '../core/miFitnessImporter.js'
import { HEALTH_PARSER_VERSION, buildHealthBaselines, isAnomalyRecord } from '../core/healthDataSchema.js'
import { exportHealthBackup, parseAndVerifyHealthBackup, restoreHealthBackup } from '../core/healthBackup.js'
import {
  analyzeMuscleRecovery,
  analyzeTrainingLoad,
} from '../core/analyticsEngine.js'
import { buildAiAnalysisSummary, buildAiExportJson, buildAiExportTables } from '../core/aiExport.js'
import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'
import MuscleReadiness from './MuscleReadiness.jsx'
import { Sheet } from './Sheet.jsx'
import { showToast } from './toast.js'
import { healthConnectHint, healthDateRange, healthImportError, healthReferenceRows } from './healthPresentation.js'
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
  const [summaryResult, setSummaryResult] = useState(null)
  const [summaryVisible, setSummaryVisible] = useState(false)
  const [summaryExpanded, setSummaryExpanded] = useState(false)
  const summaryTextarea = useRef(null)
  const copyRequestRef = useRef(0)
  const summaryScope = JSON.stringify([profile.id, range, anonymize, includeNotes])
  const summaryScopeRef = useRef(summaryScope)
  summaryScopeRef.current = summaryScope
  const summaryPreview = summaryResult?.scope === summaryScope ? summaryResult : null
  const clearSummary = () => {
    copyRequestRef.current += 1
    setSummaryResult(null)
    setSummaryVisible(false)
    setSummaryExpanded(false)
  }

  useLayoutEffect(() => {
    const field = summaryTextarea.current
    if (!field) return
    field.style.height = ''
    if (summaryExpanded) field.style.height = `${field.scrollHeight + 2}px`
  }, [summaryExpanded, summaryVisible, summaryPreview])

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
    clearSummary()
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
  const load = useMemo(() => analyzeTrainingLoad(mySets, { profileId: profile.id, today, sessionOverrides: bundle?.sessionOverrides }), [mySets, profile.id, today, bundle?.sessionOverrides])
  const baselines = useMemo(() => buildHealthBaselines(myRecords, { profileId: profile.id, today, days: 28 }), [myRecords, profile.id, today])
  const referenceRows = useMemo(() => healthReferenceRows(baselines, today), [baselines, today])
  const unavailableHealthCount = useMemo(() => myRecords.filter(row =>
    row.day >= baselines.startDay && row.day <= baselines.endDay &&
    (['steps','weight','sleep','resting_heart_rate','hrv'].includes(row.kind) || row.kind === 'body_comp' && row.metricType === 'weight') &&
    (isAnomalyRecord(row) || !Number.isFinite(row.normalizedValue))
  ).length, [myRecords, baselines.startDay, baselines.endDay])
  const recovery = useMemo(() => analyzeMuscleRecovery(mySets, {
    profileId: profile.id, today, nowMs, sessionOverrides: bundle?.sessionOverrides, dailyRecovery: bundle?.recovery || [],
    healthSummary: {
      hrvByType: baselines.hrvByType,
      sleepDeltaMinutes: baselines.sleepDeltaMinutes,
      rhrDeltaBpm: baselines.restingHeartRate?.delta7VsBaseline ?? null,
    },
    overrides: bundle?.movementMuscles,
  }), [mySets, profile.id, today, nowMs, bundle?.sessionOverrides, bundle?.recovery, baselines, bundle?.movementMuscles])
  const outdatedBatches = (bundle?.imports || []).filter(imp => imp.format?.startsWith('mi_') && imp.parserVersion !== HEALTH_PARSER_VERSION)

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
        setImportError(healthImportError(parsed))
      } else if ((parsed.flushedCount || writtenTotal) === 0 && !parsed.records?.length) {
        setImportError('没有可导入的健康记录，请检查文件内容。')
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
        setRefreshTick(t => t + 1)
      }
    } catch (error) {
      if (batchSourceId) await deleteHealthImportSource(targetProfile, batchSourceId).catch(() => {})
      if (activeProfileRef.current === targetProfile) setImportError('导入失败，请检查文件后重试。')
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

  const doExportHealthBackup = async () => {
    try {
      const content = await exportHealthBackup(profile.id)
      const name = `easy-pro-backup-${today}.json`
      if (downloadTextFile(name, content)) showToast('已导出健康备份')
      else showToast('当前设备无法下载文件')
    } catch {
      showToast('备份导出失败，请重试')
    }
  }

  const handleHealthBackupFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBackupMsg('')
    setBackupPreview(null)
    const ownerId = profile.id
    try {
      const text = await file.text()
      const check = await parseAndVerifyHealthBackup(text, { expectedProfileId: ownerId })
      if (activeProfileRef.current !== ownerId) return
      if (!check.ok) {
        setBackupMsg(check.message)
        return
      }
      setBackupPreview({ ...check, ownerId, fileName: file.name })
    } catch {
      if (activeProfileRef.current === ownerId) setBackupMsg('无法读取健康备份，请重新选择。')
    }
  }

  const confirmRestoreHealthBackup = async () => {
    if (!backupPreview?.backup || backupPreview.ownerId !== profile.id) return
    try {
      await restoreHealthBackup(profile.id, backupPreview.backup)
      showToast('已恢复个人健康备份')
      setBackupPreview(null)
      setBackupMsg('')
      setRefreshTick(t => t + 1)
    } catch (error) {
      setBackupMsg('恢复未完成，请核对当前健康数据后重试。')
    }
  }

  const exportOpts = { document, profile, healthBundle: bundle, today, range, anonymize, includeNotes }
  const copySummary = async () => {
    clearSummary()
    const requestId = copyRequestRef.current
    const text = buildAiAnalysisSummary(exportOpts)
    let copied = false
    try {
      await navigator.clipboard.writeText(text)
      copied = true
    } catch { /* Leave the entire summary available for manual copying. */ }
    if (requestId !== copyRequestRef.current || summaryScopeRef.current !== summaryScope) return
    setSummaryResult({ scope: summaryScope, text, copied })
    setSummaryVisible(!copied)
  }
  const exportJson = (includeRaw = false) => {
    const content = buildAiExportJson({ ...exportOpts, includeRaw })
    const name = `easy-pro-ai-${range}${includeRaw ? '-raw' : ''}-${today}.json`
    if (downloadTextFile(name, content)) showToast('已导出分析文件')
    else showToast('当前环境不支持直接下载文件')
  }
  const exportTables = () => {
    const tables = buildAiExportTables({ ...exportOpts, includeRaw: false })
    const content = JSON.stringify({ format: 'easy-pro-ai-tables-v2', exportedAt: new Date().toISOString(), files: tables }, null, 2)
    const name = `easy-pro-ai-tables-${range}-${today}.json`
    if (downloadTextFile(name, content)) showToast('已导出分析分表')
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
          <MuscleReadiness key={profile.id} report={recovery} today={today}
            trainingSummary={<dl className="mr-training-summary">
              <div><dt>近7天训练</dt><dd>{load.recordedSetsLast7d} 组</dd></div>
              <div><dt>近28天周均</dt><dd>{load.weeklyAvgSets28d} 组</dd></div>
            </dl>}/>
        )}

        {mode === 'import' && (
          <>
            <section className="health-section">
              <div className="health-section-head">
                <h3 className="t-head">手机健康数据</h3>
                <span className="health-status-tag">{hcStatus.available ? '可用' : '暂不可用'}</span>
              </div>
              <p className="t-sub">{healthConnectHint(hcStatus)}</p>
            </section>

            <section className="health-section">
              <h3 className="t-head">小米健康数据</h3>
              <p className="t-sub">支持 CSV、JSON 文件，仅保存在当前训练人的本机档案，不共享。</p>
              {outdatedBatches.length > 0 && (
                <p className="error" role="status">有 {outdatedBatches.length} 份旧版导入记录，建议移除后重新导入，修正体重和步数统计。</p>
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
                    <p className="t-cap">已读取 {progress.rowsParsed} 行</p>
                    <button type="button" className="text-btn" onClick={cancelImport}>取消</button>
                  </div>
                </>
              )}
              {importError && <p className="error" role="alert">{importError}</p>}
              {importSummary && (
                <div className="health-import-result" role="status">
                  <strong>已导入 {importSummary.writtenTotal} 条记录</strong>
                  {importSummary.dateRange && <p className="t-sub">{healthDateRange(importSummary.dateRange, today)}</p>}
                  {importSummary.rowsSkipped > 0 && <p className="t-sub">跳过 {importSummary.rowsSkipped} 行（缺失或无法识别）</p>}
                </div>
              )}
            </section>

            {(referenceRows.length > 0 || unavailableHealthCount > 0) && (
              <section className="health-section">
                <h3 className="t-head">健康参考值</h3>
                {referenceRows.map(metric => (
                  <details className="health-reference" key={metric.key}>
                    <summary>
                      <span>{metric.label}</span>
                      <strong>{metric.value}</strong>
                      <Icon name="chevronDown" size={14}/>
                    </summary>
                    <p className="t-cap">{metric.coverage}</p>
                    {metric.prior && <p className="t-cap">{metric.prior}</p>}
                    {metric.isHrv && <p className="t-cap">不同测量方法分开统计。</p>}
                  </details>
                ))}
                {unavailableHealthCount > 0 && <p className="t-cap" role="status">{unavailableHealthCount} 条数值缺失或异常的近期记录未计入参考值。</p>}
              </section>
            )}

            <section className="health-section">
              <h3 className="t-head">健康备份与恢复</h3>
              <p className="t-cap">仅备份当前训练人的健康数据，不会共享给搭子。</p>
              <div className="health-actions">
                <button type="button" className="btn btn-ghost" onClick={doExportHealthBackup}>导出健康备份</button>
                <label className="health-file-label">
                  <span>导入健康备份</span>
                  <input type="file" accept=".json" onChange={handleHealthBackupFile} />
                </label>
              </div>
              {backupMsg && <p className="error" role="alert">{backupMsg}</p>}
              {backupPreview?.ownerId === profile.id && (
                <div className="health-row">
                  <strong>恢复到「{profile.name}」</strong>
                  <p className="t-sub health-file-name">{backupPreview.fileName}</p>
                  <p className="t-sub">{backupPreview.preview.records} 条健康记录
                    {backupPreview.preview.recovery > 0 && ` · ${backupPreview.preview.recovery} 条状态反馈`}
                    {backupPreview.preview.dayConfirmations > 0 && ` · ${backupPreview.preview.dayConfirmations} 条历史确认`}
                    {backupPreview.preview.trainingPhases > 0 && ` · ${backupPreview.preview.trainingPhases} 个训练阶段`}
                    {backupPreview.preview.equipmentSpecs > 0 && ` · ${backupPreview.preview.equipmentSpecs} 项器械设置`}
                  </p>
                  <p className="error" role="note">将合并到当前档案，相同记录或设置可能覆盖原有内容，建议先导出备份。</p>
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
                      <div className="t-cap">{healthDateRange(imp.dateRange, today) || '无日期范围'}</div>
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
              <div className="health-range-row" role="group" aria-label="导出时间范围">
                {RANGES.map(r => (
                  <button key={r.key} type="button" className="health-range-pill" aria-pressed={range === r.key} onClick={() => { if (range !== r.key) clearSummary(); setRange(r.key) }}>{r.label}</button>
                ))}
              </div>
              <label className="check">
                <input type="checkbox" checked={anonymize} onChange={e => { clearSummary(); setAnonymize(e.target.checked) }} />
                匿名导出
              </label>
              {anonymize && (
                <p className="t-cap">匿名后，精确时间、动作及体重仍可能识别本人；默认不含备注与城市地点。</p>
              )}
              {!anonymize && (
                <label className="check">
                  <input type="checkbox" checked={includeNotes} onChange={e => { clearSummary(); setIncludeNotes(e.target.checked) }} />
                  包含私人备注
                </label>
              )}
            </section>

            <section className="health-section">
              <div className="health-actions">
                <button type="button" className="btn btn-primary" onClick={copySummary}>复制分析摘要</button>
                <button type="button" className="btn btn-ghost" onClick={() => exportJson(false)}>导出分析文件</button>
              </div>
              <details className="more"><summary>高级导出<Icon name="chevronDown" size={14}/></summary>
                <div className="health-actions"><button type="button" className="btn btn-ghost" onClick={exportTables}>导出分表</button>
                <button type="button" className="btn btn-ghost" onClick={() => exportJson(true)}>完整研究数据（含分时）</button></div>
              </details>
              {summaryPreview && (
                <div className="health-summary-result">
                  <div className="health-row-top">
                    <p className="t-sub" role="status">{summaryPreview.copied ? '已复制分析摘要' : '自动复制失败，请手动复制。'}</p>
                    {summaryPreview.copied && (
                      <button type="button" className="text-btn" aria-expanded={summaryVisible} onClick={() => {setSummaryVisible(v => !v);setSummaryExpanded(false)}}>
                        {summaryVisible ? '收起内容' : '查看内容'}
                      </button>
                    )}
                  </div>
                  {summaryVisible && (
                    <>
                      <textarea ref={summaryTextarea} className="health-export-preview" aria-label="分析摘要" rows={4}
                        value={summaryPreview.text} readOnly />
                      <div className="health-summary-actions">
                        <button type="button" className="text-btn" onClick={() => {summaryTextarea.current?.focus();summaryTextarea.current?.select()}}>全选</button>
                        <button type="button" className="text-btn" aria-expanded={summaryExpanded} onClick={() => setSummaryExpanded(v=>!v)}>{summaryExpanded ? '收起全文' : '展开全文'}</button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </Sheet>
  )
}
