import { useEffect, useRef, useState } from 'react'

import ChipGroup from './ChipGroup.jsx'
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
  const [category, setCategory] = useState('other')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const running = useRef(false)
  const [submit] = useState(() => createFeedbackSubmitter(sendFeedback))
  const readSharing = () => {
    try { return readUsageSharing() === true } catch { return false }
  }
  const [sharing, setSharing] = useState(readSharing)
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
    if (running.current || !feedbackPayload({ category, message })) return
    running.current = true
    setBusy(true)
    setStatus('')
    try {
      const result = await submit({ category, message })
      if (result === 'sent') {
        setMessage('')
        setCategory('other')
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
      <section className="group stack">
        <form className="card stack" onSubmit={send}>
          <h3 className="t-head">告诉我们你的建议</h3>
          <p className="t-sub">仅发送给软件维护者，不会自动附带训练记录。不要填写训练详情、姓名或其他私人信息。</p>
          <fieldset disabled={busy} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
            <ChipGroup label="反馈类型（可选）" variant="segmented" value={category} onPick={value => { if (!running.current) { setCategory(value); setStatus('') } }} items={categories} />
            <label className="field">
              <span>想告诉我们什么？</span>
              <textarea className="input" rows={4} style={{ minHeight: 104, maxHeight: 240, overflowY: 'auto' }} maxLength={1000} value={message}
                placeholder="例如：记录重量时想更方便地……"
                onChange={event => { if (!running.current) { setMessage(event.target.value); setStatus('') } }} />
            </label>
            <p className="t-cap" style={{ textAlign: 'right' }}>{message.length}/1000</p>
          </fieldset>
          <button type="submit" className="btn btn-primary" disabled={busy || !feedbackPayload({ category, message })}>{busy ? '正在提交…' : '提交反馈'}</button>
          {status === 'sent' && <p className="t-sub" role="status">反馈已提交，谢谢！</p>}
          {status === 'failed' && <p className="error" role="alert">暂未确认提交成功，内容已保留，可以重试。</p>}
        </form>
      </section>
      <section className="group stack">
        <h3 className="t-sub group-title">应用体验统计</h3>
        <UsageNotice active={noticeActive} onShown={() => {
          try { markUsageNoticeShown?.() } catch { /* local use unaffected */ }
          setSharing(readSharing())
        }} />
        <p className="t-sub">统计不区分训练人；使用人数少时不能保证绝对匿名。关闭后不再发送，已发送的汇总不会自动撤回。</p>
        <p className="t-sub" role="status">{sharing ? '应用体验统计：已开启' : '应用体验统计：已关闭'}</p>
        <button type="button" className="btn btn-ghost" onClick={() => changeSharing(stopFailed ? false : !sharing)}>{stopFailed ? '再次停止发送' : sharing ? '停止发送' : '开启发送'}</button>
        {sharingError && <p className="error" role="alert">{sharingError}</p>}
      </section>
    </>
  )
}
