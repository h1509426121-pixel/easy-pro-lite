import { useEffect, useRef, useState } from 'react'
import { nicknameError, previewFreshBackup } from '../core/freshOnboarding.js'
import Icon from './Icon.jsx'

export function TrainingModeChoice({ screenRef, busy = false, error = '', onBack, onRestore, onChoose, onSkip }) {
  return <main ref={screenRef} className="welcome-screen welcome-plan">
    <nav className="welcome-plan-nav" aria-label="建档导航">
      <button className="welcome-back" type="button" aria-label="返回修改昵称" disabled={busy} onClick={onBack}><Icon name="back" size={22}/></button>
      {onRestore && <button className="welcome-restore" type="button" disabled={busy} onClick={onRestore}>恢复已有记录</button>}
    </nav>
    <div className="welcome-brand" aria-label="Easy Pro">Easy Pro</div>
    <section className="welcome-form" aria-labelledby="training-mode-title">
      <h1 id="training-mode-title" className="t-title">如何开始训练？</h1>
      {error && <p role="alert" className="t-sub" style={{color:'var(--danger)'}}>{error}</p>}
      <button type="button" className="welcome-choice welcome-choice-primary" aria-label="建立训练计划" aria-describedby="choose-detail" disabled={busy} onClick={onChoose}>
        <span className="welcome-choice-copy"><strong>{busy?'正在保存…':'建立训练计划'}</strong><span id="choose-detail">选用模板或自己制定</span></span>
        <Icon name="chevron" size={22}/>
      </button>
      <button type="button" className="welcome-choice" aria-label="自由训练" aria-describedby="free-detail" disabled={busy} onClick={onSkip}>
        <span className="welcome-choice-copy"><strong>自由训练</strong><span id="free-detail">直接记录，之后再建计划</span></span>
        <Icon name="chevron" size={22}/>
      </button>
    </section>
  </main>
}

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
  const welcome = useRef(null)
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
    if (!node || restoring) return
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
    try { onRestore(preview.text) }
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
  // No report initialization in onboarding. The existing settings notice
  // enables reporting only after disclosure is actually visible.
  if (!restoring) return <TrainingModeChoice screenRef={welcome} busy={busy} error={error}
    onBack={()=>{setPlanning(false);setError('')}} onRestore={onRestore ? ()=>switchRestore(true) : undefined}
    onChoose={()=>finishNickname('choose')} onSkip={()=>finishNickname('skip')}/>
  return <main className="page-inner stack"
    style={{ maxWidth: 480, margin: 'clamp(16px, 8vh, 64px) auto 0', paddingTop: 'var(--safe-top)', paddingBottom: 'max(24px, var(--safe-bottom))' }}>
    <div className="stack">
      <span className="t-sub">Easy Pro</span>
      <h1 className="t-title">恢复本机备份</h1>
      <p className="t-sub">选择以前导出的训练 JSON 备份，仅恢复到本机。</p>
    </div>
    <section className="stack">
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
    </section>
  </main>
}
