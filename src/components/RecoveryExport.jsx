import { useState } from 'react'
import { exportBackup } from '../core/schema.js'
import { localDate } from '../core/date.js'
import { recoveryExportText } from '../core/store.js'

function saveText(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  try { a.click() } finally { a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000) }
}

export function ReadableBackupButton({ trainingDocument }) {
  return <button type="button" className="btn btn-ghost" onClick={() => saveText(
    exportBackup(trainingDocument), 'easy-pro-backup-' + localDate() + '.json', 'application/json',
  )}>导出当前可读数据</button>
}

/** 异常原件不是可导入备份；下载不可用的 WebView 也能手动复制。 */
export function RecoveryRawActions({ text, label, primary = false, filename, mimeType='text/plain;charset=utf-8', rawLabel='异常原件文本' }) {
  const [showRaw, setShowRaw] = useState(false)
  const [downloadError, setDownloadError] = useState(false)
  const download = () => {
    try {
      saveText(text, filename || ('easy-pro-recovery-original-' + localDate() + '.txt'), mimeType)
      setDownloadError(false)
    } catch {
      setDownloadError(true)
    }
  }
  return <>
    <button type="button" className={`btn btn-${primary ? 'primary' : 'ghost'}`} onClick={download}>{label}</button>
    {downloadError && <p className="error" role="status">无法下载，请展开下方原文手动复制。</p>}
    <details onToggle={e => setShowRaw(e.currentTarget.open)}>
      <summary>无法下载？手动复制原件</summary>
      {showRaw && <textarea aria-label={rawLabel} style={{ width: '100%' }} rows={5} readOnly spellCheck={false}
        value={text} onFocus={e => e.target.select()} />}
    </details>
  </>
}

/** 正常备份页仅在存在已隔离原件时才提供额外导出入口。 */
export function RecoveryHistoryButton({ storage } = {}) {
  const text = recoveryExportText(storage)
  if (text === null) return null
  return <div className="stack">
    <p className="hint">此设备曾隔离异常数据。可导出留存原文供后续恢复；它不是可直接导入的训练备份。</p>
    <RecoveryRawActions text={text} label="导出历次异常原文" />
  </div>
}

/** 未能为异常数据保留副本时，仅提供本机非破坏性的操作。不要把备用数据冒充原件。 */
export default function RecoveryExport({ raw, trainingDocument }) {
  // 若已有历史事故，请一起带走。本次不能另存的原文仍来自当前恢复锁，不受存储读取故障影响。
  const text = recoveryExportText(undefined, raw) ?? raw
  return <main className="page-inner stack">
    <h1 className="t-title">本机数据需要恢复</h1>
    <p className="t-sub">异常数据未能另存，暂不开放训练编辑。请先导出异常原件，不要清除本站或应用数据。</p>
    <RecoveryRawActions text={text} label="导出异常原件" primary />
    <p className="t-sub">可读数据和异常原件不是同一份；没有可读快照时，这份备份可能只是空白档案。</p>
    <ReadableBackupButton trainingDocument={trainingDocument} />
    <button type="button" className="btn btn-ghost" onClick={() => window.location.reload()}>已释放空间，重新检查</button>
  </main>
}
