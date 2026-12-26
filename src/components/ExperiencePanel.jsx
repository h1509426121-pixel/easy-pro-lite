import { useEffect, useRef, useState } from 'react'

import UsageNotice from './UsageNotice.jsx'

const categories = [
  { value: 'issue', label: '遇到问题' },
  { value: 'suggestion', label: '功能建议' },
  { value: 'other', label: '其他' },
]

/** A feedback request is separate from a training profile or diagnostic upload. */
export function feedbackPayload({ category = 'other', message } = {}) {
  if (typeof message !== 'string' || !categories.some(item => item.value === category)) return null
  const trimmed = message.trim()
  return trimmed && trimmed.length <= 1000 ? { category, message: trimmed } : null
}

/** A synchronous lock fences rapid duplicate submit events before React updates. */
export function createFeedbackSubmitter(sendFeedback) {
  let running = false
  return async draft => {
    if (running) return 'busy'
    const request = feedbackPayload(draft)
    if (!request) return 'invalid'
    running = true
    try {
      return await sendFeedback(request) === true ? 'sent' : 'failed'
    } catch {
      return 'failed'
    } finally {
      running = false
    }
  }
}

export default function ExperiencePanel({ sendFeedback, readUsageSharing, setUsageSharing, markUsageNoticeShown, noticeActive = true }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const running = useRef(false)
  const [submit] = useState(() => createFeedbackSubmitter(sendFeedback))
  const readSharing = () => {
    try { return readUsageSharing() === true } catch { return false }
  }
  const [sharing, setSharing] = useState(readSharing)
  const [noticeSeen, setNoticeSeen] = useState(false)
  const [sharingError, setSharingError] = useState('')
  const [stopFailed, setStopFailed] = useState(false)
  useEffect(() => {
    const refresh = () => setSharing(readSharing())
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [readUsageSharing])
  const changeSharing = enabled => {
    let persisted = false
    try { persisted = setUsageSharing(enabled) === true } catch { /* safe fallback reported below */ }
    const current = readSharing()
    setSharing(current)
    setStopFailed(!enabled && (!persisted || current))
    setSharingError(persisted && current === enabled ? '' : enabled ? '未能开启发送，请重试。' : '未能保存停止发送的设置，请重试。')
  }
  const send = async event => {
    event.preventDefault()
    if (running.current || !feedbackPayload({ message })) return
    running.current = true
    setBusy(true)
    setStatus('')
    try {
      const result = await submit({ message })
      if (result === 'sent') {
        setMessage('')
        setStatus('sent')
      } else {
        setStatus('failed')
      }
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return (
    <>
      <section className="group">
        <form className="card stack feedback-form" onSubmit={send}>
          <textarea className="input" aria-label="有什么想改的？" rows={4}
            style={{ minHeight: 104, maxHeight: 240, overflowY: 'auto' }} maxLength={1000}
            value={message} placeholder="有什么想改的？" disabled={busy}
            onChange={event => { if (!running.current) { setMessage(event.target.value); setStatus('') } }} />
          <p className="t-sub">仅发给维护者，不附训练记录。请勿填写私人信息。</p>
          <button type="submit" className="btn btn-primary" disabled={busy || !feedbackPayload({ message })}>{busy ? '发送中…' : '发送'}</button>
          {status === 'sent' && <p className="t-sub" role="status">反馈已提交，谢谢！</p>}
          {status === 'failed' && <p className="error" role="alert">暂未确认提交成功，内容已保留，可以重试。</p>}
        </form>
      </section>
      <section className="group">
        <div className="card stack experience-sharing-card">
          <div className="experience-toggle-row">
            <h3 className="t-head">帮助改进体验</h3>
            <button type="button" className="experience-toggle" role="switch" aria-label="帮助改进体验"
              aria-describedby="experience-sharing-notice" aria-checked={sharing}
              disabled={stopFailed || (!sharing && !noticeSeen)}
              onClick={() => changeSharing(!sharing)}><span aria-hidden="true" /></button>
          </div>
          <UsageNotice id="experience-sharing-notice" active={noticeActive} onShown={() => {
            setNoticeSeen(true)
            try { markUsageNoticeShown?.() } catch { /* local use unaffected */ }
            setSharing(readSharing())
          }} />
          <details className="experience-details">
            <summary className="t-sub">详情</summary>
            <p className="t-sub">统计不区分训练人，人数少时不能保证绝对匿名。关闭后不再发送，已发送的汇总不会自动撤回。</p>
          </details>
          {sharingError && <p className="error" role="alert">{sharingError}</p>}
          {stopFailed && <button type="button" className="text-btn" onClick={() => changeSharing(false)}>再次停止发送</button>}
        </div>
      </section>
    </>
  )
}
