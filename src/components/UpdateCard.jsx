import { useEffect, useState } from 'react'

const STATES = new Set(['idle', 'checking', 'downloading', 'ready', 'current', 'applying', 'error'])
const supportsUpdate = (shell) => !!shell && ['getUpdateStatus', 'checkForUpdates', 'applyUpdate'].every(key => typeof shell[key] === 'function')

/** 原生状态为唯一事实来源：旧壳不模拟更新、不误导用户刷新。 */
export function readUpdateStatus(shell) {
  if (!supportsUpdate(shell)) return { state: shell ? 'legacy' : 'web', version: '' }
  try {
    const value = JSON.parse(shell.getUpdateStatus())
    if (!STATES.has(value?.state)) throw new Error('invalid update state')
    return { state: value.state, version: typeof value.version === 'string' ? value.version : '' }
  } catch {
    return { state: 'error', version: '' }
  }
}

export function performUpdateAction(shell, status, blocked = false) {
  if (!supportsUpdate(shell) || blocked) return false
  try {
    if (status.state === 'ready') return shell.applyUpdate() === true
    if (['idle', 'current', 'error'].includes(status.state)) return shell.checkForUpdates() === true
  } catch { /* 失败由界面提示，可再次检查 */ }
  return false
}

const STATUS_TEXT = {
  idle: '自动更新已开启',
  checking: '正在检查版本…',
  downloading: '正在下载并校验…',
  ready: '新版本已准备好',
  current: '已是最新版本',
  applying: '正在启用新版…',
  error: '检查失败，请重试',
  legacy: '自动更新已开启 · 手动更新需升级安装包',
  web: '网页版使用在线版本',
}

export default function UpdateCard({ shell = typeof window !== 'undefined' ? window.EasyProShell : null, canApply = () => true }) {
  const [status, setStatus] = useState(() => readUpdateStatus(shell))
  const [message, setMessage] = useState('')
  useEffect(() => {
    if (!supportsUpdate(shell)) return undefined
    const poll = () => setStatus(readUpdateStatus(shell))
    poll()
    const timer = setInterval(poll, 400)
    return () => clearInterval(timer)
  }, [shell])

  const busy = ['checking', 'downloading', 'applying'].includes(status.state)
  const ready = status.state === 'ready'
  const apply = () => {
    setMessage('')
    if (ready && !canApply()) {
      setMessage('请先保存或关闭正在编辑的内容，等同步结束后再更新。')
      return
    }
    if (!performUpdateAction(shell, status)) {
      setMessage('暂时无法操作，请稍后重试。')
      setStatus(readUpdateStatus(shell))
      return
    }
    setStatus(readUpdateStatus(shell))
  }
  const label = ready ? '立即更新' : status.state === 'checking' ? '检查中' : status.state === 'downloading' ? '下载中' : status.state === 'applying' ? '更新中' : status.state === 'error' ? '重新检查' : '检查更新'
  return (
    <section className="card update-card" aria-label="软件更新">
      <div className="update-row">
        <div className="update-info">
          <span>软件更新</span>
          <span className={status.state === 'current' ? 't-sub update-status is-current' : 't-sub update-status'} role="status">{ready && status.version ? `v${status.version} 已准备好` : STATUS_TEXT[status.state]}</span>
        </div>
        {supportsUpdate(shell) && <button type="button" className={ready ? 'btn btn-sm btn-primary update-action' : 'btn btn-sm btn-ghost update-action'} disabled={busy} onClick={apply}>{label}</button>}
      </div>
      {busy && <div className="update-progress" role="progressbar" aria-label={STATUS_TEXT[status.state]}><i /></div>}
      {message && <p className="t-sub" role="alert">{message}</p>}
    </section>
  )
}
