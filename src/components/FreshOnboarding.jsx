import { useEffect, useRef, useState } from 'react'
import { nicknameError, previewFreshBackup } from '../core/freshOnboarding.js'
import { markUsageNoticeShown } from '../core/experienceMetrics.js'
import UsageNotice from './UsageNotice.jsx'

export default function FreshOnboarding({ onSubmit, onRestore }) {
  const [nickname, setNickname] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [planning, setPlanning] = useState(false)
  const [preview, setPreview] = useState(null)
  const readEpoch = useRef(0)
  const saving = useRef(false)
  const ready = useRef(false)
  const composing = useRef(false)
  const noticeSeen = useRef(false)
  const welcome = useRef(null)
  const initializeUsage = () => {
    if (noticeSeen.current) { try { markUsageNoticeShown() } catch { /* training remains available */ } }
  }
  useEffect(() => {
    if (!ready.current) {
      ready.current = true
      window.EasyProShell?.markReady?.()
    }
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    const sync = () => { document.documentElement.dataset.theme = media?.matches ? 'dark' : 'light' }
    sync()
    media?.addEventListener?.('change', sync)
    return () => media?.removeEventListener?.('change', sync)
  }, [])
  useEffect(() => () => { readEpoch.current++ }, [])
  // Android WebView and mobile Safari may resize only the visual viewport
  // when the keyboard opens. A fluid layout follows it; no fixed overlay,
  // focus stealing, forced scroll, or scaling during a pinch gesture.
  useEffect(() => {
    const node = welcome.current
    if (!node || planning || restoring) return
    const viewport = window.visualViewport
    const resize = () => {
      if (viewport && Math.abs(viewport.scale - 1) < 0.01 && viewport.height > 0) {
        node.style.setProperty('--welcome-view-height', `${viewport.height}px`)
      } else node.style.removeProperty('--welcome-view-height')
    }
    resize()
    viewport?.addEventListener?.('resize', resize)
    window.addEventListener('resize', resize)
    return () => {
      viewport?.removeEventListener?.('resize', resize)
      window.removeEventListener('resize', resize)
      node.style.removeProperty('--welcome-view-height')
    }
  }, [planning, restoring])
  const start = event => {
    event.preventDefault()
    if (saving.current || composing.current) return
    const invalid = nicknameError(nickname)
    if (invalid) { setError(invalid); return }
    setError('')
    setPlanning(true)
  }
  const finishNickname = intent => {
    if (saving.current || !planning) return
    const invalid = nicknameError(nickname)
    if (invalid) { setError(invalid); return }
    saving.current = true
    setBusy(true)
    try {
      onSubmit(nickname,intent)
      initializeUsage()
    } catch (err) {
      saving.current = false
      setBusy(false)
      setError(err?.message || '昵称未能保存，请重试')
    }
  }
  const switchRestore = value => {
    if (saving.current) return
    readEpoch.current++
    setPreview(null)
    setError('')
    setRestoring(value)
    setPlanning(!value)
  }
  const readBackup = async event => {
    if (saving.current) return
    const file = event.target.files?.[0]
    event.target.value = ''
    const epoch = ++readEpoch.current
    setPreview(null)
    setError('')
    if (!file) return
    if (file.size > 20 * 1024 * 1024) { setError('请选择不超过 20 MB 的训练备份。'); return }
    try {
      const text=await file.text()
      if (epoch !== readEpoch.current) return
      const summary=previewFreshBackup(text)
      setPreview({epoch,text,summary,name:file.name})
    } catch(err) {
      if (epoch === readEpoch.current) setError(err?.message || '无法读取此备份')
    }
  }
  const confirmRestore = () => {
    if (saving.current || !preview || preview.epoch !== readEpoch.current) return
    saving.current = true
    setBusy(true)
    try { onRestore(preview.text); initializeUsage() }
    catch(err) {
      saving.current=false
      setBusy(false)
      setError(err?.message || '恢复未完成，请重试')
    }
  }
  if (!planning && !restoring) return <main ref={welcome} className="welcome-screen">
    <div className="welcome-brand" aria-label="Easy Pro">Easy Pro</div>
    <form className="welcome-form" onSubmit={start} noValidate>
      <h1 className="t-title">怎么称呼你？</h1>
      <input className="input" name="nickname" aria-label="昵称" autoComplete="nickname" enterKeyHint="go"
        placeholder="输入昵称" value={nickname}
        disabled={busy} aria-invalid={Boolean(error)} aria-describedby={error ? 'nickname-error' : undefined}
        onCompositionStart={()=>{composing.current=true}}
        onCompositionEnd={()=>{composing.current=false}}
        onChange={event=>{setNickname(event.target.value);setError('')}} />
      {error&&<p id="nickname-error" role="alert" className="t-sub" style={{ color: 'var(--danger)' }}>{error}</p>}
      <button type="submit" disabled={busy} className="btn btn-primary btn-lg block">开始使用</button>
    </form>
  </main>
  // Recovery and transparent usage reporting remain available before the
  // first profile is written, on the already-existing plan-choice step.
  return <main className="page-inner stack"
    style={{ maxWidth: 480, margin: 'clamp(16px, 8vh, 64px) auto 0', paddingTop: 'var(--safe-top)', paddingBottom: 'max(24px, var(--safe-bottom))' }}>
    <div className="stack">
      <span className="t-sub">Easy Pro</span>
      <h1 className="t-title">{restoring?'恢复本机备份':'建立你的训练计划？'}</h1>
      <p className="t-sub">{restoring?'选择以前导出的训练 JSON 备份，仅恢复到本机。':'可以选用现成计划或自己制定；也可以不设计划，直接自由记录。'}</p>
    </div>
    <UsageNotice onShown={() => { noticeSeen.current = true }} />
    {!restoring ? <section className="stack">
      {error&&<p role="alert" className="t-sub" style={{color:'var(--danger)'}}>{error}</p>}
      <button type="button" className="btn btn-primary btn-lg block" disabled={busy} onClick={()=>finishNickname('choose')}>{busy?'正在保存…':'建立训练计划'}</button>
      <button type="button" className="btn btn-ghost btn-lg block" disabled={busy} onClick={()=>finishNickname('skip')}>暂时跳过</button>
      {onRestore&&<button type="button" className="text-btn" disabled={busy} onClick={()=>switchRestore(true)}>恢复已有记录</button>}
      <button type="button" className="text-btn" disabled={busy} onClick={()=>{setPlanning(false);setError('')}}>返回修改昵称</button>
    </section> : <section className="stack">
      <label className="field">
        <span>训练备份文件（JSON）</span>
        <input className="input" type="file" accept=".json,application/json" disabled={busy} onChange={readBackup}/>
      </label>
      {preview&&<div className="card stack" aria-live="polite">
        <p className="t-head" style={{overflowWrap:'anywhere'}}>{preview.name}</p>
        <p className="t-sub">共 {preview.summary.profiles.length} 位训练人、{preview.summary.sets} 组记录、{preview.summary.movements} 个自定义动作。</p>
        <p className="t-sub" style={{overflowWrap:'anywhere'}}>{preview.summary.profiles.slice(0,3).map(p=>p.name).join('、')}{preview.summary.profiles.length>3?' 等':''}</p>
        <p className="t-sub">不会自动开启云同步。</p>
        <button type="button" className="btn btn-primary btn-lg block" disabled={busy} onClick={confirmRestore}>{busy?'正在恢复…':'确认恢复备份'}</button>
      </div>}
      {error&&<p role="alert" className="t-sub" style={{color:'var(--danger)'}}>{error}</p>}
      <button type="button" className="text-btn" disabled={busy} onClick={()=>switchRestore(false)}>返回训练计划选择</button>
    </section>}
  </main>
}
