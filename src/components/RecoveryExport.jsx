import Icon from './Icon.jsx'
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
export function RecoveryRawActions({ text, label, primary = false, filename, mimeType='text/plain;charset=utf-8', rawLabel='异常原件文本', copyLabel='无法下载？手动复制原件' }) {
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
    {downloadError && <p className="error" role="status">无法下载，请手动复制。</p>}
    <details className="more" onToggle={e => setShowRaw(e.currentTarget.open)}>
      <summary>{copyLabel}<Icon name="chevronDown" size={14}/></summary>
      {showRaw && <textarea className="input readonly-preview" aria-label={rawLabel} rows={5} readOnly spellCheck={false}
        value={text} onFocus={e => e.target.select()} />}
    </details>
  </>
}

/** 正常备份页仅在存在已隔离原件时才提供额外导出入口。 */
export function RecoveryHistoryButton({ storage } = {}) {
  const text = recoveryExportText(storage)
  if (text === null) return null
  return <div className="stack">
    <p className="hint">异常原件仅供留存，不能直接导入。</p>
    <RecoveryRawActions text={text} label="导出历次异常原文" />
  </div>
}

/** 未能为异常数据保留副本时，仅提供本机非破坏性的操作。不要把备用数据冒充原件。 */
export default function RecoveryExport({ raw, trainingDocument }) {
  // 若已有历史事故，请一起带走。本次不能另存的原文仍来自当前恢复锁，不受存储读取故障影响。
  const text = recoveryExportText(undefined, raw) ?? raw
  return <main className="page-inner stack">
    <h1 className="t-title">本机数据需要恢复</h1>
    <p className="t-sub">异常数据未能另存，暂不能记录训练。请先导出原件，勿清除应用或网站数据。</p>
    <RecoveryRawActions text={text} label="导出异常原件" primary />
    <p className="t-sub">可读数据不是异常原件；无法读取时，导出的可能是空白档案。</p>
    <ReadableBackupButton trainingDocument={trainingDocument} />
    <button type="button" className="btn btn-ghost" onClick={() => window.location.reload()}>已释放空间，重新检查</button>
  </main>
}
