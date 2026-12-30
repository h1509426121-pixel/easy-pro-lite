import { useRef, useState } from 'react'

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

// Full information is available on demand, without starting data collection.
export function ExperiencePrivacy() {
  return <div className="stack">
    <p className="t-sub">反馈及每周统计仅给维护者，不附训练、昵称和身体数据；统计含使用次数、耗时和报错，不区分训练人。</p>
    <p className="t-sub">人数少时可能被识别，关闭后不再发送，已发不撤回；反馈请勿填隐私。</p>
  </div>
}

export default function ExperiencePanel({ sendFeedback }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const running = useRef(false)
  const [submit] = useState(() => createFeedbackSubmitter(sendFeedback))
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
    <section className="group">
      <form className="card stack feedback-form" onSubmit={send}>
        <textarea className="input" aria-label="有什么想改的？" rows={4}
          style={{ minHeight: 94, maxHeight: 240, overflowY: 'auto' }} maxLength={1000}
          value={message} placeholder="有什么想改的？" disabled={busy}
          onChange={event => { if (!running.current) { setMessage(event.target.value); setStatus('') } }} />
        <button type="submit" className="btn btn-primary" disabled={busy || !feedbackPayload({ message })}>{busy ? '发送中…' : '发送反馈'}</button>
        {status === 'sent' && <p className="t-sub" role="status">反馈已提交，谢谢！</p>}
        {status === 'failed' && <p className="error" role="alert">暂未确认提交成功，内容已保留，可以重试。</p>}
      </form>
    </section>
  )
}
