import { planTitle } from '../core/trainingTitle.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DAY_NAMES } from '../core/date.js'
import { gymModeFor } from '../core/equipment.js'
import { trainingMovementOptions } from '../core/movements.js'
import { activeScheme, schemesOf, targetSets } from '../core/plans.js'
import { applyUnifiedImport, parseUnifiedPlan } from '../core/planExchange.js'
import { useStore } from '../state/StoreContext.jsx'
import { uniqueSchemeName } from '../state/session.js'
import Icon from './Icon.jsx'
import { Sheet } from './Sheet.jsx'
import { showToast } from './toast.js'
import '../ux-plan-import.css'

/** One sheet for paste and file input. A preview is read-only until confirmed;
 * copy fallback is local only and never sends anything to a third party. */
export default function PlanImportSheet({ mode = 'auto', weekday = 1, scheme, profileId: pinnedProfileId, copyText = '', open, onClose, onImported }) {
  const { document, profile, device, commit, touch } = useStore()
  const gymMode = gymModeFor(device, profile)
  const [text, setText] = useState('')
  const [parsed, setParsed] = useState(null)
  const [previewText, setPreviewText] = useState('')
  const [manual, setManual] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copyExpanded, setCopyExpanded] = useState(false)
  const manualCopy = useRef(null)
  const previewContext = useRef(null)
  const input = useRef(null)
  const attempt = useRef(0)
  const saving = useRef(false)
  const live = useRef(true)
  const ownerMismatch=Boolean(pinnedProfileId&&pinnedProfileId!==profile.id)
  const options = useMemo(() => trainingMovementOptions(document.movements, { document }), [document])
  useEffect(() => {
    live.current = open !== false && !ownerMismatch
    if (!live.current) attempt.current++
    return () => { live.current = false; attempt.current++ }
  }, [open, profile.id, ownerMismatch])
  const title = mode === 'copy' ? '复制给 AI' : parsed ? '计划预览' : '导入计划'
  const parse = (value) => parseUnifiedPlan(value, { existingMovements: options, weekday, scope: mode === 'day' ? 'day' : 'auto', gymMode, document })
  const close = () => { attempt.current++; live.current = false; onClose() }
  const changeText = (value) => {
    setText(value)
    setParsed(null)
    setPreviewText('')
    setError('')
  }
  const preview = (value, fromFile = false) => {
    if(ownerMismatch||open===false)return
    const result = parse(value)
    if (result.error) {
      setManual(!fromFile)
      setError(result.error)
      setParsed(null)
      return
    }
    if (result.mode === 'day' && !scheme) {
      setManual(!fromFile)
      setError('请先建立一套计划，再导入单日计划')
      setParsed(null)
      return
    }
    setError('')
    previewContext.current = {
      profileId: profile.id, schemeId: scheme?.id,
      day: result.mode === 'day' ? schemesOf(document, profile.id).find(p => p.id === scheme?.id)?.days?.[result.weekday] : undefined,
    }
    setParsed(result)
    setPreviewText(value)
  }
  const paste = async () => {
    const ticket = ++attempt.current
    setBusy(true)
    try {
      const value = await navigator.clipboard.readText()
      if (!live.current || ticket !== attempt.current) return
      if (value?.trim()) { changeText(value); preview(value) }
      else { setManual(true); setError('剪贴板为空，请粘贴计划') }
    } catch {
      if (live.current && ticket === attempt.current) { setManual(true); setError('请手动粘贴计划') }
    } finally {
      if (live.current && ticket === attempt.current) setBusy(false)
    }
  }
  const file = async (event) => {
    const selected = event.target.files?.[0]
    event.target.value = ''
    if (!selected) return
    const ticket = ++attempt.current
    setBusy(true)
    try {
      if (selected.size > 1000000) throw Error('请选择小于 1 MB 的计划')
      const value = await selected.text()
      if (!live.current || ticket !== attempt.current) return
      const result = parse(value)
      if(result.error || (result.mode === 'day' && !scheme)) {
        setParsed(null); setManual(Boolean(text.trim()) || manual)
        setError(result.error || '请先建立一套计划，再导入单日计划')
        return
      }
      changeText(value)
      preview(value,true)
    } catch (e) {
      if (live.current && ticket === attempt.current) { setError(selected.size > 1000000 ? '请选择小于 1 MB 的计划' : '无法读取文件，请重新选择'); setParsed(null) }
    } finally {
      if (live.current && ticket === attempt.current) setBusy(false)
    }
  }
  const confirm = () => {
    if (!parsed || previewText !== text || open === false || ownerMismatch) return
    if (saving.current) return
    const current = parse(text)
    if (previewContext.current?.profileId !== profile.id || (parsed.mode === 'day' && (previewContext.current.schemeId !== scheme?.id || activeScheme(document,profile.id)?.id !== scheme?.id)) || JSON.stringify(current) !== JSON.stringify(parsed)) {
      setParsed(null)
      setManual(true)
      setError('档案或计划已更新，请重新预览')
      return
    }
    const result = applyUnifiedImport({ document, profileId: profile.id, parsed, schemeId: scheme?.id, expectedDay: previewContext.current.day })
    if (result.error) {
      setParsed(null); setManual(true); setError(result.error)
      return
    }
    saving.current = true
    if (!commit(result.document, { expectedDocument: document })) { saving.current = false; return }
    result.created.forEach(movement => touch('movement', movement.id))
    showToast(parsed.mode === 'week' ? '已启用新计划' : `已替换每${DAY_NAMES[parsed.weekday]}的计划`)
    onImported?.(parsed)
    close()
  }
  const days = parsed ? Object.entries(parsed.days).sort(([a],[b])=>Number(a)-Number(b)) : []
  const training = days.filter(([,day])=>!day.isFreeDay&&day.moves.length)
  const groups = day => day.moves.reduce((sum, move) => sum + (targetSets(move) || 0), 0)
  const newMoveCount = parsed?.newMoves.length || 0
  const showMoveName = move => (
    <span className="plan-preview-name">
      <span><span>{move.name}</span>{move.isNew && <small className="plan-preview-new">新增</small>}</span>
      {move.altName && <span className="t-cap">备选：{move.altName}{move.newAlternate && <small className="plan-preview-new">新增</small>}</span>}
    </span>
  )
  const confirmLabel = parsed?.mode === 'day' ? `替换${DAY_NAMES[parsed.weekday]}计划` : '启用计划'

  return (
    <Sheet open={open} onClose={close} label={title}>
      <header className="sheet-head">
        <h2 className="t-head">{title}</h2>
        <button type="button" className="icon-btn" onClick={close} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      {ownerMismatch?<div className="sheet-body"><p className="t-sub">训练人已切换，请重新打开。</p></div>:mode === 'copy' ? <div className="sheet-body stack">
        <p className="t-sub">自动复制失败，请手动复制。</p>
        <textarea ref={manualCopy} className="input readonly-preview plan-paste plan-manual-copy" rows={copyExpanded ? 12 : 4} aria-label="训练资料" readOnly value={copyText} />
        <div className="plan-copy-actions">
          <button type="button" className="btn btn-sm" onClick={() => { manualCopy.current?.focus(); manualCopy.current?.select() }}>全选</button>
          <button type="button" className="text-btn" aria-expanded={copyExpanded} onClick={() => setCopyExpanded(value => !value)}>{copyExpanded ? '收起全文' : '展开全文'}</button>
        </div>
      </div> : <>
      <input ref={input} hidden type="file" accept=".json,.txt,application/json,text/plain" onChange={file} />
      <div className="sheet-body stack">
        {!parsed && !manual && <ul className="list-group picker-list sheet-flat-list">
          <li><button type="button" className="list-row" disabled={busy} onClick={paste}>粘贴计划</button></li>
          <li><button type="button" className="list-row" disabled={busy} onClick={()=>input.current?.click()}>选择文件</button></li>
        </ul>}
        {!parsed && manual && <>
          <textarea className="input plan-paste" rows={5} value={text} placeholder="把计划粘贴到这里" aria-label="计划内容" onChange={(event) => changeText(event.target.value)} />
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>input.current?.click()}>选择文件</button>
        </>}
        {error && <p className="error" role="alert">{error}</p>}
        {busy && <p role="status" className="t-sub">正在读取…</p>}
        {parsed && previewText === text && (
          <div className="stack unified-plan-preview">
            <div>
              <h3 className="t-head">{parsed.mode === 'week' ? uniqueSchemeName(schemesOf(document, profile.id), parsed.name) : `${DAY_NAMES[parsed.weekday]} · ${planTitle(parsed.days[parsed.weekday])}`}</h3>
              <p className="t-sub">{parsed.mode === 'week' ? `${training.length} 天训练 · ${training.reduce((sum,[,d])=>sum+groups(d),0)} 组` : `${days[0][1].moves.length} 个动作 · ${groups(days[0][1])} 组`}</p>
              <p className="t-sub">{parsed.mode==='week'?'原有计划将保留':`仅替换${DAY_NAMES[parsed.weekday]}的训练安排`}</p>
            </div>
            {parsed.mode==='week' ? <ul className="list-group sheet-flat-list plan-preview-week">
              {days.map(([key, day]) => <li key={key} className="list-row list-row--passive">
                <span className="plan-preview-weekday">{DAY_NAMES[key]}</span><span className="list-main"><span>{day.isFreeDay ? '自由日' : planTitle(day)}</span>
                {!day.isFreeDay && <span className="t-sub">{day.moves.length} 个动作 · {groups(day)} 组</span>}</span>
              </li>)}
            </ul> : <ul className="list-group sheet-flat-list plan-preview-single">
              {days[0][1].moves.map(move=><li key={move.id||move.name} className="list-row list-row--passive"><span className="list-main">{showMoveName(move)}</span><span className="t-sub">{move.target}</span></li>)}
              {!days[0][1].moves.length&&<li className="list-row list-row--passive">自由日</li>}
            </ul>}
            {parsed.mode==='week'&&days.some(([,day])=>day.moves.length>0)&&<details className="more plan-preview-detail">
              <summary>{newMoveCount > 0 ? `将新增 ${newMoveCount} 个动作` : '查看动作'}<Icon name="chevronDown" size={16}/></summary>
              {days.filter(([,day])=>day.moves.length).map(([key,day])=><section key={key} className="plan-preview-section">
                <p className="t-sub">{DAY_NAMES[key]}{day.isFreeDay?' · 自由日':''}</p>
                <ul className="plan-preview-days">{day.moves.map(move=><li key={move.id||move.name}>{showMoveName(move)}<span className="t-sub">{move.target}</span></li>)}</ul>
              </section>)}
            </details>}
            {parsed.mode==='day' && newMoveCount > 0 && <p className="t-sub">将新增 {newMoveCount} 个动作</p>}
          </div>
        )}
      </div>
      {parsed&&<footer className="sheet-foot"><button type="button" className="btn btn-primary" onClick={confirm}>{confirmLabel}</button></footer>}
      {!parsed&&manual&&<footer className="sheet-foot"><button type="button" className="btn btn-primary" disabled={!text.trim()} onClick={()=>preview(text)}>预览</button></footer>}
      </>}
    </Sheet>
  )
}
