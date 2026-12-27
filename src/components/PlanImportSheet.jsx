import { planTitle } from '../core/trainingTitle.js'
import { useMemo, useRef, useState } from 'react'

import { DAY_NAMES } from '../core/date.js'
import { gymModeFor } from '../core/equipment.js'
import { trainingMovementOptions } from '../core/movements.js'
import { completePlanSetup, schemesOf, targetSets } from '../core/plans.js'
import { applyDayImport, buildImport, buildPlanPrompt, parsePlanText } from '../core/planExchange.js'
import { switchScheme, uniqueSchemeName } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'
import { Sheet } from './Sheet.jsx'
import { showToast } from './toast.js'

/**
 * AI 计划模板导出 + 粘贴导入（整周 / 单日共用）：
 * 复制模板给 AI → 把 AI 回的 JSON 整段粘回来 → 预览（方案名、每日练休、匹配数、将新增的自定义动作）→ 确认导入。
 * 整周会新建一套方案并设为本周（旧方案随时切回）；单日只覆盖那一天的方案数据，不动其他天与历史记录。
 */
export default function PlanImportSheet({ mode = 'week', weekday = 1, scheme, open, onClose, onImported }) {
  const { document, profile, device, commit, touch } = useStore()
  const gymMode = gymModeFor(device, profile)
  const [text, setText] = useState('')
  const [parsed, setParsed] = useState(null)
  const [previewText, setPreviewText] = useState('')
  const [error, setError] = useState('')
  const previewContext = useRef(null)
  const options = useMemo(() => trainingMovementOptions(document.movements, { document }), [document])
  const title = mode === 'week' ? 'AI 模板导入' : `AI 模板 · ${DAY_NAMES[weekday]}`

  const changeText = (value) => {
    setText(value)
    setParsed(null)
    setPreviewText('')
    setError('')
  }
  const preview = (value) => {
    const result = parsePlanText(value, { existingMovements: options, weekday, rejectConflictingTargets: true, gymMode, document })
    if (result.error) {
      setError(result.error)
      setParsed(null)
      return
    }
    if (mode === 'day' && (result.mode !== 'day' || result.weekday !== weekday)) {
      setError(`请导入每周${DAY_NAMES[weekday].slice(1)}的单日计划`)
      setParsed(null)
      return
    }
    if (mode === 'week' && result.mode !== 'week') {
      setError('请导入整周计划')
      setParsed(null)
      return
    }
    setError('')
    previewContext.current = {
      profileId: profile.id,
      schemeId: scheme?.id,
      day: mode === 'day' ? schemesOf(document, profile.id).find(p => p.id === scheme?.id)?.days?.[weekday] : undefined,
    }
    setParsed(result)
    setPreviewText(value)
  }

  const copy = async () => {
    const prompt = buildPlanPrompt({ document, mode, weekday, scheme, gymMode, training:true })
    try {
      await navigator.clipboard.writeText(prompt)
      showToast('已复制计划模板')
    } catch {
      // WebView / 手机浏览器拦复制：把模板放进文本框，让用户自己全选复制
      changeText(prompt)
      setError('无法自动复制，请在下方全选复制')
    }
  }

  const paste = async () => {
    try {
      const value = await navigator.clipboard.readText()
      if (value && value.trim()) {
        changeText(value)
        preview(value)
        return
      }
      setError('剪贴板是空的，请在下面粘贴 AI 给的 JSON')
    } catch {
      setError('无法读取剪贴板，请手动粘贴计划')
    }
  }

  const confirm = () => {
    if (!parsed || previewText !== text || open === false) return
    const current = parsePlanText(text, { existingMovements: options, weekday, rejectConflictingTargets: true, gymMode, document })
    if (previewContext.current?.profileId !== profile.id || (parsed.mode === 'day' && previewContext.current.schemeId !== scheme?.id) || JSON.stringify(current) !== JSON.stringify(parsed)) {
      setParsed(null)
      setError('档案、方案或动作库已变化，请重新识别预览')
      return
    }
    const input = { document, profileId: profile.id, parsed }
    const result = parsed.mode === 'day'
      ? applyDayImport({ ...input, schemeId: scheme?.id, expectedDay: previewContext.current.day })
      : buildImport(input)
    if (result.error) {
      setParsed(null)
      setError(result.error)
      return
    }
    let next = result.document
    if (parsed.mode === 'week') {
      // 与已有方案重名时自动加序号，避免下次启动被「重复副本去重」删掉；
      // 比对时要排除刚加进来的这一套，否则它会和自己撞名。
      const others = schemesOf(next, profile.id).filter((plan) => plan.id !== result.scheme.id)
      const name = uniqueSchemeName(others, result.scheme.name)
      const named = name === result.scheme.name ? next : { ...next, plans: next.plans.map((plan) => (plan.id === result.scheme.id ? { ...plan, name } : plan)) }
      // 用 switchScheme 而不是 activateScheme：同档案的旧方案也要一起拨 updatedAt，云端的 active 状态才一致。
      next = switchScheme(named, result.scheme.id)
    }
    next = completePlanSetup(next, profile.id)
    if (!commit(next, { expectedDocument: document })) return
    // 新建的自定义动作没有时间戳：逐个记一笔，云同步才知道要推给另一台设备。
    result.created.forEach((movement) => touch('movement', movement.id))
    showToast(parsed.mode === 'week' ? '已启用新计划' : `已替换每${DAY_NAMES[parsed.weekday]}的计划`)
    setParsed(null)
    setText('')
    // 调用方收尾：周计划页退出编辑态。
    onImported?.(parsed)
    onClose()
  }

  return (
    <Sheet open={open} onClose={onClose} label={title}>
      <header className="sheet-head">
        <h2 className="t-head">{title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      <div className="sheet-body">
        <button type="button" className="btn btn-ghost block" onClick={copy}>{mode === 'week' ? '复制给 AI 的周计划模板' : '复制给 AI 的单日模板'}</button>
        <button type="button" className="btn btn-ghost block" onClick={paste}>粘贴并预览</button>
        <textarea
          className="input plan-paste"
          rows={5}
          value={text}
          placeholder="粘贴 AI 回复，再点识别预览"
          aria-label="AI 计划文本"
          onChange={(event) => changeText(event.target.value)}
        />
        <button type="button" className="btn btn-primary block" onClick={() => preview(text)}>识别预览</button>
        {error && <p className="error">{error}</p>}
        {parsed && previewText === text && (
          <div className="plan-preview">
            {parsed.mode === 'week' && <p className="t-sub">方案名称：{parsed.name}</p>}
            <ul className="plan-preview-days">
              {Object.entries(parsed.days).map(([key, day]) => (
                <li key={key}>
                  <span>{DAY_NAMES[key]}</span>
                  <span className="t-sub">{day.isFreeDay ? '自由日' : `${planTitle(day)} · ${day.moves.length} 个动作 · ${day.moves.reduce((sum, move) => sum + (targetSets(move) || 0), 0)} 组`}</span>
                </li>
              ))}
            </ul>
            {Object.values(parsed.days).some(day => !day.isFreeDay && day.moves.length > 0) && (
              <details className="plan-preview-detail">
                <summary>查看逐项动作与组数</summary>
                {Object.entries(parsed.days).filter(([, day]) => !day.isFreeDay && day.moves.length > 0).map(([key, day]) => (
                  <section key={key}>
                    <p className="t-sub">{DAY_NAMES[key]}</p>
                    <ul className="plan-preview-days">
                      {day.moves.map(move => <li key={move.id || move.name}><span>{move.name}</span><span className="t-sub">{move.target}</span></li>)}
                    </ul>
                  </section>
                ))}
              </details>
            )}
            {parsed.mode === 'week' && Object.keys(parsed.days).length < 7 && <p className="t-sub">未列出的日期（{[1,2,3,4,5,6,7].filter(d => !parsed.days[d]).map(d => DAY_NAMES[d]).join('、')}）在新方案中为自由日。</p>}
            <p className="t-sub">匹配到已有动作 {parsed.matchedCount} 个</p>
            {parsed.newMoves.length > 0 && <p className="t-sub">将自动新增自定义动作：{parsed.newMoves.map((move) => move.name).join('、')}</p>}
            <button type="button" className="btn btn-lg btn-primary block" onClick={confirm}>
              {parsed.mode === 'week' ? '导入并启用新计划' : `确认替换每${DAY_NAMES[parsed.weekday]}的计划`}
            </button>
          </div>
        )}
      </div>
    </Sheet>
  )
}
