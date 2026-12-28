import { enabledArchiveIds } from '../core/movementPresentation.js'
import { planTitle, shortName } from '../core/trainingTitle.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import Icon from '../components/Icon.jsx'
import { ExportDialog, WeekFileImport } from '../components/LocalFiles.jsx'
import { createCustomMovement } from '../components/createMovement.js'
import { movementPickerOptions, markPlannedItems, recentMovementItems } from '../components/movementPicker.js'
import PickerSheet from '../components/PickerSheet.jsx'
import { Sheet } from '../components/Sheet.jsx'
import { showToast } from '../components/toast.js'
import { DAY_NAMES, fullDate, listDate, localDate, weekDates, weekdayNumber } from '../core/date.js'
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
  const provisionalEmpty = editing.startTraining && !planDraftHasEdits(editing)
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
                    <button type="button" className="icon-btn plan-drop" onClick={() => dropMove(index)} aria-label={`删除 ${move.name}`}><Icon name="close" size={16} /></button>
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
            <button type="button" className="text-btn editor-exchange" onClick={() => leave({ type: 'exchange' })} aria-label="导入/导出这一天">导入 / 导出</button>
          </div>
        </details>
      )}
      {editing.day.isFreeDay && (
        <button type="button" className="text-btn editor-exchange" onClick={() => leave({ type: 'exchange' })} aria-label="导入/导出这一天">导入 / 导出</button>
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

// Only the successful first plan write sets completedFor; no durable prompt
// state is necessary and the call-to-action never belongs to another owner.
export function FirstPlanNext({ profileId, completedFor, active, onGoToday }) {
  if (!active || !profileId || completedFor !== profileId || typeof onGoToday !== 'function') return null
  return <section className="first-plan-next">
    <p className="t-sub" role="status">已建立训练计划</p>
    <button type="button" className="btn btn-sm btn-primary" onClick={onGoToday}>去今日训练<Icon name="chevron" size={14} /></button>
  </section>
}

/** 每周计划：轻量方案头 + 7 天日历条 + 单日计划卡；点铅笔进入该日编辑（编辑时锁定横向切页）。 */
export default function WeekPlanView({ layers, openPicker, openPlanImport, planSetupEligible, initialPlanIntent, onPlanIntentConsumed, planViewActive = true, weekMenuTarget, onGoToday, localWeekFiles = true }) {
  const { document, profile, device, commit, touch } = useStore()
  const gymMode = gymModeFor(device, profile)
  const planWord = '方案'
  const weekFileInput = useRef(null)
  const [localExport,setLocalExport]=useState(false)
  const fileExportId='week-file-export', fileImportId='week-file-import'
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
  const noteRef = useRef(null)
  const [nameDraft, setNameDraft] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [firstPlanSuccess, setFirstPlanSuccess] = useState(null)
  const markFirstPlan = () => { if (isFirstPlan) setFirstPlanSuccess(profile.id) }
  useEffect(() => { if (!planViewActive) setFirstPlanSuccess(null) }, [planViewActive])
  useEffect(() => { setFirstPlanSuccess(null) }, [profile.id])
  const goToday = () => {
    setFirstPlanSuccess(null)
    onGoToday?.()
  }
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
    setPending(null)
    if (layers) layers.close(editorId)
    else setEditing(null)
  }

  const editDate = (index, sourceScheme = scheme, startTraining = false) => {
    const draft = startPlanDraft(sourceScheme, index, profile.id, { startTraining })
    if (!draft) return
    setEditing(draft)
    setWeekday(index)
    setPending(null)
    layers?.open(editorId)
    if (editorBody.current) editorBody.current.scrollTop = 0
  }

  // 整周导入仍走原流程；单日导入在编辑抽屉之上，取消时保留编辑层，导入成功才退出。
  const openExchange = (config, sourceScheme = scheme) =>
    openPlanImport?.({
      ...config,
      scheme: sourceScheme,
      onImported: () => {
        if (config.mode === 'day') closeEditor()
        markFirstPlan()
      },
    })

  const reset = () => {
    closeEditor()
    setEditing(null)
    setConfirm(null)
    setNameDraft(null)
  }

  useEffect(() => { reset() }, [profile.id])
  // 退场动画期间保留内容，彻底关闭后才卸载。系统返回键关闭也经过同一条路径。
  useEffect(() => {
    if (!editorMounted) {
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
    if (!dirty) {
      const next = completePlanSetup(document, profile.id)
      if (next === document) return next
      if (!commit(next, { expectedDocument: document })) return null
      markFirstPlan()
      return next
    }
    if (!planDraftMatches(editing, scheme, profile.id)) {
      showToast('这一天的计划已在其他设备更新，请退出后重新编辑')
      return null
    }
    const day = { ...editing.day }
    if (typeof day.manualTitle === 'string' && day.manualTitle.trim() && !shortName(day.manualTitle)) {
      showToast('标题最多5个字，留空可自动命名')
      return null
    }
    if (shortName(day.manualTitle)) day.manualTitle = shortName(day.manualTitle)
    else delete day.manualTitle
    const next = completePlanSetup(saveSchemeDay(document, editing.schemeId, editing.weekday, day), profile.id)
    if (!commit(next, { expectedDocument: document })) return null
    markFirstPlan()
    return next
  }

  const run = (action, sourceScheme = scheme) => {
    setPending(null)
    if (action.type === 'close') { closeEditor(); return }
    if (action.type === 'exchange') {
      // 已明确放弃修改或保存成功时，导入取消后回到当前已保存的计划，而不是旧草稿。
      editDate(editing.weekday, sourceScheme)
      openExchange({ mode: 'day', weekday: editing.weekday }, sourceScheme)
      return
    }
    if (action.type === 'editDay') { editDate(action.index, sourceScheme, isFirstPlan && !dayOfWeek(sourceScheme, action.index).moves.length); return }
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
    const { document: next, scheme: created } = addScheme(document, profile.id, action.key)
    const name = uniqueSchemeName(schemes, created.name)
    const named = name === created.name ? next : { ...next, plans: next.plans.map((plan) => (plan.id === created.id ? { ...plan, name } : plan)) }
    reset()
    if (commit(completePlanSetup(switchScheme(named, created.id), profile.id), { expectedDocument: document })) markFirstPlan()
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

  // 低频管理面板绑定打开时的方案/训练人；云端切换方案绝不能重命名或删除另一份计划。
  const schemeTarget = (target) => target && { profileId: profile.id, id: target.id, name: target.name, updatedAt: target.updatedAt }
  const targetMatches = (target) => target && scheme && target.profileId === profile.id && target.id === scheme.id && target.name === scheme.name
  const saveName = () => {
    if (!targetMatches(nameDraft)) {
      setNameDraft(null)
      showToast('当前方案已变化，请重新选择需要重命名的方案')
      return
    }
    if (!nameDraft.value.trim()) { showToast('请输入方案名称'); return }
    if (nameDraft.value.trim() === scheme.name || commit(renameScheme(document, nameDraft.id, nameDraft.value), { expectedDocument: document })) setNameDraft(null)
  }

  const remove = () => {
    if (!targetMatches(confirm) || confirm.updatedAt !== scheme.updatedAt || schemes.length <= 1) {
      setConfirm(null)
      showToast('方案已变化，请重新确认需要删除的方案')
      return
    }
    if (commit(removeScheme(document, confirm.id), { expectedDocument: document })) reset()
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
      title: '从模板新建方案',
      options: templateList(profile.gymMode === 'generic' ? 'generic' : gymMode).map((template) => ({ value: template.key,
        label: template.name, sub: template.description })),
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
  const pickImport = () => {
    if (!localWeekFiles) { openExchange({ mode: 'week', weekday }); return }
    picker.open({
      title: '导入计划',
      options: [{ value: 'file', label: '从文件导入' }, { value: 'ai', label: 'AI 模板' }],
      onPick: action => {
        if (action === 'file') weekFileInput.current?.click()
        else if (action === 'ai') openExchange({ mode: 'week', weekday })
      },
    })
  }
  // 低频管理操作全部收进「更多」菜单。
  const openMenu = () => {
    const options = [
      ...(scheme ? [{ value: 'rename', label: '重命名' }] : []),
      { value: 'new', label: '新建方案' },
      { value: 'import', label: '导入计划' },
      ...(localWeekFiles?[{value:'file-export',label:'导出计划'}]:[]),
    ]
    if (schemes.length > 1) options.push({ value: 'delete', label: `删除${planWord}`, sub: '删除后无法恢复' })
    picker.open({
      title: `${planWord}管理`,
      options,
      onPick: (action) => {
        if (action === 'rename' && scheme) {
          setConfirm(null)
          setNameDraft({ ...schemeTarget(scheme), value: scheme.name || '' })
        } else if (action === 'new') pickTemplate()
        else if (action === 'import') pickImport()
        else if(action==='file-export'&&localWeekFiles) {if(layers)layers.open(fileExportId);else setLocalExport(true)}
        else if (action === 'delete' && scheme) {
          setNameDraft(null)
          setConfirm(schemeTarget(scheme))
        }
      },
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
          <FirstPlanNext profileId={profile.id} completedFor={firstPlanSuccess} active={planViewActive} onGoToday={typeof onGoToday === 'function' ? goToday : undefined} />
          <section className="card week-calendar" aria-label="周计划日历">
            {schemes.length > 1 && <div className="week-calendar-head">
              <button type="button" className="week-scheme" onClick={pickScheme} aria-label={`当前生效${planWord}`} title={scheme?.name}>
                <span>{displaySchemeName || `无${planWord}`}</span>
                <Icon name="chevronDown" size={14} />
              </button>
            </div>}
            {weekMenuTarget === undefined && menuButton}
            {weekMenuTarget && planViewActive && createPortal(menuButton, weekMenuTarget)}
            {nameDraft !== null && (
              <div className="row wrap week-calendar-edit">
                <input className="input" value={nameDraft.value} aria-label={`${planWord}名称`} onChange={(event) => setNameDraft(current => current && ({ ...current, value: event.target.value }))} />
                <button type="button" className="btn btn-sm btn-primary" onClick={saveName}>保存名称</button>
                <button type="button" className="text-btn" onClick={() => setNameDraft(null)}>取消</button>
              </div>
            )}
            {confirm && (
              <div className="row wrap week-calendar-edit">
                <span className="t-sub">删除「{confirm.name}」后无法恢复</span>
                <button type="button" className="text-btn is-danger is-confirm" onClick={remove}>确认删除</button>
                <button type="button" className="text-btn" onClick={() => setConfirm(null)}>取消</button>
              </div>
            )}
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

      {localWeekFiles&&<WeekFileImport key={profile.id} data={document} profile={profile} commit={commit} inputRef={weekFileInput} layers={layers} layerId={fileImportId}/>}
      {localWeekFiles&&fileExportMounted&&<ExportDialog key={profile.id} data={document} profile={profile} label="导出周计划" plan open={fileExportOpen} onClose={closeFileExport} layers={layers} layerId={fileExportId}/>}
      {picker.current && <PickerSheet {...picker.current} open={picker.isOpen} onClose={picker.close} />}
    </div>
  )
}
