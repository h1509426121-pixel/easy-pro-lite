// Secondary bottom sheet for private muscle recovery analysis, health data import
// (Health Connect status + chunked Mi Fitness CSV/JSON), and AI-ready data export.
// Keeps DataPage overview ultra-clean while keeping all advanced tools 1 tap away.
import { useEffect, useMemo, useState } from 'react'
import { localDate } from '../core/date.js'
import { loadProfileHealthBundle, putHealthRecords, deleteHealthImportSource } from '../core/healthStore.js'
import { healthConnectBridgeStatus } from '../core/healthConnectBridge.js'
import { importHealthFileChunked } from '../core/miFitnessImporter.js'
import { buildHealthBaselines } from '../core/healthDataSchema.js'
import { groupTrainingSessions, summarizeTrainingTime } from '../core/trainingSessionTiming.js'
import { analyzeBodyTrends, analyzeMuscleRecovery, analyzeStrengthProgress, analyzeTrainingLoad, buildDataQualityReport, targetStrengthGap } from '../core/analyticsEngine.js'
import { buildAiAnalysisSummary, buildAiExportJson, buildAiExportTables } from '../core/aiExport.js'
import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'
import { Sheet } from './Sheet.jsx'
import { showToast } from './toast.js'
import './health-data.css'

const RANGES = [
  { key: '7d', label: '7天' },
  { key: '14d', label: '14天' },
  { key: '30d', label: '30天' },
  { key: '90d', label: '90天' },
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
  const today = localDate()
  const [bundle, setBundle] = useState(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState(null)
  const [importResult, setImportResult] = useState(null)
  const [importError, setImportError] = useState('')
  const [range, setRange] = useState('30d')
  const [anonymize, setAnonymize] = useState(false)
  const [summaryPreview, setSummaryPreview] = useState('')

  useEffect(() => {
    if (!open) return
    let alive = true
    loadProfileHealthBundle(profile.id)
      .then(data => { if (alive) setBundle(data) })
      .catch(() => { if (alive) setBundle(null) })
    return () => { alive = false }
  }, [open, profile.id, refreshTick])

  const hcStatus = useMemo(() => healthConnectBridgeStatus(), [open])
  const mySets = useMemo(() => (document.sets || []).filter(s => s?.profileId === profile.id && s.day <= today), [document.sets, profile.id, today])
  const sessions = useMemo(() => groupTrainingSessions(mySets, { profileId: profile.id, sessionOverrides: bundle?.sessionOverrides }), [mySets, profile.id, bundle?.sessionOverrides])
  const timeSummary = useMemo(() => summarizeTrainingTime(sessions, { today }), [sessions, today])
  const strength = useMemo(() => analyzeStrengthProgress(mySets, { profileId: profile.id, today, bodyStats: document.bodyStats, sessionOverrides: bundle?.sessionOverrides }), [mySets, profile.id, today, document.bodyStats, bundle?.sessionOverrides])
  const load = useMemo(() => analyzeTrainingLoad(mySets, { profileId: profile.id, today, sessionOverrides: bundle?.sessionOverrides }), [mySets, profile.id, today, bundle?.sessionOverrides])
  const baselines = useMemo(() => buildHealthBaselines(bundle?.records || [], { profileId: profile.id, today, days: 28 }), [bundle?.records, profile.id, today])
  const recovery = useMemo(() => analyzeMuscleRecovery(mySets, {
    profileId: profile.id,
    today,
    dailyRecovery: bundle?.recovery || [],
    strengthProgress: strength,
    healthSummary: { sleepDeltaMinutes: baselines.sleepDeltaMinutes },
    overrides: bundle?.movementMuscles,
  }), [mySets, profile.id, today, bundle?.recovery, strength, baselines.sleepDeltaMinutes, bundle?.movementMuscles])
  const bodyTrends = useMemo(() => analyzeBodyTrends(document.bodyStats || [], { profileId: profile.id, today, goals: bundle?.goals }), [document.bodyStats, profile.id, today, bundle?.goals])
  const quality = useMemo(() => buildDataQualityReport(mySets, { profileId: profile.id, today, healthRecordCount: bundle?.records?.length || 0, recoveryCount: bundle?.recovery?.length || 0 }), [mySets, profile.id, today, bundle?.records?.length, bundle?.recovery?.length])
  const benchGap = useMemo(() => targetStrengthGap(strength, { movementId: 'preset:bench-press', targetKg: bundle?.goals?.benchTargetKg || 100 }), [strength, bundle?.goals?.benchTargetKg])

  const handleFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setImportError('')
    setImportResult(null)
    setImporting(true)
    setProgress({ ratio: 0, rowsParsed: 0 })
    try {
      const parsed = await importHealthFileChunked(file, {
        profileId: profile.id,
        onProgress: info => setProgress(info),
      })
      if (!parsed.ok) {
        setImportError(parsed.message || '导入失败')
      } else {
        setImportResult(parsed)
      }
    } catch (error) {
      setImportError(String(error?.message || '解析文件失败'))
    } finally {
      setImporting(false)
    }
  }

  const confirmImport = async () => {
    if (!importResult?.records?.length) return
    const { inserted, duplicate } = await putHealthRecords(profile.id, importResult.records, {
      sourceId: importResult.sourceId,
      fileName: importResult.fileName,
      format: importResult.format,
      rowsParsed: importResult.rowsParsed,
      rowsSkipped: importResult.rowsSkipped,
      dateRange: importResult.dateRange,
      importedAt: new Date().toISOString(),
    })
    showToast(`已导入 ${inserted} 条（跳过重复 ${duplicate} 条）`)
    setImportResult(null)
    setProgress(null)
    setRefreshTick(t => t + 1)
  }

  const removeSource = async (sourceId) => {
    const count = await deleteHealthImportSource(profile.id, sourceId)
    showToast(`已移除该来源 ${count} 条数据`)
    setRefreshTick(t => t + 1)
  }

  const exportOpts = { document, profile, healthBundle: bundle, today, range, anonymize }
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
    const content = JSON.stringify({ format: 'easy-pro-ai-tables-v1', exportedAt: new Date().toISOString(), files: tables }, null, 2)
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
            <section className="health-section">
              <div className="health-section-head">
                <h3 className="t-head">训练节奏与质量</h3>
                <span className="t-cap">{sessions.length} 场</span>
              </div>
              <p className="t-sub">近7天工作组 {load.setsLast7d} 组（前7天 {load.setsPrev7d} 组） · 近28天周均 {load.weeklyAvgSets28d} 组</p>
              {timeSummary.avgSpanMinutes !== null && (
                <p className="t-sub">平均记录跨度 {timeSummary.avgSpanMinutes} 分钟（首末组间隔估算，非精确运动时长）</p>
              )}
              <p className="t-cap">组类型：正式 {quality.workSets} / 热身 {quality.warmupSets} / 历史未标 {quality.unknownTypeSets} · 已填余力 {quality.withRirSets} 组</p>
              {benchGap && benchGap.status === 'available' && (
                <p className="t-sub">卧推距 {benchGap.targetKg}kg：实测最佳差 {benchGap.gapActualKg}kg{benchGap.gapE1RMKg !== null ? ` · 估算1RM差 ${benchGap.gapE1RMKg}kg` : ''}</p>
              )}
              {bodyTrends.bmi !== null && (
                <p className="t-cap">BMI {bodyTrends.bmi}{bodyTrends.weightAvg7d !== null ? ` · 体重7日均 ${bodyTrends.weightAvg7d}kg` : ''}{bodyTrends.leanBodyMassKg !== null ? ` · 去脂体重 ${bodyTrends.leanBodyMassKg}kg` : ''}</p>
              )}
            </section>

            <section className="health-section">
              <div className="health-section-head">
                <h3 className="t-head">局部肌群线索</h3>
                <span className="t-cap">无虚构百分比</span>
              </div>
              {recovery.items.length === 0 ? (
                <p className="t-sub">记录更多训练后会自动生成肌群训练量与恢复线索。</p>
              ) : (
                recovery.items.map(item => (
                  <div className="health-row" key={item.muscle}>
                    <div className="health-row-top">
                      <strong>{item.muscle}</strong>
                      <span className={'health-status-tag' + (item.status.includes('暂停') || item.status.includes('减少') ? ' is-warn' : '')}>{item.status}</span>
                    </div>
                    <p className="t-cap">{item.evidence.join(' · ')}</p>
                  </div>
                ))
              )}
              <details className="more">
                <summary><span>说明</span><Icon name="chevronDown" size={14} /></summary>
                <p className="t-cap">{recovery.disclaimer}</p>
              </details>
            </section>

            {strength.length > 0 && (
              <section className="health-section">
                <h3 className="t-head">动作力量与估算 1RM</h3>
                {strength.slice(0, 8).map(s => (
                  <div className="health-row" key={s.key}>
                    <div className="health-row-top">
                      <strong>{s.movementName || s.movementId}</strong>
                      <span className="t-cap">{s.trend}</span>
                    </div>
                    <p className="t-cap">
                      最佳 {s.allTimeBest?.weight ?? '自重'}{s.unit}×{s.allTimeBest?.reps}
                      {s.bestE1RM ? ` · Epley ${s.bestE1RM.epley}kg / Brzycki ${s.bestE1RM.brzycki ?? '—'}kg（${s.bestE1RM.confidence === 'high' ? '可信度较高' : s.bestE1RM.confidence === 'medium' ? '参考' : '低可信'}）` : ''}
                    </p>
                  </div>
                ))}
              </section>
            )}
          </>
        )}

        {mode === 'import' && (
          <>
            <section className="health-section">
              <div className="health-section-head">
                <h3 className="t-head">Health Connect 只读</h3>
                <span className="health-status-tag">{hcStatus.available ? '可用' : '需原生插件'}</span>
              </div>
              <p className="t-sub">{hcStatus.message}</p>
            </section>

            <section className="health-section">
              <h3 className="t-head">导入小米运动健康 / JSON</h3>
              <p className="t-cap">仅保存在本机当前训练人私密空间，不上传至搭子共享空间；按表头自动识别，重复导入自动去重。</p>
              <label className="health-file-label">
                <Icon name="plus" size={16} />
                <span>{importing ? '正在分块解析…' : '选择 CSV 或 JSON 文件'}</span>
                <input type="file" accept=".csv,.json,.xlsx,.xls,.zip" disabled={importing} onChange={handleFile} />
              </label>
              {importing && progress && (
                <>
                  <div className="health-progress"><i style={{ width: `${Math.min(100, Math.round((progress.ratio || 0) * 100))}%` }} /></div>
                  <p className="t-cap">已解析 {progress.rowsParsed} 行，识别 {progress.records || 0} 条记录</p>
                </>
              )}
              {importError && <p className="error" role="alert">{importError}</p>}
              {importResult && (
                <div className="health-row">
                  <p className="t-sub">
                    已识别 <strong>{importResult.records.length}</strong> 条有效记录（跳过 {importResult.rowsSkipped} 行，文件内重复 {importResult.duplicateCount} 条）
                  </p>
                  {importResult.dateRange && <p className="t-cap">日期范围：{importResult.dateRange.start} 至 {importResult.dateRange.end}</p>}
                  <div className="health-actions">
                    <button type="button" className="btn btn-primary" disabled={importResult.records.length === 0} onClick={confirmImport}>确认导入</button>
                    <button type="button" className="btn btn-ghost" onClick={() => setImportResult(null)}>取消</button>
                  </div>
                </div>
              )}
            </section>

            {(baselines.sleep.samples > 0 || baselines.restingHeartRate.samples > 0 || baselines.steps.samples > 0 || Object.keys(baselines.hrvByType).length > 0) && (
              <section className="health-section">
                <h3 className="t-head">最近 28 天健康基线</h3>
                {baselines.sleep.samples > 0 && <p className="t-sub">睡眠（{baselines.sleep.samples}天）：平均 {baselines.sleep.avg} 分钟</p>}
                {baselines.restingHeartRate.samples > 0 && <p className="t-sub">静息心率（{baselines.restingHeartRate.samples}天）：平均 {baselines.restingHeartRate.avg} bpm</p>}
                {baselines.steps.samples > 0 && <p className="t-sub">步数（{baselines.steps.samples}天）：平均 {Math.round(baselines.steps.avg)} 步</p>}
                {Object.entries(baselines.hrvByType).map(([type, stat]) => stat.samples > 0 && (
                  <p className="t-sub" key={type}>HRV [{type}]（{stat.samples}天）：平均 {stat.avg} {stat.unit}</p>
                ))}
                <p className="t-cap">{baselines.caveat}</p>
              </section>
            )}

            {(bundle?.imports || []).length > 0 && (
              <section className="health-section">
                <h3 className="t-head">已导入来源</h3>
                {bundle.imports.map(imp => (
                  <div className="health-import-item" key={imp.sourceId}>
                    <div>
                      <div className="t-sub">{imp.fileName}</div>
                      <div className="t-cap">{imp.dateRange ? `${imp.dateRange.start} ~ ${imp.dateRange.end}` : '无日期范围'}</div>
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
                隐藏姓名与档案 ID（匿名导出）
              </label>
              <p className="t-cap">仅导出当前训练人数据；不包含登录凭据、恢复码或密钥，也不会自动发送至第三方。</p>
            </section>

            <section className="health-section">
              <div className="health-actions">
                <button type="button" className="btn btn-primary" onClick={copySummary}>复制分析摘要</button>
                <button type="button" className="btn btn-ghost" onClick={() => exportJson(false)}>导出结构化 JSON</button>
                <button type="button" className="btn btn-ghost" onClick={exportTables}>导出 15 张分表</button>
                <button type="button" className="btn btn-ghost" onClick={() => exportJson(true)}>含原始心率分时数据</button>
              </div>
              {summaryPreview && <pre className="health-export-preview">{summaryPreview}</pre>}
            </section>
          </>
        )}
      </div>
    </Sheet>
  )
}
