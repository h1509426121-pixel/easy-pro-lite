import FilePickerLabel from './FilePickerLabel.jsx'
import { useEffect, useRef, useState } from 'react'
import { nicknameError, previewFreshBackup } from '../core/freshOnboarding.js'
import Icon from './Icon.jsx'
import { normalizeAccountName } from '../core/accountName.js'

export function TrainingModeChoice({ screenRef, busy = false, error = '', onBack, onRestore, onChoose, onSkip, backLabel = '返回修改昵称' }) {
  return <main ref={screenRef} className="welcome-screen welcome-plan">
    <nav className="welcome-plan-nav" aria-label="建档导航">
      <button className="welcome-back" type="button" aria-label={backLabel} disabled={busy} onClick={onBack}><Icon name="back" size={22}/></button>
      {onRestore && <button className="welcome-restore" type="button" disabled={busy} onClick={onRestore}>恢复已有记录</button>}
    </nav>
    <div className="welcome-brand" aria-label="Easy Pro">Easy Pro</div>
    <section className="welcome-form" aria-labelledby="training-mode-title">
      <h1 id="training-mode-title" className="t-title">如何开始训练？</h1>
      {error && <p role="alert" className="t-sub" style={{color:'var(--danger)'}}>{error}</p>}
      <button type="button" className="welcome-choice welcome-choice-primary" aria-label="建立训练计划" aria-describedby="choose-detail" disabled={busy} onClick={onChoose}>
        <span className="welcome-choice-copy"><strong>{busy?'正在保存…':'建立训练计划'}</strong><span id="choose-detail">选现成计划或自己安排</span></span>
        <Icon name="chevron" size={22}/>
      </button>
      <button type="button" className="welcome-choice" aria-label="自由训练" aria-describedby="free-detail" disabled={busy} onClick={onSkip}>
        <span className="welcome-choice-copy"><strong>自由训练</strong><span id="free-detail">直接记录，之后再建计划</span></span>
        <Icon name="chevron" size={22}/>
      </button>
    </section>
  </main>
}

/** Recovery codes are issued by the operator after private verification.
 * The app does not request a code, or transmit reset credentials as feedback. */
export function RecoveryInstructions({settingsAvailable=false}){
  return <div className="t-sub stack" aria-label="怎样找回密码">
    <p>{settingsAvailable?'在「反馈建议」或「帮助与反馈」填写账号名，申请重置码。':'私下联系发给你 Easy Pro 的朋友，请他帮忙联系维护者。'}</p>
    <p>核实身份后，重置码 15 分钟内有效。不要在反馈中填写密码或重置码。</p>
  </div>
}

export default function FreshOnboarding({ onSubmit, onRestore, onRegister, onLogin, initialLogin = false, defaultAccountName, onResetPassword, trialSignup=false, onCancel, settingsAuth=false, localArchiveOnly=false, usernameMode=true, onAuthTitle, onAuthBusy }) {
  // An account submission is not a nickname and must never fall back to local creation.
  const accountMode = typeof onRegister === 'function' || typeof onLogin === 'function'
  const startInLogin = typeof onLogin === 'function' && (initialLogin === true || typeof onRegister !== 'function')
  const [login, setLogin] = useState(startInLogin)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [resetCode, setResetCode] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const [nickname, setNickname] = useState(() => startInLogin ? normalizeAccountName(defaultAccountName) || '' : '')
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
    if (settingsAuth) return
    if (!ready.current) {
      ready.current = true
      window.EasyProShell?.markReady?.()
    }
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    const sync = () => { document.documentElement.dataset.theme = media?.matches ? 'dark' : 'light' }
    sync()
    media?.addEventListener?.('change', sync)
    return () => media?.removeEventListener?.('change', sync)
  }, [settingsAuth])
  useEffect(() => () => { readEpoch.current++ }, [])
  useEffect(() => { if (settingsAuth) onAuthTitle?.(resetting?'重置密码':login?'登录账号':'注册账号') }, [settingsAuth, resetting, login, onAuthTitle])
  // Android WebView and mobile Safari may resize only the visual viewport
  // when the keyboard opens. A fluid layout follows it; no fixed overlay,
  // focus stealing, forced scroll, or scaling during a pinch gesture.
  useEffect(() => {
    if (settingsAuth) return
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
  }, [planning, restoring, resetting, settingsAuth])
  const start = event => {
    event.preventDefault()
    if (saving.current || composing.current) return
    if (accountMode) {
      setSuccessMessage('')
      if (login) {
        if (!nickname.trim()) { setError('请输入账号名'); return }
        if (!password) { setError('请输入密码'); return }
        if (typeof onLogin !== 'function') { setError('登录暂不可用，请稍后重试'); return }
        void authenticate(() => onLogin(nickname.trim(), password), '登录未完成，请重试')
        return
      }
      const name = usernameMode ? normalizeAccountName(nickname) : (/^\d{11}$/.test(nickname.trim()) ? nickname.trim() : '')
      if (!name) { setError(usernameMode?'账号名需 2–20 个汉字或字母，可加数字':'请输入 11 位数字账号'); return }
      if (Array.from(password).length < 8) { setError('密码至少 8 位'); return }
      setNickname(name)
      setError('')
      setShowPassword(false)
      if(trialSignup||settingsAuth){void authenticate(()=>onRegister(name,password),'账号未能创建，请重试');return}
      setPlanning(true)
      return
    }
    const invalid = nicknameError(nickname)
    if (invalid) { setError(invalid); return }
    setError('')
    setPlanning(true)
  }
  // Only the host can establish/restore a verified account. The credential is
  // kept in memory during these two screens and discarded on success or exit.
  const authenticate = async (action, fallback, returnToCredentials = false) => {
    if (saving.current) return
    saving.current = true
    onAuthBusy?.(true)
    setBusy(true)
    setError('')
    try {
      await action()
      setPassword('')
      setShowPassword(false)
      setPlanning(false)
    } catch (err) {
      // Never keep a failed submission's password in the input or expose it in
      // a diagnostic message returned by a transport.
      const message = typeof err?.message === 'string' && err.message ? err.message : fallback
      setError(password && message.includes(password) ? fallback : message)
      setPassword('')
      setShowPassword(false)
      if (returnToCredentials) setPlanning(false)
    } finally {
      saving.current = false
      onAuthBusy?.(false)
      setBusy(false)
    }
  }
  const openPasswordReset = next => {
    if (saving.current || (next && typeof onResetPassword !== 'function')) return
    setResetting(next)
    setResetCode('')
    setPassword('')
    setShowPassword(false)
    setError('')
    setSuccessMessage('')
  }
  const resetPassword = async event => {
    event.preventDefault()
    if (saving.current || composing.current || !resetting || typeof onResetPassword !== 'function') return
    const name = normalizeAccountName(nickname)
    if (!name) { setError('请输入有效的账号名'); return }
    const code = resetCode.trim()
    if (!/^r4\.[0-9a-f]{64}$/i.test(code)) { setError('请输入有效的重置码'); return }
    if (Array.from(password).length < 8 || new TextEncoder().encode(password).length > 72) {
      setError('请设置 8 位以上且不超过 72 字节的密码')
      return
    }
    saving.current = true
    onAuthBusy?.(true)
    setBusy(true)
    setError('')
    try {
      await onResetPassword(name, code, password)
      setNickname(name)
      setResetting(false)
      setLogin(true)
      setSuccessMessage('密码已重置，请登录。')
    } catch (err) {
      const message = typeof err?.message === 'string' && err.message ? err.message : '重置未完成，请重试'
      setError(message.includes(code) || message.includes(password) ? '重置未完成，请重试' : message)
    } finally {
      // Never retain a consumed code or submitted secret on either result.
      setResetCode('')
      setPassword('')
      setShowPassword(false)
      saving.current = false
      onAuthBusy?.(false)
      setBusy(false)
    }
  }
  const switchAccountMode = next => {
    if (saving.current) return
    setLogin(next)
    setSuccessMessage('')
    setPassword('')
    setShowPassword(false)
    setError('')
  }
  const finishNickname = intent => {
    if (saving.current || !planning) return
    if (accountMode) {
      const name = normalizeAccountName(nickname)
      if (!name || Array.from(password).length < 8 || typeof onRegister !== 'function') {
        setPlanning(false)
        setError('请检查账号名和密码')
        return
      }
      void authenticate(() => onRegister(name, password, intent), '账号未能创建，请重试', true)
      return
    }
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
    // Restore always starts on the welcome/credential screen, not after
    // choosing a training mode. Returning preserves the draft nickname only.
    setPlanning(false)
    if (accountMode) {
      setPassword('')
      setShowPassword(false)
    }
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
  const confirmRestore = async () => {
    if (saving.current || !preview || preview.epoch !== readEpoch.current) return
    saving.current = true
    setBusy(true)
    try { await onRestore(preview.text) }
    catch(err) {
      saving.current=false
      setBusy(false)
      setError(err?.message || '恢复未完成，请重试')
    }
  }
  // Settings uses the exact same credential, validation and reset handlers as
  // onboarding; the enclosing drawer owns navigation and theme.
  if (settingsAuth && accountMode) return <form className="card stack settings-auth-form" onSubmit={resetting?resetPassword:start} noValidate data-editing={busy?'true':undefined}>
    {resetting&&<RecoveryInstructions settingsAvailable/>}
    {!resetting&&localArchiveOnly&&<p className="t-sub">本机旧记录不会自动转入账号，退出登录后仍可使用。</p>}
    <input className="input" name="username" aria-label="账号名" autoComplete="username" enterKeyHint="next" autoCapitalize="none" spellCheck={false}
      placeholder={usernameMode?'输入账号名':'11位数字账号'} value={nickname} inputMode={!usernameMode?'numeric':undefined} disabled={busy}
      onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}} onChange={event=>{setNickname(event.target.value);setError('')}}/>
    {resetting&&<input className="input" name="reset-code" type="password" aria-label="重置码" autoComplete="off" placeholder="输入重置码" value={resetCode} disabled={busy} onChange={event=>{setResetCode(event.target.value);setError('')}}/>}
    <div className="welcome-password settings-auth-password">
      <input className="input" name="password" aria-label={resetting?'新密码':'密码'} type={showPassword?'text':'password'} autoComplete={login&&!resetting?'current-password':'new-password'} enterKeyHint="go"
        placeholder={resetting?'设置新密码（至少 8 位）':login?'输入密码':'设置密码（至少 8 位）'} value={password} disabled={busy} onChange={event=>{setPassword(event.target.value);setError('')}}/>
      <button type="button" className="text-btn" disabled={busy} aria-label={showPassword?'隐藏密码':'显示密码'} onClick={()=>setShowPassword(v=>!v)}>{showPassword?'隐藏':'显示'}</button>
    </div>
    {successMessage&&<p role="status" className="t-sub">{successMessage}</p>}
    {error&&<p role="alert" className="error">{error}</p>}
    <button className="btn btn-primary" type="submit" disabled={busy||!nickname.trim()||!password||(resetting?!resetCode.trim():login?!onLogin:!onRegister||!(usernameMode?normalizeAccountName(nickname):/^\d{11}$/.test(nickname.trim()))||Array.from(password).length<8)}>{busy?'请稍候…':resetting?'重置密码':login?'登录':'注册'}</button>
    <div className="settings-auth-links">
      {resetting?<button type="button" className="text-btn" disabled={busy} onClick={()=>openPasswordReset(false)}>返回登录</button>:<>
        {login&&onRegister&&<button type="button" className="text-btn" disabled={busy} onClick={()=>switchAccountMode(false)}>没有账号？注册</button>}
        {!login&&onLogin&&<button type="button" className="text-btn" disabled={busy} onClick={()=>switchAccountMode(true)}>已有账号？登录</button>}
        {login&&typeof onResetPassword==='function'&&<button type="button" className="text-btn" disabled={busy} onClick={()=>openPasswordReset(true)}>忘记密码？</button>}
      </>}
    </div>
  </form>
  if (!planning && !restoring && accountMode && resetting) return <main ref={welcome} className="welcome-screen welcome-account welcome-reset">
    <div className="welcome-brand" aria-label="Easy Pro">Easy Pro</div>
    <form className="welcome-form" onSubmit={resetPassword} noValidate>
      <h1 className="t-title">重置密码</h1>
      <RecoveryInstructions/>
      <input className="input" name="username" aria-label="账号名" autoComplete="username" enterKeyHint="next"
        autoCapitalize="none" spellCheck={false} placeholder="输入账号名" value={nickname} disabled={busy}
        onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}
        onChange={event=>{setNickname(event.target.value);setError('')}}/>
      <input className="input" type="password" name="reset-code" autoComplete="off" aria-label="重置码" placeholder="输入重置码"
        value={resetCode} disabled={busy} onChange={event=>{setResetCode(event.target.value);setError('')}}/>
      <div className="welcome-password">
        <input className="input" type={showPassword?'text':'password'} name="new-password" aria-label="新密码" autoComplete="new-password"
          placeholder="设置新密码（至少 8 位）" value={password} disabled={busy}
          onChange={event=>{setPassword(event.target.value);setError('')}}/>
        <button type="button" className="text-btn" disabled={busy} aria-label={showPassword?'隐藏密码':'显示密码'} onClick={()=>setShowPassword(value=>!value)}>{showPassword?'隐藏':'显示'}</button>
      </div>
      {error && <p role="alert" className="t-sub" style={{color:'var(--danger)'}}>{error}</p>}
      <button type="submit" disabled={busy} className="btn btn-primary btn-lg block">{busy?'请稍候…':'重置密码'}</button>
      <button type="button" className="text-btn welcome-account-switch" disabled={busy} onClick={()=>openPasswordReset(false)}>返回登录</button>
    </form>
  </main>
  if (!planning && !restoring && accountMode) return <main ref={welcome} className={trialSignup?"welcome-screen welcome-account trial-auth-screen":"welcome-screen welcome-account"}>
    {trialSignup?<header className="trial-auth-nav">{onCancel&&<button type="button" className="icon-btn" aria-label="返回" disabled={busy} onClick={onCancel}><Icon name="back" size={22}/></button>}<h1 className="t-head">{login?'登录账号':'注册账号'}</h1>{onCancel&&(login?<button type="button" className="icon-btn" aria-label="关闭" disabled={busy} onClick={onCancel}><Icon name="close" size={20}/></button>:<button type="button" className="text-btn trial-auth-skip" disabled={busy} onClick={onCancel}>暂时跳过</button>)}</header>:<div className="welcome-brand" aria-label="Easy Pro">Easy Pro</div>}
    {onRestore && <button type="button" className="welcome-file" disabled={busy} onClick={()=>switchRestore(true)}>恢复已有记录</button>}
    <form className="welcome-form" onSubmit={start} noValidate>
      {!trialSignup&&<h1 className="t-title">{login ? '登录账号' : '创建你的账号'}</h1>}
      {trialSignup?<div className="trial-auth-fields"><div className="trial-auth-row"><label htmlFor="trial-auth-username">账号名</label><input className="input" id="trial-auth-username" name="username" aria-label="账号名" autoComplete="username" enterKeyHint="next"
        autoCapitalize="none" spellCheck={false} placeholder="输入账号名" value={nickname}
        disabled={busy} aria-describedby={error ? 'account-error' : undefined}
        onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}
        onChange={event=>{setNickname(event.target.value);setError('')}}/></div><div className="trial-auth-row"><label htmlFor="trial-auth-password">密码</label><div className="welcome-password">
        <input className="input" type={showPassword ? 'text' : 'password'} id="trial-auth-password" name="password" aria-label="密码"
          autoComplete={login ? 'current-password' : 'new-password'} enterKeyHint="go" placeholder={login ? '输入密码' : '至少 8 位'}
          value={password} disabled={busy} onChange={event=>{setPassword(event.target.value);setError('')}}/>
        <button type="button" className="text-btn" disabled={busy} aria-label={showPassword ? '隐藏密码' : '显示密码'} onClick={()=>setShowPassword(value=>!value)}>{showPassword ? '隐藏' : '显示'}</button>
      </div></div></div>:<>      <input className="input" name="username" aria-label="账号名" autoComplete="username" enterKeyHint="next"
        autoCapitalize="none" spellCheck={false} placeholder="输入账号名" value={nickname}
        disabled={busy} aria-describedby={error ? 'account-error' : undefined}
        onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}
        onChange={event=>{setNickname(event.target.value);setError('')}}/>
      <div className="welcome-password">
        <input className="input" type={showPassword ? 'text' : 'password'} name="password" aria-label="密码"
          autoComplete={login ? 'current-password' : 'new-password'} enterKeyHint="go" placeholder={login ? '输入密码' : '设置密码（至少 8 位）'}
          value={password} disabled={busy} onChange={event=>{setPassword(event.target.value);setError('')}}/>
        <button type="button" className="text-btn" disabled={busy} aria-label={showPassword ? '隐藏密码' : '显示密码'} onClick={()=>setShowPassword(value=>!value)}>{showPassword ? '隐藏' : '显示'}</button>
      </div>
</>}
      {successMessage && <p role="status" className="t-sub">{successMessage}</p>}
      {error && <p id="account-error" role="alert" className="t-sub" style={{color:'var(--danger)'}}>{error}</p>}
      <button type="submit" disabled={busy || (login ? !onLogin : !onRegister)} className="btn btn-primary btn-lg block">{busy ? '请稍候…' : login ? '登录' : trialSignup?'注册':'开始使用'}</button>
      {login && typeof onResetPassword === 'function' && <button type="button" className="text-btn welcome-account-switch" disabled={busy} onClick={()=>openPasswordReset(true)}>忘记密码？</button>}
      {!login && onLogin && <button type="button" className="text-btn welcome-account-switch" disabled={busy} onClick={()=>switchAccountMode(true)}>已有账号？登录</button>}
      {login && onRegister && <button type="button" className="text-btn welcome-account-switch" disabled={busy} onClick={()=>switchAccountMode(false)}>{trialSignup?'没有账号？注册':'没有账号？开始使用'}</button>}
      {trialSignup&&login&&<p className="t-sub welcome-sync-note">本机记录保留，不与已有账号合并。</p>}
      {!trialSignup&&<p className="t-sub welcome-sync-note">训练记录联网后自动同步</p>}
    </form>
  </main>
  if (!planning && !restoring) return <main ref={welcome} className="welcome-screen welcome-first">
    <div className="welcome-brand" aria-label="Easy Pro">Easy Pro</div>
    {onRestore && <button type="button" className="welcome-file" disabled={busy} onClick={()=>switchRestore(true)}>恢复已有记录</button>}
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
    backLabel={accountMode?'返回修改账号名':'返回修改昵称'} onBack={()=>{setPlanning(false);setError('')}}
    onChoose={()=>finishNickname('choose')} onSkip={()=>finishNickname('skip')}/>
  return <main className="page-inner stack"
    style={{ maxWidth: 480, margin: 'clamp(16px, 8vh, 64px) auto 0', paddingTop: 'var(--safe-top)', paddingBottom: 'max(24px, var(--safe-bottom))' }}>
    <div className="stack">
      <h1 className="t-title">恢复本机备份</h1>
      <p className="t-sub">仅恢复到本机，不会自动开启云同步。</p>
    </div>
    <section className="stack">
      <FilePickerLabel className="btn btn-ghost file-btn restore-file-choice">
        <span>{preview?'重选备份文件':'选择备份文件'}</span>
        <input type="file" aria-label="训练备份文件（JSON）" accept=".json,application/json" disabled={busy} onChange={readBackup}/>
      </FilePickerLabel>
      {preview&&<div className="card stack" aria-live="polite">
        <p className="t-head">{preview.summary.profiles.length} 位训练人 · {preview.summary.sets} 组</p>
        <p className="t-sub" style={{overflowWrap:'anywhere'}}>{preview.summary.profiles.map(p=>p.name).join('、')}{preview.summary.movements>0&&` · ${preview.summary.movements} 个自定义动作`}</p>
        <details className="more"><summary>查看文件名<Icon name="chevronDown" size={14}/></summary><p className="t-sub" style={{overflowWrap:'anywhere'}}>{preview.name}</p></details>
        <button type="button" className="btn btn-primary btn-lg block" disabled={busy} onClick={confirmRestore}>{busy?'正在恢复…':'确认恢复备份'}</button>
      </div>}
      {error&&<p role="alert" className="t-sub" style={{color:'var(--danger)'}}>{error}</p>}
      <button type="button" className="text-btn" disabled={busy} onClick={()=>switchRestore(false)}>{accountMode?'返回账号页面':'返回欢迎页'}</button>
    </section>
  </main>
}
