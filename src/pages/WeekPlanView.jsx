import { enabledArchiveIds } from '../core/movementPresentation.js'
import { planTitle, shortName } from '../core/trainingTitle.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import Icon from '../components/Icon.jsx'
import { ExportDialog } from '../components/LocalFiles.jsx'
import { buildTrainingPlanPrompt } from '../core/planExchange.js'
import { createCustomMovement } from '../components/createMovement.js'
import { movementPickerOptions, markPlannedItems, recentMovementItems } from '../components/movementPicker.js'
import PickerSheet from '../components/PickerSheet.jsx'
import { Sheet } from '../components/Sheet.jsx'
import { showToast } from '../components/toast.js'
import { DAY_NAMES, fullDate, listDate, localDate, weekDates, weekMonthLabel, weekdayNumber } from '../core/date.js'
import { gymModeFor } from '../core/equipment.js'
import { trainingMovementKey, trainingMovementOptions } from '../core/movements.js'
import { activeScheme, addScheme, completePlanSetup, needsInitialPlan, dayOfWeek, renameScheme, saveSchemeDay, schemesOf, targetSets, uniqueDayMoves } from '../core/plans.js'
import { planDraftDirty, planDraftHasEdits, planDraftMatches, planEditorReps, planGroupTotal, startPlanDraft } from '../core/planEditor.js'
import { displayPlanNote, templateList } from '../data/planTemplates.js'
import { usePicker } from '../hooks/usePicker.js'
import { useStepHold } from '../hooks/useStepHold.js'
import { removeScheme, switchScheme, uniqueSchemeName } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7]

/** 目标组数与文字说明保持一致：改了组数，文字开头的「N 组」跟着变。 */
export function withTargetSets(move, count) {
  // 组数没有负的：数字键盘上误触「−」打出的负数直接忽略，保持原来的值。
  if (count < 0) return move
  const text = String(move.target ?? '')
  // 上限跟着输入框的 max 收口：超出 1–99 的组数会被判成无效而清空，说明里却还写着「100 组」。
  const valid = count ? Math.min(99, count) : 0
  const next = valid ? (/^-?\d+\s*组/.test(text) ? text.replace(/^(-?\d+)(\s*组)/, `${valid}$2`) : text ? `${valid} 组 × ${text}` : '') : text.replace(/^-?\d+\s*组\s*(?:×\s*)?/, '')
  return { targetSets: valid || undefined, target: next || (valid ? `${valid} 组` : '') }
}

/** 展示层轻量解析：「3 组 × 10–12 次（保留约 3 次余力）」→ { meta: '3 组 × 10–12 次', note: '保留约 3 次余力' }。 */
function parseTarget(move) {
  const [main, ...rest] = String(move.target ?? '').split('（')
  const note = rest.join('（').replace(/）$/, '').trim()
  const text = main.trim()
  const count = targetSets(move)
  if (!count) return { meta: text, note }
  const reps = text.replace(/^\d+\s*组\s*(?:×\s*)?/, '').trim()
  return { meta: [`${count} 组`, reps].filter(Boolean).join(' × '), note }
}

/** 紧凑的单日计划抽屉：保留原标题和低频编辑功能，仅重排界面。 */
export function PlanEditorSheet({ editing, editorOpen, week, pending, noteRef, editorBody, closeEditor, beforeDismiss, leave, patchDay, patchMove, dropMove, pickMove, cancelPending, discardPending, confirmSaveAndContinue, saveDay }) {
  const draftTotal = planGroupTotal(editing.day)
  const hasMoves = editing.day.moves.length > 0
  const empty = !hasMoves || editing.day.isFreeDay
  const provisionalEmpty = editing.startTraining && !editing.provisional && !planDraftHasEdits(editing)
  const stepControl = useStepHold(editorOpen && !pending, `${editing.schemeId}:${editing.weekday}`)
  const adjust = (index, delta) => patchMove(index, move => withTargetSets(move, Math.max(1, Math.min(99, (targetSets(move) ?? 0) + delta))))
  return (
    <Sheet open={editorOpen} onClose={closeEditor} beforeDismiss={beforeDismiss} label="编辑计划" className={`sheet-tall week-editor-sheet${empty ? ' is-empty' : ''}`}>
      {/* 抽屉固定标题、前后日期切换、紧凑摘要；正文独立滚动。 */}
      <header className="sheet-head">
        <h2 className="t-head">编辑计划</h2>
        <button type="button" className="icon-btn" onClick={() => pending ? cancelPending() : leave({ type: 'close' })} aria-label={pending ? "继续编辑" : "关闭编辑"}><Icon name="close" size={18} /></button>
      </header>
      <div className="week-editor-nav">
        <button type="button" className="icon-btn" aria-label="前一天" disabled={editing.weekday <= 1 || Boolean(pending)} onClick={() => leave({ type: 'editDay', index: editing.weekday - 1 })}><Icon name="back" size={20} /></button>
        <strong>{listDate(week[editing.weekday])} · {DAY_NAMES[editing.weekday]}</strong>
        <button type="button" className="icon-btn" aria-label="后一天" disabled={editing.weekday >= 7 || Boolean(pending)} onClick={() => leave({ type: 'editDay', index: editing.weekday + 1 })}><Icon name="chevron" size={20} /></button>
      </div>
      {!editing.day.isFreeDay && hasMoves && <div className="editor-summary editor-summary-compact">
        <strong className="t-head">{planTitle(editing.day)}</strong>
        <span className="day-meta">{editing.day.moves.length} 个动作 · {draftTotal} 组</span>
      </div>}
      <div className="sheet-body week-editor-body" ref={editorBody} inert={Boolean(pending)} key={editing.weekday}>
      {!editing.day.isFreeDay && (
        <section className="editor-moves card">
          {hasMoves && <ul className="plan-moves">
            {editing.day.moves.map((move, index) => {
              const sets = targetSets(move) ?? 0
              const reps = planEditorReps(move)
              return (
                <li key={`${move.id}-${index}`}>
                  <div className="plan-move">
                    {/* 已设定的计划次数优先；仅在无目标时展示推荐，不写入或覆盖计划。 */}
                    <div className="plan-move-info">
                      <strong className="plan-edit-name">{move.name}</strong>
                      {reps && <span className="plan-recommend">{reps.recommended ? '推荐 ' : ''}{reps.text}</span>}
                    </div>
                    {/* 中：保留 44px 加减热区，组数单位直接跟在可编辑数字后。 */}
                    <div className="sets-stepper">
                      <button type="button" className="step-btn" aria-label={`减少 ${move.name} 组数`} disabled={sets <= 1} {...stepControl(() => adjust(index, -1))}><Icon name="minus" size={18} /></button>
                      <label className="sets-number">
                        <input
                          className="input sets-input"
                          type="number"
                          inputMode="numeric"
                          min="1"
                          max="99"
                          value={targetSets(move) ?? ''}
                          aria-label={`${move.name} 目标组数`}
                          onChange={(event) => patchMove(index, withTargetSets(move, Number.parseInt(event.target.value, 10) || 0))}
                        />
                        <span className="sets-unit" aria-hidden="true">组</span>
                      </label>
                      <button type="button" className="step-btn" aria-label={`增加 ${move.name} 组数`} disabled={sets >= 99} {...stepControl(() => adjust(index, 1))}><Icon name="plus" size={18} /></button>
                    </div>
                    {/* 右：删除固定在每行最右。 */}
                    <button type="button" className="icon-btn plan-drop" onClick={() => dropMove(index)} aria-label={`删除 ${move.name}`}><Icon name="trash" size={16} /></button>
                  </div>
                </li>
              )
            })}
          </ul>}
          <button type="button" className="text-btn plan-add" onClick={pickMove} aria-label="添加动作"><Icon name="plus" size={16} /> 添加动作</button>
        </section>
      )}

      {/* 自由日仍可直接切换；原标题、备注和导入/导出仅调整位置，功能与数据保持原样。 */}
      {editing.day.isFreeDay && !hasMoves && <section className="editor-moves card">
        <button type="button" className="text-btn plan-add" onClick={pickMove} aria-label="添加动作"><Icon name="plus" size={16} /> 添加动作</button>
      </section>}
      <section className="card editor-settings">
        <button type="button" className="editor-free-day experience-toggle-row" role="switch" aria-checked={Boolean(editing.day.isFreeDay)} aria-label="自由日" onClick={() => patchDay({ isFreeDay: !editing.day.isFreeDay })}>
          <span>自由日</span><span className="experience-toggle" aria-checked={Boolean(editing.day.isFreeDay)} aria-hidden="true"><span /></span>
        </button>
      {!editing.day.isFreeDay && (
        <details className="editor-more" onToggle={(event) => {
          if (!event.currentTarget.open || !noteRef.current) return
          noteRef.current.style.height = 'auto'
          noteRef.current.style.height = `${noteRef.current.scrollHeight}px`
        }}>
          <summary>更多设置<Icon name="chevronDown" size={16} /></summary>
          <div className="editor-fields">
            <label className="field">
              <span>标题（最多5字）</span>
              <input className="input" placeholder="留空自动命名" value={editing.day.manualTitle ?? ''} onChange={(event) => patchDay({ manualTitle: event.target.value })} />
            </label>
            <label className="field">
              <span>说明</span>
              <textarea ref={noteRef} className="input" rows={2} value={displayPlanNote(editing.day.note)} placeholder="可不填" onChange={(event) => patchDay({ note: event.target.value })} />
            </label>
            {!editing.provisional&&<button type="button" className="text-btn editor-exchange" onClick={() => leave({ type: 'exchange' })} aria-label="导入这一天">导入计划</button>}
          </div>
        </details>
      )}
      {editing.day.isFreeDay && !editing.provisional && (
        <button type="button" className="text-btn editor-exchange" onClick={() => leave({ type: 'exchange' })} aria-label="导入这一天">导入计划</button>
      )}
      </section>
      </div>
      {pending ? (
        <footer className="sheet-foot editor-confirm" role="group" aria-label="未保存修改">
          <div className="editor-confirm-title"><strong className="t-head">保存修改？</strong><button type="button" className="text-btn" onClick={cancelPending}>继续编辑</button></div>
          <div className="editor-confirm-actions">
            <button type="button" className="btn btn-ghost is-danger" onClick={discardPending}>不保存</button>
            <button type="button" className="btn btn-primary" onClick={confirmSaveAndContinue}>保存</button>
          </div>
        </footer>
      ) : (
        <footer className="sheet-foot editor-actions">
          <button type="button" className="btn btn-primary" onClick={saveDay} disabled={provisionalEmpty}>保存计划</button>
        </footer>
      )}
    </Sheet>
  )
}

/** Menu order follows the user's intent; only the untouched initial
 * placeholder hides management actions. An intentionally empty rest week
 * is a real plan and remains exportable. */
export function weekPlanMenuOptions({isFirstPlan,scheme,schemes}){
  return [
    {value:'new',label:'新建计划'}, {value:'import',label:'导入计划'}, {value:'copy',label:'复制给 AI'},
    ...(!isFirstPlan&&scheme?[{value:'file-export',label:'导出计划'},{value:'rename',label:'重命名'}]:[]),
    ...(schemes.length>1?[{value:'delete',label:'删除方案',danger:true}]:[])
  ]
}

/** 每周计划：轻量方案头 + 7 天日历条 + 单日计划卡；点铅笔进入该日编辑（编辑时锁定横向切页）。 */
export default function WeekPlanView({ layers, openPicker, openPlanImport, planSetupEligible, initialPlanIntent, onPlanIntentConsumed, planViewActive = true, weekMenuTarget }) {
  const { document, profile, device, commit, touch } = useStore()
  const gymMode = gymModeFor(device, profile)
  const planWord = '方案'
  const [localExport,setLocalExport]=useState(false)
  const fileExportId='week-file-export'
  const fileExportOpen=layers?layers.isOpen(fileExportId):localExport
  const fileExportMounted=layers?layers.isMounted(fileExportId):localExport
  const closeFileExport=()=>layers?layers.close(fileExportId):setLocalExport(false)
  const picker = usePicker(openPicker)
  const schemes = schemesOf(document, profile.id)
  const scheme = activeScheme(document, profile.id)
  // Only shorten the display of an exact current-trainer prefix; never rename
  // a saved scheme, and retain full labels when shortening would be ambiguous.
  const schemePrefix = `${profile.name} · `
  const shortSchemeName = (name) => name?.startsWith(schemePrefix) && name.slice(schemePrefix.length).trim()
    ? name.slice(schemePrefix.length) : name
  const schemeLabel = shortSchemeName(scheme?.name)
  const displaySchemeName = schemes.filter(entry => shortSchemeName(entry.name) === schemeLabel).length > 1
    ? scheme?.name : schemeLabel
  const isFirstPlan = needsInitialPlan(scheme, planSetupEligible ?? profile.planSetupEligible)
  const moveOptions = useMemo(() => trainingMovementOptions(document.movements, { document }), [document])
  const addOptions = useMemo(() => movementPickerOptions(moveOptions, { gymMode }), [moveOptions, gymMode])
  const today = localDate()
  const weekDate = scheme?.weekStart && today < scheme.weekStart ? scheme.weekStart : today
  const week = useMemo(() => weekDates(weekDate), [weekDate])
  const [weekday, setWeekday] = useState(() => weekdayNumber(weekDate))
  const [editing, setEditing] = useState(null)
  const newPlanDraft=useRef(null)
  const noteRef = useRef(null)
  const [nameDraft, setNameDraft] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const nameLayer='week-plan-name', deleteLayer='week-plan-delete'
  const nameOpen=layers?layers.isOpen(nameLayer):Boolean(nameDraft)
  const nameMounted=layers?layers.isMounted(nameLayer):Boolean(nameDraft)
  const deleteOpen=layers?layers.isOpen(deleteLayer):Boolean(confirm)
  const deleteMounted=layers?layers.isMounted(deleteLayer):Boolean(confirm)
  const closeName=()=>layers?layers.close(nameLayer):setNameDraft(null)
  const closeDelete=()=>layers?layers.close(deleteLayer):setConfirm(null)
  useEffect(()=>{if(!nameMounted)setNameDraft(null)},[nameMounted])
  useEffect(()=>{if(!deleteMounted)setConfirm(null)},[deleteMounted])
  const currentProfile=useRef(profile.id)
  currentProfile.current=profile.id
  // 编辑层独立于周计划页面：系统返回键首先关闭上层选择器，再确认编辑草稿。
  const [pending, setPending] = useState(null)
  const editorBody = useRef(null)
  const editorId = 'planEditor'
  const editorOpen = layers ? layers.isOpen(editorId) : Boolean(editing)
  const editorMounted = layers ? (layers.isMounted?.(editorId) ?? editorOpen) : Boolean(editing)
  const rawDay = dayOfWeek(scheme, weekday)
  const moves = uniqueDayMoves(rawDay.moves)
  const day = { ...rawDay, moves }
  const visibleNote = displayPlanNote(day.note)
  const moveNotes = day.isFreeDay ? [] : moves.map((move, index) => ({ name: move.name, note: parseTarget(move).note, index })).filter(item => item.note)
  const groupTotal = planGroupTotal(day)
  const dirty = planDraftDirty(editing)

  const closeEditor = () => {
    newPlanDraft.current=null
    setPending(null)
    if (layers) layers.close(editorId)
    else setEditing(null)
  }

  const editDate = (index, sourceScheme = scheme, startTraining = false) => {
    const draft = startPlanDraft(sourceScheme, index, profile.id, { startTraining })
    if (!draft) return
    setEditing({...draft,...(newPlanDraft.current?.scheme.id===sourceScheme.id?{provisional:true}:{})})
    setWeekday(index)
    setPending(null)
    layers?.open(editorId)
    if (editorBody.current) editorBody.current.scrollTop = 0
  }

  // 整周导入仍走原流程；单日导入在编辑抽屉之上，取消时保留编辑层，导入成功才退出。
  const openExchange = (config, sourceScheme = scheme) =>
    openPlanImport?.({
      ...config,
      profileId:profile.id,
      scheme: sourceScheme,
      onImported: () => {
        if (config.mode === 'day') closeEditor()
      },
    })

  const reset = () => {
    closeEditor()
    setEditing(null)
    closeDelete()
    closeName()
    setConfirm(null)
    setNameDraft(null)
  }

  useEffect(() => { reset() }, [profile.id])
  // 退场动画期间保留内容，彻底关闭后才卸载。系统返回键关闭也经过同一条路径。
  useEffect(() => {
    if (!editorMounted) {
      newPlanDraft.current=null
      setEditing(null)
      setPending(null)
    }
  }, [editorMounted])

  // 说明保持随内容自适应：切天/展开更多设置时由布局自动处理。
  useEffect(() => {
    const node = noteRef.current
    if (!node || !node.offsetParent) return
    node.style.height = 'auto'
    node.style.height = `${node.scrollHeight}px`
  }, [editing?.weekday, editing?.day.note, editing?.day.isFreeDay])

  const canLeave = (action) => {
    if (pending) { setPending(null); return false }
    if (editing && editorOpen && planDraftHasEdits(editing)) {
      setPending(action)
      return false
    }
    return true
  }

  // 只拦本层的系统返回，Picker/导入等上层仍按原顺序关闭。
  // 确认已经显示时再按返回只取消确认，不能越过编辑层退桌面。
  const backGuard = useRef(null)
  backGuard.current = () => {
    if (pending) { setPending(null); return false }
    return canLeave({ type: 'close' })
  }
  const registerBackGuard = layers?.registerBackGuard
  useEffect(() => registerBackGuard?.(editorId, () => backGuard.current()), [registerBackGuard])

  const saveDraft = () => {
    if (!editing || !editorOpen) return null
    const staged=newPlanDraft.current
    if(staged&&(staged.owner!==profile.id||staged.activeId!==scheme?.id||staged.activeUpdatedAt!==scheme?.updatedAt||document.plans.some(p=>p.id===staged.scheme.id))){showToast('当前方案已变化，请重新新建');return null}
    if (!dirty&&!staged) {
      const next = completePlanSetup(document, profile.id)
      if (next === document) return next
      if (!commit(next, { expectedDocument: document })) return null
      showToast('已保存计划')
      return next
    }
    if (!planDraftMatches(editing, staged?.scheme||scheme, profile.id)) {
      showToast('这一天的计划已在其他设备更新，请退出后重新编辑')
      return null
    }
    const day = { ...(staged&&!planDraftHasEdits(editing)?editing.base:editing.day) }
    if (typeof day.manualTitle === 'string' && day.manualTitle.trim() && !shortName(day.manualTitle)) {
      showToast('标题最多5个字，留空可自动命名')
      return null
    }
    if (shortName(day.manualTitle)) day.manualTitle = shortName(day.manualTitle)
    else delete day.manualTitle
    let base=staged?{...document,plans:[...document.plans,staged.scheme]}:document
    let next=saveSchemeDay(base,editing.schemeId,editing.weekday,day)
    if(staged)next=switchScheme(next,staged.scheme.id)
    next=completePlanSetup(next,profile.id)
    if (!commit(next, { expectedDocument: document })) return null
    newPlanDraft.current=null
    showToast('已保存计划')
    return next
  }

  const run = (action, sourceScheme = newPlanDraft.current?.scheme||scheme) => {
    setPending(null)
    if (action.type === 'close') { closeEditor(); return }
    if (action.type === 'exchange') {
      // 已明确放弃修改或保存成功时，导入取消后回到当前已保存的计划，而不是旧草稿。
      editDate(editing.weekday, sourceScheme)
      openExchange({ mode: 'day', weekday: editing.weekday }, sourceScheme)
      return
    }
    if (action.type === 'editDay') { editDate(action.index, sourceScheme, (isFirstPlan||Boolean(newPlanDraft.current)) && !dayOfWeek(sourceScheme, action.index).moves.length); return }
    if (action.type === 'day') { setWeekday(action.index); return }
    if (action.type === 'scheme') {
      reset()
      const next = switchScheme(document, action.id)
      if (next !== document) commit(next, { expectedDocument: document })
      return
    }
    if (isFirstPlan && action.key === 'blank') {
      editDate(weekday, scheme, true)
      return
    }
    const { document: next, scheme: created } = addScheme(document, profile.id, action.key, action.key==='balanced'?'通用四日计划':'')
    const name = uniqueSchemeName(schemes, created.name)
    const named = name === created.name ? next : { ...next, plans: next.plans.map((plan) => (plan.id === created.id ? { ...plan, name } : plan)) }
    reset()
    if(action.key==='blank'){
      const draft={...created,name};newPlanDraft.current={scheme:draft,owner:profile.id,activeId:scheme?.id,activeUpdatedAt:scheme?.updatedAt}
      editDate(weekday,draft,true);return
    }
    const activated=completePlanSetup(switchScheme(named, created.id), profile.id)
    if (commit(activated, { expectedDocument: document })){
      showToast('已启用新计划')
    }
  }

  const leave = (action) => {
    if (!canLeave(action)) return false
    run(action)
    return true
  }

  const confirmSaveAndContinue = () => {
    if (!pending) return
    const next = saveDraft()
    if (next) run(pending, activeScheme(next, profile.id))
  }

  const switchTo = (id) => leave({ type: 'scheme', id })

  const create = (templateKey) => leave({ type: 'template', key: templateKey })

  // Explicit selection is pinned to identity/revision, not to whichever
  // scheme happens to be active when confirmation arrives.
  const schemeTarget = target => target && ({profileId:profile.id,id:target.id,name:target.name,updatedAt:target.updatedAt,activeId:scheme?.id})
  const targetMatches = target => target && target.profileId===profile.id && target.activeId===scheme?.id &&
    schemes.some(entry=>entry.id===target.id&&entry.name===target.name&&entry.updatedAt===target.updatedAt)
  const saveName = () => {
    if (!targetMatches(nameDraft)) { closeName(); showToast('方案已变化，请重新选择'); return }
    const text=nameDraft.value.trim()
    if (!text || text.length>100) { showToast('请输入 1–100 字的方案名称'); return }
    const name=uniqueSchemeName(schemes.filter(entry=>entry.id!==nameDraft.id),text)
    if (name===nameDraft.name||commit(renameScheme(document,nameDraft.id,name),{expectedDocument:document})){
      closeName(); showToast(`已命名为「${name}」`)
    }
  }
  const fallbackFor = id => id===scheme?.id ? schemes.find(entry=>entry.id!==id) : null
  const remove = () => {
    const fallback=fallbackFor(confirm?.id)
    if (!targetMatches(confirm)||schemes.length<=1||(fallback?.id||null)!==(confirm.fallbackId||null)||(fallback?.name||'')!==(confirm.fallbackName||'')) {
      closeDelete();showToast('方案已变化，请重新确认');return
    }
    if(scheme?.weekStart>today && scheme.previousSchemeId===confirm.id){
      showToast('这套计划仍在使用，请等新计划生效后删除');return
    }
    if(commit(removeScheme(document,confirm.id),{expectedDocument:document})){
      closeDelete();showToast('已删除方案')
    }
  }
  const chooseTarget = action => {
    const select = id => {
      const target=schemes.find(entry=>entry.id===id)
      if(!target)return
      const pinned=schemeTarget(target)
      if(action==='rename'){
        setNameDraft({...pinned,value:target.name||''})
        layers?.open(nameLayer)
      }else{
        const fallback=fallbackFor(id)
        setConfirm({...pinned,fallbackId:fallback?.id||null,fallbackName:fallback?.name||''})
        layers?.open(deleteLayer)
      }
    }
    if(action==='rename'&&schemes.length===1)select(schemes[0].id)
    else picker.open({
      title:action==='rename'?'重命名':'删除方案',
      options:schemes.map(entry=>({value:entry.id,label:entry.name,badge:entry.id===scheme?.id?'在用':''})),
      onPick:select
    })
  }

  const patchDay = (fields) => setEditing((current) => ({ ...current, day: { ...current.day, ...fields } }))
  const patchMove = (index, fields) =>
    setEditing((current) => ({ ...current, day: { ...current.day, moves: current.day.moves.map((move, i) => (i === index ? { ...move, ...(typeof fields === 'function' ? fields(move) : fields) } : move)) } }))
  const dropMove = (index) => setEditing((current) => ({ ...current, day: { ...current.day, moves: current.day.moves.filter((_, i) => i !== index) } }))
  // 新建的动作此刻还不在 moveOptions 里（档案刚写入，下一帧才有），所以名字可以由调用方直接带上。
  // 组数沿用现有默认逻辑；推荐次数只在编辑行里展示，不写进计划数据，也不替用户编造目标文本。
  const addMove = (id, name = '') => {
    if (editing.day.moves.some((move) => trainingMovementKey(move.id,document) === trainingMovementKey(id,document))) {
      showToast('这个动作已在当天计划中，可直接调整组数')
      return
    }
    const option = moveOptions.find((entry) => entry.id === id)
    const label = option?.name || name
    if (label) patchDay({ isFreeDay: false, moves: [...editing.day.moves, { id, name: label, targetSets: 3 }] })
  }
  const saveDay = () => { if (saveDraft()) closeEditor() }

  const pickScheme = () =>
    picker.open({
      title: `切换${planWord}`,
      value: scheme?.id || '',
      options: schemes.map((entry) => ({ value: entry.id, label: entry.name, badge: entry.id === scheme?.id && scheme.weekStart > today ? '即将启用' : '' })),
      onPick: switchTo,
    })
  const pickTemplate = () =>
    picker.open({
      title: '新建计划',
      options: templateList(profile.gymMode === 'generic' ? 'generic' : gymMode).map((template) => ({ value: template.key,
        label: template.key==='blank'?'自己安排':'通用四日计划', sub: template.key==='blank'?'从空白计划开始':'每周练 4 天，上下肢交替' })),
      onPick: create,
    })
  const pickMove = () =>
    picker.open({
      title: '添加动作',
      movementList: true,
      enabledArchives: enabledArchiveIds(document, profile.id),
      options: markPlannedItems(recentMovementItems(addOptions.items, document.sets, profile.id, today), editing?.day.moves || []),
      filters: addOptions.filters,
      searchPlaceholder: '搜索动作，或输入新动作名称',
      onPick: addMove,
      // 新建自定义动作：写进档案并给云同步记一笔，然后直接加进当天计划。
      onCreate: (name) => {
        const created = createCustomMovement({ document, name, commit: next => commit(next, { expectedDocument: document }), touch })
        if (created) addMove(created.id, created.name)
      },
    })
  const copyForAI = async () => {
    const owner=profile.id
    const prompt=buildTrainingPlanPrompt({document,profileId:owner,scheme,gymMode,today})
    try{
      await navigator.clipboard.writeText(prompt)
      if(currentProfile.current===owner)showToast('已复制，请发给 AI')
    }catch{
      if(currentProfile.current===owner)openExchange({mode:'copy',weekday,copyText:prompt})
    }
  }
  const openMenu = () => {
    picker.open({
      title: '方案管理',
      options:weekPlanMenuOptions({isFirstPlan,scheme,schemes}),
      onPick:action=>{
        if(action==='new')pickTemplate()
        else if(action==='import')openExchange({mode:'auto',weekday})
        else if(action==='copy')copyForAI()
        else if(action==='file-export'){if(layers)layers.open(fileExportId);else setLocalExport(true)}
        else if(action==='rename'||action==='delete')chooseTarget(action)
      }
    })
  }

  // 初次选择建计划，只在周计划已经可见时消费一次；取消不会替用户创建或保存方案。
  const handledInitial = useRef(false)
  useEffect(() => {
    if (!initialPlanIntent) { handledInitial.current = false; return }
    if (!planViewActive || handledInitial.current || !isFirstPlan) return
    handledInitial.current = true
    if (initialPlanIntent === 'custom') editDate(weekday, scheme, true)
    else if (initialPlanIntent === 'choose' || initialPlanIntent === 'template') pickTemplate()
    onPlanIntentConsumed?.()
  }, [initialPlanIntent, planViewActive, profile.id, isFirstPlan])

  const menuButton = <button type="button" className="icon-btn week-menu" onClick={openMenu} disabled={editorOpen} aria-label={`${planWord}管理`}><Icon name="more" size={18} /></button>

  return (
    <div className="stack" data-editing={editorOpen ? 'true' : undefined}>
      <div className="stack" inert={editorOpen}>
          <section className="card week-calendar" aria-label="周计划日历">
            {schemes.length > 1 && <div className="week-calendar-head">
              <button type="button" className="week-scheme" onClick={pickScheme} aria-label={`当前生效${planWord}`} title={scheme?.name}>
                <span>{displaySchemeName || `无${planWord}`}</span>
                <Icon name="chevronDown" size={14} />
              </button>
            </div>}
            {weekMenuTarget === undefined && menuButton}
            {weekMenuTarget && planViewActive && createPortal(menuButton, weekMenuTarget)}
            {week[1].slice(0,7) !== week[7].slice(0,7) && <p className="week-boundary t-cap">{weekMonthLabel(week)}</p>}
            <div className="week-strip" role="tablist" aria-label="本周">
              {WEEKDAYS.map((index) => {
                const iso = week[index]
                const entry = dayOfWeek(scheme, index)
                const classes = ['week-day', isFirstPlan ? 'is-unplanned' : entry.isFreeDay ? 'is-rest' : '', index === weekday ? 'is-active' : '', iso === today ? 'is-today' : ''].filter(Boolean).join(' ')
                return (
                  <button key={index} type="button" role="tab" aria-label={`${fullDate(iso)} ${DAY_NAMES[index]} · ${isFirstPlan ? '未安排' : entry.isFreeDay ? '自由日' : '训练日'}`} aria-selected={index === weekday} aria-current={iso === today ? 'date' : undefined} className={classes} onClick={() => leave({ type: 'day', index })}>
                    <span aria-hidden="true">{DAY_NAMES[index].slice(1)}</span>
                    <strong>{Number(iso.slice(8))}</strong>
                    <i className="day-dot" aria-hidden="true" />
                  </button>
                )
              })}
            </div>
          </section>

        <section key={weekday} className="card week-day-content">
          <div className="card-head">
            <div>
              <h3 className="t-head">{isFirstPlan ? '未安排' : planTitle(day)}</h3>
              {!day.isFreeDay && <p className="day-meta">{moves.length} 个动作 · {groupTotal} 组</p>}
            </div>
            <button type="button" className={isFirstPlan ? "btn btn-sm btn-primary week-first-add" : "icon-btn is-quiet"} disabled={!scheme} onClick={() => editDate(weekday, scheme, isFirstPlan)} aria-label={isFirstPlan ? "添加动作" : `编辑 ${DAY_NAMES[weekday]}`}>
              {isFirstPlan ? "+ 添加动作" : <Icon name="edit" size={18} />}
            </button>
          </div>
          {!day.isFreeDay && moves.length === 0 && <p className="t-sub">还没有动作</p>}
          {!day.isFreeDay && moves.length > 0 && (
            <ul className="plan-rows">
              {moves.map((move, index) => {
                const { meta } = parseTarget(move)
                return (
                  <li key={`${move.id}-${index}`}>
                    {index > 0 && <div className="line" aria-hidden="true" />}
                    <div className="plan-row">
                      <div className="plan-line">
                        <span className="plan-name">{move.name}</span>
                        <span className="plan-meta">{meta}</span>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          {(visibleNote.trim() || moveNotes.length > 0) && <details key={`${profile.id}:${scheme?.id}:${weekday}`} className="week-training-notes">
            <summary>训练备注<Icon name="chevronDown" size={16} /></summary>
            <div className="week-training-notes-body">
              {visibleNote.trim() && <p className="t-sub day-plan-note">{visibleNote}</p>}
              {moveNotes.map(({ name, note, index }) => <p key={index} className="t-sub week-move-note"><strong>{name}</strong>：{note}</p>)}
            </div>
          </details>}
        </section>
      </div>

      {editing && editorMounted && (
        <PlanEditorSheet
          editing={editing} editorOpen={editorOpen} week={week} pending={pending}
          noteRef={noteRef} editorBody={editorBody} closeEditor={closeEditor}
          beforeDismiss={() => canLeave({ type: 'close' })} leave={leave}
          patchDay={patchDay} patchMove={patchMove} dropMove={dropMove} pickMove={pickMove}
          cancelPending={() => setPending(null)} discardPending={() => run(pending)}
          confirmSaveAndContinue={confirmSaveAndContinue} saveDay={saveDay}
        />
      )}

      {nameDraft&&nameMounted&&<Sheet open={nameOpen} label="重命名" onClose={closeName}>
        <header className="sheet-head"><h2 className="t-head">重命名</h2><button type="button" className="icon-btn" aria-label="关闭" onClick={closeName}><Icon name="close" size={18}/></button></header>
        <div className="sheet-body"><input className="input block" maxLength={100} aria-label="方案名称" value={nameDraft.value} onChange={event=>setNameDraft(current=>current&&({...current,value:event.target.value}))}/></div>
        <footer className="sheet-foot"><button type="button" className="btn btn-primary" onClick={saveName} disabled={!nameDraft.value.trim()}>保存</button></footer>
      </Sheet>}
      {confirm&&deleteMounted&&<Sheet open={deleteOpen} label="删除方案" onClose={closeDelete}>
        <header className="sheet-head"><h2 className="t-head">删除方案</h2><button type="button" className="icon-btn" aria-label="关闭" onClick={closeDelete}><Icon name="close" size={18}/></button></header>
        <div className="sheet-body stack"><strong className="t-head">删除「{confirm.name}」？</strong><p className="t-sub">训练记录不受影响</p>{confirm.fallbackName&&<p className="t-sub">删除后启用「{confirm.fallbackName}」</p>}</div>
        <footer className="sheet-foot"><button type="button" className="btn btn-ghost" onClick={closeDelete}>取消</button><button type="button" className="btn btn-primary plan-delete-confirm" onClick={remove}>确认删除</button></footer>
      </Sheet>}
      {fileExportMounted&&<ExportDialog key={profile.id} data={document} profile={profile} label="导出计划" plan open={fileExportOpen} onClose={closeFileExport} layers={layers} layerId={fileExportId}/>}
      {picker.current && <PickerSheet {...picker.current} open={picker.isOpen} onClose={picker.close} />}
    </div>
  )
}
