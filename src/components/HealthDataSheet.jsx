import {CheckRow} from './InlineControl.jsx'
import FilePickerLabel from './FilePickerLabel.jsx'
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
  loadProfileRecoveryBundle,
  putHealthBatch,
  saveLocalDiscomfort,
  saveMovementMuscles,
} from '../core/healthStore.js'
import { healthConnectBridgeStatus } from '../core/healthConnectBridge.js'
import { importHealthFileChunked } from '../core/miFitnessImporter.js'
import { HEALTH_PARSER_VERSION, buildHealthBaselines, isAnomalyRecord } from '../core/healthDataSchema.js'
import { exportHealthBackup, parseAndVerifyHealthBackup, restoreHealthBackup } from '../core/healthBackup.js'
import {
  analyzeMuscleRecovery,
} from '../core/analyticsEngine.js'
import { buildAiAnalysisSummary, buildAiExportJson, buildAiExportTables } from '../core/aiExport.js'
import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'
import { canonicalMovementId } from '../core/movements.js'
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

export default function HealthDataSheet({ mode = 'recovery', open, onClose, onOpenChart, onOpenSet, openPicker }) {
  const { document, profile } = useStore()
  const [nowMs,setNowMs] = useState(Date.now)
  const today = localDate(new Date(nowMs))
  useEffect(() => {
    if (!open) return
    const update = () => setNowMs(Date.now())
    const refresh = () => {update();setRefreshTick(t=>t+1)}
    const visible = () => {if(globalThis.document.visibilityState==='visible') refresh()}
    update()
    const timer = setInterval(update, 60000)
    window.addEventListener('focus', refresh)
    globalThis.document.addEventListener('visibilitychange', visible)
    globalThis.document.addEventListener('resume', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      globalThis.document.removeEventListener('visibilitychange', visible)
      globalThis.document.removeEventListener('resume', refresh)
    }
  }, [open, document.sets, profile.id])
  const activeProfileRef = useRef(profile.id)
  activeProfileRef.current = profile.id
  const importAbortRef = useRef(null)

  const [loadedBundle, setBundle] = useState(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const scope=JSON.stringify([profile.id,today,refreshTick,mode])
  const bundle = loadedBundle?.scope === scope ? loadedBundle : null
  const [loadError,setLoadError]=useState(null)
  const [feedbackBusy,setFeedbackBusy]=useState(false)
  const [feedbackError,setFeedbackError]=useState('')
  const feedbackRequest=useRef(0)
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
  const summaryScope = JSON.stringify([scope, mode, open, range, anonymize, includeNotes])
  const summaryScopeRef = useRef(summaryScope)
  summaryScopeRef.current = summaryScope
  const summaryPreview = bundle && summaryResult?.scope === summaryScope ? summaryResult : null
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
    setLoadError(null)
    feedbackRequest.current++
    setFeedbackBusy(false)
    setFeedbackError('')
    setImporting(false)
    setImportSummary(null)
    setImportError('')
    setProgress(null)
    setBackupPreview(null)
    setBackupMsg('')
    setAnonymize(true)
    setIncludeNotes(false)
    clearSummary()
  }, [profile.id])

  useEffect(() => {
    if (!open) return
    let alive = true
    const requestedProfile = profile.id
    setLoadError(null)
    const load = mode === 'recovery' ? loadProfileRecoveryBundle(requestedProfile,today) : loadProfileHealthBundle(requestedProfile)
    load
      .then(data => {
        if (alive && activeProfileRef.current === requestedProfile) setBundle({ ...data, profileId:requestedProfile, scope })
      })
      .catch(() => {
        if (alive && activeProfileRef.current === requestedProfile) {setBundle(null);setLoadError(scope)}
      })
    return () => { alive = false }
  }, [open, profile.id, scope])

  useLayoutEffect(()=>{if(!open)setBundle(null)},[open])
  const hcStatus = useMemo(() => healthConnectBridgeStatus(), [open])
  const myRecords = useMemo(() => (bundle?.records || []).filter(r => r?.profileId === profile.id), [bundle?.records, profile.id])
  const mySets = useMemo(() => (document.sets || []).filter(s => s?.profileId === profile.id && s.day <= today), [document.sets, profile.id, today])
  const baselines = useMemo(() => buildHealthBaselines(myRecords, { profileId: profile.id, today, days: 28 }), [myRecords, profile.id, today])
  const referenceRows = useMemo(() => healthReferenceRows(baselines, today), [baselines, today])
  const unavailableHealthCount = useMemo(() => myRecords.filter(row =>
    row.day >= baselines.startDay && row.day <= baselines.endDay &&
    (['steps','weight','sleep','resting_heart_rate','hrv'].includes(row.kind) || row.kind === 'body_comp' && row.metricType === 'weight') &&
    (isAnomalyRecord(row) || !Number.isFinite(row.normalizedValue))
  ).length, [myRecords, baselines.startDay, baselines.endDay])
  const recovery = useMemo(() => bundle && mode === 'recovery' ? analyzeMuscleRecovery(mySets, {
    profileId: profile.id, today, nowMs, sessionOverrides: bundle?.sessionOverrides, dailyRecovery: bundle?.recovery || [],
    healthSummary: {
      hrvByType: baselines.hrvByType,
      sleepDeltaMinutes: baselines.sleepDeltaMinutes,
      rhrDeltaBpm: baselines.restingHeartRate?.delta7VsBaseline ?? null,
    },
    overrides: bundle?.movementMuscles, includeRecordDetails:true,
  }) : null, [mySets, profile.id, today, nowMs, bundle, baselines, mode])
  const recordDiscomfort=async(muscle,value)=>{
    if (!bundle || feedbackBusy) return
    const owner=profile.id, day=today, request=++feedbackRequest.current
    setFeedbackBusy(true);setFeedbackError('')
    try {
      const saved=await saveLocalDiscomfort(owner,day,muscle,value)
      if(activeProfileRef.current===owner && feedbackRequest.current===request)
        setBundle(prev=>prev?.profileId===owner?{...prev,recovery:[saved,...prev.recovery.filter(r=>r.day!==day)]}:prev)
    } catch {
      if(activeProfileRef.current===owner && feedbackRequest.current===request)setFeedbackError('未能保存不适反馈，请重试。')
    } finally {
      if(activeProfileRef.current===owner && feedbackRequest.current===request)setFeedbackBusy(false)
    }
  }
  const mapMovement=async(set,mapping)=>{
    if(!bundle||set.profileId!==profile.id)throw Error('档案已切换')
    const owner=profile.id,id=canonicalMovementId(set.movementId)
    await saveMovementMuscles(owner,id,mapping)
    if(activeProfileRef.current===owner)setBundle(prev=>prev?.profileId===owner?{...prev,movementMuscles:{...prev.movementMuscles,[id]:mapping}}:prev)
  }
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
    let batchSourceId = 'import-attempt:'+(globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random())
    let writtenTotal = 0
    let duplicateTotal = 0
    const current=()=>activeProfileRef.current===targetProfile && importAbortRef.current===ctrl && !ctrl.signal.aborted
    try {
      const parsed = await importHealthFileChunked(file, {
        profileId: targetProfile,
        signal: ctrl.signal,
        onProgress: info => {
          if (current()) setProgress(info)
        },
        onBatch: async (batch) => {
          if (!current()) throw Error('导入已取消')
          const res = await putHealthBatch(targetProfile, batch.map(row=>({...row,sourceId:batchSourceId})), {preserveExisting:true})
          writtenTotal += res.written
          duplicateTotal += res.duplicate||0
        },
      })
      if (!current()) {
        if (writtenTotal) await deleteHealthImportSource(targetProfile, batchSourceId).catch(() => {})
        if(activeProfileRef.current===targetProfile && importAbortRef.current===ctrl)setImportError('已取消导入。')
        return
      }
      if (!parsed.ok) {
        if (writtenTotal) await deleteHealthImportSource(targetProfile, batchSourceId).catch(() => {})
        if(current())setImportError(healthImportError(parsed))
      } else if (writtenTotal === 0) {
        if(current())setImportError(duplicateTotal?'没有新增记录，原记录已保留。':'没有可导入的健康记录，请检查文件内容。')
      } else {
        await finalizeHealthImport(targetProfile, {
          sourceId: batchSourceId,
          fileName: parsed.fileName,
          format: parsed.format,
          parserVersion: parsed.parserVersion || HEALTH_PARSER_VERSION,
          rowsParsed: parsed.rowsParsed,
          rowsSkipped: parsed.rowsSkipped,
          dateRange: parsed.dateRange,
          importedAt: new Date().toISOString(),
        })
        if(!current()) {
          await deleteHealthImportSource(targetProfile,batchSourceId).catch(()=>{})
          return
        }
        setImportSummary({ ...parsed, writtenTotal })
        setRefreshTick(t => t + 1)
      }
    } catch (error) {
      if (writtenTotal) await deleteHealthImportSource(targetProfile, batchSourceId).catch(() => {})
      if (current()) setImportError('导入失败，未能完整保存，请重试。')
      else if(activeProfileRef.current===targetProfile && importAbortRef.current===ctrl) setImportError('已取消导入。')
    } finally {
      if (importAbortRef.current === ctrl) {importAbortRef.current = null;if(activeProfileRef.current===targetProfile)setImporting(false)}
    }
  }

  const cancelImport = () => {
    if (importAbortRef.current) importAbortRef.current.abort()
  }

  const removeSource = async (sourceId) => {
    const targetProfile=profile.id
    try {
      const count = await deleteHealthImportSource(targetProfile, sourceId)
      if(activeProfileRef.current!==targetProfile) return
      showToast(`已移除该来源 ${count} 条数据`)
      setRefreshTick(t => t + 1)
    } catch {
      if(activeProfileRef.current===targetProfile) showToast('移除失败，请重试')
    }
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
    if(!bundle) return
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
    if(!bundle) return
    const content = buildAiExportJson({ ...exportOpts, includeRaw })
    const name = `easy-pro-ai-${range}${includeRaw ? '-raw' : ''}-${today}.json`
    if (downloadTextFile(name, content)) showToast('已导出分析文件')
    else showToast('当前环境不支持直接下载文件')
  }
  const exportTables = () => {
    if(!bundle) return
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
        {mode === 'recovery' && (recovery ? (
          <MuscleReadiness key={profile.id} report={recovery} today={today} sets={mySets}
            movements={document.movements} overrides={bundle.movementMuscles}
            onOpenChart={onOpenChart} onEditRecord={onOpenSet?set=>onOpenSet({editId:set.id,profileId:profile.id}):undefined}
            onMapMovement={mapMovement} openPicker={openPicker} onDiscomfort={recordDiscomfort} busy={feedbackBusy} feedbackError={feedbackError}
            trainingSummary={<dl className="mr-training-summary">
              <div><dt>近7天完整记录</dt><dd>{recovery.recorded7d} 组</dd></div>
              <div><dt>近7天纳入估算</dt><dd>{recovery.estimated7d} 组</dd></div>
              <div><dt>近28天每周平均记录</dt><dd>{recovery.recorded28d/4} 组</dd></div>
              <div><dt>近28天每周平均估算组</dt><dd>{recovery.estimated28d/4} 组</dd></div>
            </dl>}/>
        ) : loadError===scope? <section role="alert" className="health-section"><p>健康数据读取失败，暂不显示恢复建议。</p><button className="btn" onClick={()=>setRefreshTick(t=>t+1)}>重试</button></section>
          : <p className="t-sub" role="status">正在读取健康数据…</p>)}
        {mode !== 'recovery' && loadError===scope&&<p className="error" role="alert">健康数据读取失败，请重试。<button className="text-btn" onClick={()=>setRefreshTick(t=>t+1)}>重试</button></p>}

        {mode === 'import' && (
          <>
            <section className="health-section">
              <h3 className="t-head">手机健康数据</h3>
              <p className="t-sub">{healthConnectHint(hcStatus)}</p>
            </section>

            <section className="health-section">
              <h3 className="t-head">小米健康数据</h3>
              <p className="t-sub">支持 CSV、JSON。数据仅存本机当前档案，不共享。</p>
              {outdatedBatches.length > 0 && (
                <p className="error" role="status">有 {outdatedBatches.length} 份旧版导入记录，建议移除后重新导入，修正体重和步数统计。</p>
              )}
              <FilePickerLabel className="btn btn-primary health-file-label">
                <Icon name="plus" size={16} />
                <span>{importing ? '正在导入…' : '选择文件'}</span>
                <input type="file" accept=".csv,.json,.xlsx,.xls,.zip" disabled={importing} onChange={handleFile} />
              </FilePickerLabel>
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
              <p className="t-cap">仅含当前档案的健康数据与相关设置，不与搭子共享。</p>
              <div className="health-actions">
                <button type="button" className="btn btn-ghost" onClick={doExportHealthBackup}>导出健康备份</button>
                <FilePickerLabel className="btn btn-ghost health-file-label">
                  <span>导入健康备份</span>
                  <input type="file" accept=".json" onChange={handleHealthBackupFile} />
                </FilePickerLabel>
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
                  <p className="error" role="note">将合并到此档案。同一记录或设置可能被覆盖，建议先备份。</p>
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
            {!bundle&&loadError!==scope&&<p className="t-sub" role="status">正在读取健康数据…</p>}
            <section className="health-section">
              <div className="segmented health-range-row" role="group" aria-label="导出时间范围">
                {RANGES.map(r => (
                  <button key={r.key} type="button" className={'health-range-pill'+(range === r.key?' is-active':'')} aria-pressed={range === r.key} onClick={() => { if (range !== r.key) clearSummary(); setRange(r.key) }}>{r.label}</button>
                ))}
              </div>
              <CheckRow label="匿名导出" checked={anonymize} onChange={e => { clearSummary(); setIncludeNotes(false); setAnonymize(e.target.checked) }} />
              {anonymize && (
                <p className="t-cap">不含备注和地点；精确时间、动作及体重仍可能识别本人。</p>
              )}
              {!anonymize && (
                <CheckRow label="包含私人备注" checked={includeNotes} onChange={e => { clearSummary(); setIncludeNotes(e.target.checked) }} />
              )}
            </section>

            <section className="health-section">
              <div className="health-actions">
                <button type="button" className="btn btn-primary" disabled={!bundle} onClick={copySummary}>复制分析摘要</button>
                <button type="button" className="btn btn-ghost" disabled={!bundle} onClick={() => exportJson(false)}>导出分析文件</button>
              </div>
              <details className="more"><summary>高级导出<Icon name="chevronDown" size={14}/></summary>
                <div className="health-actions"><button type="button" className="btn btn-ghost" disabled={!bundle} onClick={exportTables}>导出分表</button>
                <button type="button" className="btn btn-ghost" disabled={!bundle} onClick={() => exportJson(true)}>完整研究数据（含分时）</button></div>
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
                      <textarea ref={summaryTextarea} className="input readonly-preview health-export-preview" aria-label="分析摘要" rows={4}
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
