import { displayPlanNote } from '../data/planTemplates.js'
import { enabledArchiveIds } from '../core/movementPresentation.js'
import { planTitle, historyTitle } from '../core/trainingTitle.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import '../ux-today.css'
import '../ux-friend-trial.css'
import { FRIEND_TRIAL_STAGE2_ENABLED } from '../core/friendTrialPhase.js'
import { trialSessionFor } from '../core/friendTrialSession.js'
import { trialSessionFresh } from '../core/trainingSessionTiming.js'

import { createCustomMovement } from '../components/createMovement.js'
import DateSheet from '../components/DateSheet.jsx'
import Icon from '../components/Icon.jsx'
import MotionCollapse from '../components/MotionCollapse.jsx'
import MascotIllustration from '../components/MascotIllustration.jsx'
import { movementPickerOptions, recentMovementItems } from '../components/movementPicker.js'
import PickerSheet from '../components/PickerSheet.jsx'
import { showToast } from '../components/toast.js'
import { DAY_NAMES, listDate, localDate } from '../core/date.js'
import { defaultEquipmentForDay, equipmentLabel, equipmentSupports, mapViewFor, resolveEquipmentForMove } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, defaultMode, describeSet, movementName, trainingMovementOptions } from '../core/movements.js'
import { dayOfWeek, isCountablePlanSet, lastSessionMovements, needsInitialPlan, planCompletion, planSlotId, rememberDayAlternative, usesExplicitPlanIntent, usesVersionedPlanIntent } from '../core/plans.js'
import { dayDecisionProjection, updateGenericDayDecision, usesDurableDayDecisions } from '../core/dayPlanState.js'
import { isPendingTrainingSet as pendingSet } from '../core/dataProgress.js'
import { withoutRecord } from '../core/schema.js'
import { sameEntry } from '../core/entryDraft.js'
import { orderedSets, ordinalOnDay, preferredMode, hasUncertainLoadNote } from '../core/setReference.js'
import { feedbackForRows } from '../core/trainingFeedback.js'
import { setMetaSuffix } from '../core/trainingMetricsMeta.js'
import { usePicker } from '../hooks/usePicker.js'
import { clearDayOverride, clearSkip, rememberDayOverride, rememberSkip, rememberSubstitution } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'

/** 只精简与进度条组数一致的普通次数/时长目标；其他说明一律原样展示，不写回计划。 */
export function plannedTargetText(target, groups) {
  const raw = String(target ?? '')
  if (!groups) return raw || '自由加练'
  if (!raw.trim()) return ''
  const simple = raw.match(/^\s*(\d+)\s*组(?:\s*×\s*(\d+(?:\s*[–—~～至-]\s*\d+)?)\s*(次|秒))?\s*$/)
  if (!simple || Number(simple[1]) !== groups) return raw
  return simple[2] ? `目标 ${simple[2].replace(/\s+/g, '')} ${simple[3]}` : ''
}

/** 已记组明细：点一下修改，删除要二次确认。计划动作与今日自由加练共用这一套。 */
function SetRows({ rows, sets, equipmentId, planMovementId, customMovements, confirmId, onEdit, onRemove, reviews = [], onReview }) {
  return (
    <ul className="record-list set-rows">
      {rows.map((set, index) => {
        // 组序与同一记组弹层一致：只比较同器械、同计重方式的组。
        const ordinal = ordinalOnDay(sets, set) || index + 1
        // 换过器械时，和当前这台不同的记录行标出器械名称：否则两行「第 1 组 31 kg × 10 次」一模一样，分不清是哪台。
        const rowItem = EQUIPMENT_BY_ID[set.equipmentId]
        const onOther = rowItem && set.equipmentId !== equipmentId
        const otherMove = planMovementId && canonicalMovementId(planMovementId) !== canonicalMovementId(set.movementId)
        const review = reviews.find(entry=>entry.id===set.id)
        const actualName = set.movementName || movementName(set.movementId, customMovements || [])
        return (
          <li key={set.id} className={review ? 'has-plan-review' : undefined}>
            <button type="button" className="record" disabled={!onEdit} onClick={onEdit ? () => onEdit(set.id) : undefined}>
              <span className="equipment-record-title">第 {ordinal} 组{otherMove && <span className="tag">{actualName}</span>}{onOther && <span className="tag">{equipmentLabel(rowItem)}</span>}</span>
              <span className="t-sub">{describeSet(set,{missingAsDash:true})}{(() => { const m = setMetaSuffix(set); return m ? ` · ${m}` : '' })()}</span>
            </button>
            <button type="button" className={confirmId === set.id ? 'icon-btn is-danger is-confirm' : 'icon-btn is-danger'} onClick={() => onRemove(set.id)} aria-label={`删除第 ${ordinal} 组`}>{confirmId === set.id ? '确认' : <Icon name="trash" size={18} />}</button>
            {review && <div className="trial-review-item record-plan-review" role="group" aria-label="确认训练动作">
              {review.options.length > 0 && <span className="t-sub">计入计划</span>}
              {review.options.map(item => <button type="button" key={item.slotId} className="text-btn" onClick={()=>onReview?.(review,item.slotId)}>{item.name}</button>)}
              <button type="button" className="text-btn" onClick={()=>onReview?.(review,null)}>{review.options.length ? '自由训练' : '不计入计划'}</button>
            </div>}
          </li>
        )
      })}
    </ul>
  )
}

/** 数字区与短条分栏，计划组和自由加练统一单位；超额组照常显示。 */
export function SetProgress({ done, target, feedback, warmups = 0 }) {
  return (
    <span className="set-progress">
      <span className="set-progress-text">{target && done > target ? <>已记 {done} 组<span className="set-progress-plan"> · 计划 {target} 组</span></> : target ? `${done}/${target} 组` : `${done} 组`}{warmups > 0 && <span className="set-progress-plan"> · 热身 {warmups} 组</span>}</span>
      <span className="set-progress-bars" aria-hidden="true">
        {target > 8 ? (
          <span className="continuous-track"><i className={feedback ? 'is-fresh' : undefined} style={{ width: `${Math.min(100, Math.round((done / target) * 100))}%` }} /></span>
        ) : Array.from({ length: Math.max(target || 0, done) }, (_, index) => (
          <i key={index} className={index < done ? (feedback && index === done - 1 ? 'is-done is-fresh' : 'is-done') : ''} />
        ))}
      </span>
    </span>
  )
}

/** 瞬时差值和纪录与原数值同行，不插入新卡片、不改变行高。 */
export function MoveMeta({ text, feedback, planned = false }) {
  return (
    <span className={planned ? 'move-meta is-target' : 'move-meta'}>
      <span className="move-last">{text}</span>
      {feedback?.label && <span key={feedback.setId} className={`move-feedback is-${feedback.kind}`} role="status">{feedback.label}</span>}
    </span>
  )
}

/** 管理模式共用操作栏：只展示当前动作拥有的功能，不再进入二级菜单。 */
export function MoveActions({ move, substituted, canSkip = false, canReplace = false, onReplace, onReset, onAlt, onSkip, generic = false }) {
  if (generic && !canReplace && !move.altId && !canSkip) return null
  return (
    <div className="move-actions" role="group" aria-label={`${move.name} 管理操作`}>
      {(!generic || canReplace) && <button type="button" onClick={onReplace} aria-label={`${move.name}，${generic ? '换动作' : '换器械'}`}>{generic ? '换动作' : '换器械'}</button>}
      {substituted && <button type="button" onClick={onReset} aria-label={`${move.name}，${generic ? '恢复原动作' : '恢复默认器械'}`}>{generic ? '恢复原动作' : '恢复默认'}</button>}
      {move.altId && <button type="button" onClick={onAlt} aria-label={`${move.name}，改练：${move.altName || '备选动作'}`} title={move.altName || '备选动作'}>改练</button>}
      {canSkip && <button type="button" onClick={onSkip} aria-label={`${move.name}，今日跳过`}>跳过</button>}
    </div>
  )
}

/** 优先最近已经开始但还没完成的一项，否则第一项未完成；不改变列表顺序。 */
export function nextIncompleteMove(moves) {
  const pending = moves.filter(entry => entry.target > 0 && entry.done < entry.target)
  const started = pending.filter(entry => entry.rows.length > 0)
  const last = orderedSets(started.flatMap(entry => entry.rows)).at(-1)
  return started.find(entry => entry.rows.includes(last)) || pending[0] || null
}

/** 今日训练：保留原有动作列表与记录流程，名称定位、统一管理入口。 */
export default function TodayView({ feedback, day, onDay, onLocate, onOpenSet, onOpenReplace, onOpenSport, openPicker, openDate, showPlanSetup = false, trialSession = null }) {
  const { document, profile, device, commit, updateDevice, touch } = useStore()
  const generic = mapViewFor(device, profile, FRIEND_TRIAL_STAGE2_ENABLED) !== 'built-in'
  const gymMode = generic ? 'generic' : 'mapped'
  const currentFeedback = feedback?.profileId === profile.id && feedback?.day === day ? feedback : null
  const picker = usePicker(openPicker)
  const date = usePicker(openDate)
  // 通用档案的当日决定随训练档案备份；旧映射档案仍使用原本的本机设置。
  const decisions = useMemo(() => dayDecisionProjection(document, device, profile.id, day), [document, device, profile.id, day])
  const { overrideWeekday, plan: scheduled } = decisions
  const durableDay = usesDurableDayDecisions(profile)
  const saveDayDecision = (command, source = document) => {
    // A picker opened before midnight cannot overwrite the next day's state.
    if (day !== localDate()) {
      showToast('日期已变化，请重新核对今日计划')
      return false
    }
    const next = updateGenericDayDecision(source, device, profile.id, day, command)
    if (!next) {
      showToast('今日计划已变化，请重新核对后再操作')
      return false
    }
    return commit(next, { expectedDocument: source })
  }
  const subs = generic ? {} : device.subs?.[profile.id]?.[day] ?? {}
  const [confirmation, setConfirmation] = useState(null)
  const confirmId = confirmation?.id ?? ''
  // 组明细默认折叠；换人或换日期时清空，避免把 A 的展开状态带到 B 的那一天。
  const [openMoves, setOpenMoves] = useState(() => new Set())
  const [managing, setManaging] = useState(false)
  useEffect(() => {
    setOpenMoves(new Set())
    setManaging(false)
    setConfirmation(null)
  }, [profile.id, day])
  const toggleMove = (key) =>
    setOpenMoves((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const moveOptions = useMemo(() => trainingMovementOptions(document.movements, { document, gymMode }), [document, gymMode])
  const freeOptions = useMemo(() => movementPickerOptions(moveOptions, { gymMode }), [moveOptions, gymMode])
  const setsUpToDay = useMemo(() => document.sets.filter((set) => set.day <= day), [document.sets, day])
  const todaySets = useMemo(() => orderedSets(document.sets.filter((set) => set.profileId === profile.id && set.day === day)), [document.sets, profile.id, day])
  const sports = useMemo(() => document.sports.filter((sport) => sport.profileId === profile.id && sport.day === day), [document.sports, profile.id, day])
  const today = localDate()
  // 这一页也能翻到别的日期（补录、看历史），文案里的「今天」只在真的是今天时才说。
  const isToday = day === today
  // 过去与已有未来实际记录只看事实，不用当前周计划反向推断。
  const recordView = day < today || (day > today && (todaySets.length > 0 || sports.length > 0))
  const previewOnly = day > today && !recordView
  // A real rest day—even a full week of deliberate rest—is not a missing plan.
  const unconfigured = isToday && (!scheduled.scheme || needsInitialPlan(scheduled.scheme, showPlanSetup))
  // A configured week can still have an empty (non-rest) day. Recording is
  // equally direct on that day; keep plan-day swapping available if configured.
  const freeTraining = unconfigured || (isToday && !scheduled.day.isFreeDay && !scheduled.moves.length)
  const completedToday = useMemo(() => todaySets.filter(isCountablePlanSet).length, [todaySets])
  const warmupToday = useMemo(() => todaySets.filter(set=>set.setType==='warmup' && !pendingSet(set)).length, [todaySets])
  const plan = useMemo(() => recordView ? { ...scheduled, day: { isFreeDay: false, moves: [] }, moves: [] } : scheduled, [recordView, scheduled])
  // 不改周计划模板，通用档案按具体方案和当天槽位保存。
  const skippedForDay = decisions.skippedForDay
  const activeMoves = useMemo(() => plan.moves.filter((entry) => !skippedForDay[entry.move.id]), [plan.moves, skippedForDay])
  const skippedMoves = useMemo(() => plan.moves.filter((entry) => skippedForDay[entry.move.id]), [plan.moves, skippedForDay])
  // 被跳过的动作不计入当天目标，也不再拖累进度；全部跳过时不算「已完成」。
  const { total, done, percent, full } = useMemo(() => planCompletion(activeMoves), [activeMoves])
  const moveNodes = useRef(new Map())
  const incomplete = useMemo(() => isToday ? nextIncompleteMove(activeMoves) : null, [isToday, activeMoves])
  const jumpToIncomplete = () => {
    const node = incomplete && moveNodes.current.get(incomplete.move.id)
    if (node) node.scrollIntoView({ block: 'nearest', behavior: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }

  const skipMove = (moveId) => {
    if (durableDay) return saveDayDecision({ type: 'skip', moveId, value: true })
    return updateDevice({ skipped: rememberSkip(device, profile.id, day, moveId) })
  }

  const unskipMove = (moveId) => {
    if (durableDay) return saveDayDecision({ type: 'skip', moveId, value: false })
    return updateDevice({ skipped: clearSkip(device, profile.id, day, moveId) })
  }

  const rememberSub = (moveId, equipmentId) => {
    updateDevice({ subs: rememberSubstitution(device, profile.id, day, moveId, equipmentId) })
  }

  const slotFor = (move) => planSlotId(plan.scheme, plan.weekday, move)
  const intentFor = (move) => ({ planSlotId: slotFor(move) })
  const plannedAlternative = (move) => {
    if (!generic) return ''
    const chosen = decisions.alternativeFor(slotFor(move))
    return moveOptions.some(item => item.id === chosen) ? chosen : ''
  }
  const setAlternative = (move, movementId, source = document) => {
    const value = canonicalMovementId(move.id) === canonicalMovementId(movementId) ? '' : movementId
    if (durableDay) return saveDayDecision({ type: 'alternative', moveId: move.id, value }, source)
    return updateDevice({ planAlternatives: rememberDayAlternative(device, profile.id, day, slotFor(move), value) })
  }
  const clearSub = (move, free = false, explicitFree = false) => {
    if (free && (explicitFree || usesExplicitPlanIntent(profile))) return
    if (generic) { if (!free) setAlternative(move, ''); return }
    const equipmentId = defaultEquipmentForDay(document.sets, { profileId: profile.id, move, day, free, gymMode })
    // 固定回当天默认；直接删除覆盖值会再选中刚用过的替换器械。
    rememberSub(move.id, equipmentId)
  }

  const startChosenAlternative = (move, movementId, source = document) => {
    if (setAlternative(move, movementId, source) === false) return
    onOpenSet({ movementId, equipmentId: '', day, ...intentFor(move) })
  }

  const replaceMove = (move, equipmentId, fromPlan = true, explicitFree = false) => {
    if (generic && !fromPlan) return startFree()
    if (generic) {
      picker.open({
        title: '仅今天换动作',
        value: plannedAlternative(move) || move.id,
        movementList: true,
        enabledArchives: enabledArchiveIds(document, profile.id),
        options: recentMovementItems(freeOptions.items, document.sets, profile.id, day),
        filters: freeOptions.filters,
        searchPlaceholder: '搜索替代动作',
        onPick: movementId => startChosenAlternative(move, movementId),
        onCreate: name => {
          // The new movement and later day choice use successive committed
          // snapshots, not the stale render that opened the picker.
          let source = document
          const committed = next => {
            if (!commit(next, { expectedDocument: source })) return false
            source = next
            return true
          }
          const created = createCustomMovement({ document, name, commit: committed, touch })
          if (created) startChosenAlternative(move, created.id, source)
        },
      })
      return
    }
    const mode = preferredMode(document.sets, { profileId: profile.id, movementId: move.id, equipmentId, day }) || defaultMode(move.id, equipmentId)
    onOpenReplace({
      day,
      movementId: move.id,
      equipmentId,
      mode,
      title: move.name,
      ...(fromPlan ? intentFor(move) : { planSlotId: null }),
      onPick: (picked) => {
        if (fromPlan || (!explicitFree && !usesExplicitPlanIntent(profile))) rememberSub(move.id, picked)
        onOpenSet({ movementId: move.id, equipmentId: picked, day, ...(fromPlan ? intentFor(move) : { planSlotId: null }) })
      },
    })
  }

  // 沿用原有备选动作记组入口，不修改计划和历史记录。
  const startAlt = (move) => {
    if (generic) { startChosenAlternative(move, move.altId); return }
    const altEquipmentId = resolveEquipmentForMove(setsUpToDay, { profileId: profile.id, move: { id: move.altId }, gymMode })
    onOpenSet({ movementId: move.altId, equipmentId: altEquipmentId, day, ...intentFor(move) })
  }

  // 调休换天：今天没去成、想直接套用另一天的计划。覆盖只影响今天，不改周计划模板。
  const openOverride = () => {
    const options = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      value: weekday,
      label: `按${DAY_NAMES[weekday]}练（${planTitle(dayOfWeek(plan.scheme, weekday))}）`,
      badge: weekday === plan.naturalWeekday ? '今天' : '',
    }))
    if (overrideWeekday) options.push({ value: 'reset', label: '恢复今日原计划' })
    picker.open({
      title: '调休换天',
      options,
      onPick: (value) => {
        if (durableDay) return saveDayDecision({ type: 'override', value: value === 'reset' ? null : value })
        return updateDevice({ dayOverrides: value === 'reset' ? clearDayOverride(device, profile.id, day) : rememberDayOverride(device, profile.id, day, value) })
      },
    })
  }

  // 自由加练：点触发栏 → 选动作（可搜索、可按部位筛）→ 直接进记组弹层。
  const startFree = () => {
    picker.open({
      title: freeTraining ? '选择动作' : '选择自由加练动作',
      movementList: true,
      enabledArchives: enabledArchiveIds(document, profile.id),
      options: recentMovementItems(freeOptions.items, document.sets, profile.id, day),
      filters: freeOptions.filters,
      searchPlaceholder: '搜索动作，或输入新动作名称',
      onPick: (movementId) => {
        const equipmentId = resolveEquipmentForMove(setsUpToDay, { profileId: profile.id, move: { id: movementId }, gymMode })
        onOpenSet({ movementId, equipmentId, day, planSlotId: null })
      },
      // 新建自定义动作：写进档案并给云同步记一笔，然后直接进记组弹层。
      onCreate: (name) => {
        const created = createCustomMovement({ document, name, commit: next => commit(next, { expectedDocument: document }), touch })
        if (!created) return
        const equipmentId = resolveEquipmentForMove(setsUpToDay, { profileId: profile.id, move: { id: created.id }, gymMode })
        onOpenSet({ movementId: created.id, equipmentId, day, planSlotId: null })
      },
    })
  }

  // A row's + may continue that exact series within this workout, even if the
  // map is hidden. Never use a private device from someone else's history or
  // override a machine the user explicitly switched to. SetSheet checks again.
  const addFromRow = (row, movementId, equipmentId, intent = {}) => {
    const ctx = { movementId, equipmentId, day, ...intent }
    const session = trialSessionFor(device, profile.id).active
    const active = trialSession && isToday && trialSessionFresh(session) ? session : null
    if (active?.day === day && row?.profileId === profile.id && row.day === day &&
      active.ids.includes(row.id) && isCountablePlanSet(row) && !hasUncertainLoadNote(row) &&
      canonicalMovementId(row.movementId, document) === canonicalMovementId(movementId, document) &&
      (row.planSlotId ?? null) === (intent.planSlotId ?? null) &&
      (generic || (row.equipmentId || '') === equipmentId)) {
      ctx.repeatFromId = row.id
      ctx.equipmentId = row.equipmentId || ''
      ctx.mode = row.mode
      ctx.perSide = Boolean(row.perSide)
      ctx.loadContext = row.loadContext || ''
    }
    onOpenSet(ctx)
  }
  // + is the only visible add-set entry. It opens the editable form with
  // the safe current-session reference; keep the temporary undo independently.
  const undoControls = (rows) => rows.some(row => row.id === trialSession?.undoId) && <div className="trial-repeat-controls">
    <button type="button" className="text-btn" onClick={trialSession.onUndo}>撤销</button>
  </div>

  // 今日计划外的已练动作：自由加练记完第 1 组就固定在今日列表里，直接点「记一组」续加，不用再回动作库搜一遍。
  const { freeGroups, freeIndex, freeRows } = useMemo(() => {
    const plannedSetIds = new Set(plan.moves.flatMap(entry => entry.rows.map(row => row.id)))
    const groups = []
    const index = new Map()
    for (const set of todaySets) {
      const key = canonicalMovementId(set.movementId)
      if (plannedSetIds.has(set.id)) continue
      if (!index.has(key)) {
        index.set(key, groups.length)
        groups.push([])
      }
      groups[index.get(key)].push(set)
    }
    return { freeGroups: groups, freeIndex: index, freeRows: groups.flat() }
  }, [plan.moves, todaySets])
  const reusableIds = useMemo(() => {
    if (!(generic && isToday && !plan.moves.length)) return []
    const knownOptions = new Set(moveOptions.map(option => option.id))
    return lastSessionMovements(document.sets, profile.id, day).filter(id => knownOptions.has(id) &&
      !plan.moves.some(entry => canonicalMovementId(entry.move.id) === id || canonicalMovementId(entry.move.altId) === id || canonicalMovementId(plannedAlternative(entry.move)) === id) &&
      !freeIndex.has(id))
  }, [generic, isToday, plan.moves, document.sets, profile.id, day, moveOptions, freeIndex, decisions])
  const repeatSelected = device.repeatTrainingDay?.[profile.id] === day
  const repeatMovements = () => {
    const next = { ...device.repeatTrainingDay }
    if (repeatSelected) delete next[profile.id]
    else next[profile.id] = day
    updateDevice({ repeatTrainingDay: next })
  }

  const remove = (kind, id) => {
    const field = kind === 'set' ? 'sets' : 'sports'
    const row = document[field].find(entry => entry.id === id && entry.profileId === profile.id && entry.day === day)
    if (confirmation?.id !== id || confirmation?.kind !== kind) {
      if (row) setConfirmation({ id, kind, row, profileId: profile.id, day })
      return
    }
    setConfirmation(null)
    if (confirmation.profileId !== profile.id || confirmation.day !== day || !row || !sameEntry(row, confirmation.row)) {
      showToast('记录已更新或删除，请重新核对后再操作')
      return
    }
    commit(withoutRecord(document, kind, id), { expectedDocument: document })
  }

  if (previewOnly) return (
    <div className="stack today-view">
      <header className="card day-head">
        <div className="day-line1">
          <button type="button" className="day-date" aria-haspopup="dialog" onClick={() => date.open({ value: day, onPick: onDay })}>
            <span>{listDate(day)} · {DAY_NAMES[scheduled.naturalWeekday]}</span><Icon name="chevronDown" size={14} />
          </button>
          <span className="t-sub">计划预览</span>
        </div>
        <h2 className="t-head">{planTitle(scheduled.day)}</h2>
        {scheduled.moves.length > 0 && <p className="t-sub">{scheduled.moves.length} 个动作{total > 0 && ` · ${total} 组`}</p>}
      </header>
      {scheduled.moves.length > 0 && <section className="card moves" aria-label="计划动作">
        {scheduled.moves.map(({ move, target }) => <div className="future-move" key={move.id}><strong>{move.name}</strong><span className="t-sub">{move.target || (target ? `${target} 组` : '')}</span></div>)}
      </section>}
      {displayPlanNote(scheduled.day.note) && <p className="t-sub">{displayPlanNote(scheduled.day.note)}</p>}
      {date.current && <DateSheet {...date.current} open={date.isOpen} onClose={date.close} />}
    </div>
  )

  return (
    <div className="stack today-view">
      <header className="card day-head">
        <div className="day-line1">
          {/* 点日期直出日期弹层：选完即切日期，不再先展开一行原生日期框。日期行永远写日历上的星期几。 */}
          <button type="button" className="day-date" aria-haspopup="dialog" onClick={() => date.open({ value: day, onPick: onDay })}>
            <span>{listDate(day)} · {DAY_NAMES[plan.naturalWeekday]}</span>
            <Icon name="chevronDown" size={14} />
          </button>
          {!recordView && !unconfigured && <button type="button" className="text-btn day-override" onClick={openOverride} aria-label="调休换天">换天</button>}
        </div>
        {!recordView && overrideWeekday && <p className="t-sub override-hint">按{DAY_NAMES[overrideWeekday]}计划练</p>}
        <div className="day-summary-group">
        <div className="day-line2">
          <h2 className="t-head">{recordView ? todaySets.length || sports.length ? historyTitle({ sets: todaySets, sports }) : '无训练记录' : freeTraining ? '自由训练' : planTitle(plan.day)}</h2>
          {(recordView || freeTraining) && todaySets.length > 0 && <span className="day-count" data-breakdown={warmupToday ? true : undefined}><strong>{completedToday}</strong><span className="day-count-unit">{warmupToday ? ` 组 · ${warmupToday} 组热身` : ' 组'}</span></span>}
          {/* 进行中显示实际计入计划的组数；达标后显示当天全部有效工作组与完成图标。 */}
          {!plan.day.isFreeDay && total > 0 && (
            <span className={full ? 'day-count is-full' : 'day-count'}>
              <strong>{full ? completedToday : done}</strong>
              <span className="day-count-unit">{full ? ' 组' : ` / ${total} 组`}</span>
              {full && <span className={currentFeedback?.dayComplete ? 'day-complete-mark is-fresh' : 'day-complete-mark'} role="img" aria-label={isToday ? '今日计划已完成' : '计划已完成'}><Icon name="check" size={20} className="day-complete-check" /></span>}
            </span>
          )}
        </div>
        {!plan.day.isFreeDay && total > 0 && !full && completedToday !== done && <p className="t-cap day-coverage">有效 {completedToday} 组{warmupToday > 0 ? ` · 热身 ${warmupToday} 组` : ""}</p>}
        {recordView && (todaySets.length > 0 || sports.length > 0) && <p className="t-sub">{[freeGroups.length ? `${freeGroups.length} 个动作` : '', sports.length ? `${sports.length} 项其他运动` : ''].filter(Boolean).join(' · ')}</p>}
        {/* 计划日一个动作都没有时不画「0 / 0 组」和空进度条：没有目标，就没有进度可言。 */}
        {!plan.day.isFreeDay && total > 0 && (
          <div className="day-progress-wrap">
            <div className="day-progress" role="progressbar" aria-label="今日计划进度" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
              <i className={full ? 'is-full' : undefined} style={{ width: `${percent}%` }} />
            </div>
          </div>
        )}
          {incomplete && total > 0 && !plan.day.isFreeDay && <button type="button" className="day-progress-hit" aria-label={`定位未完成动作，已完成 ${done}/${total} 组`} onClick={jumpToIncomplete} />}
        </div>
      </header>

      {plan.day.isFreeDay && !unconfigured && (
        <section className="card rest-card">
          <MascotIllustration mood="rest" size={112} />
          <p className="t-sub">好好休息，也是训练的一部分。</p>
        </section>
      )}

      {!recordView && (plan.moves.length > 0 || (!generic && freeGroups.length > 0)) && (
        <div className="today-manage-head">
          <span className="t-sub">训练动作</span>
          <button type="button" className="today-manage-toggle" aria-pressed={managing} onClick={() => setManaging((value) => !value)}>{managing ? '完成' : '管理'}</button>
        </div>
      )}

      {plan.moves.length > 0 && (
        <section className="card moves" aria-label="今日动作">
          {activeMoves.map(({ move, done: moveDone, target, rows, canAlt }) => {
            const alternative = plannedAlternative(move)
            const actualMovementId = alternative || move.id
            const actualName = alternative ? movementName(alternative, document.movements) : move.name
            const equipmentId = generic ? '' : equipmentSupports(subs[move.id], move.id) ? subs[move.id] : resolveEquipmentForMove(setsUpToDay, { profileId: profile.id, move, gymMode })
            const item = EQUIPMENT_BY_ID[equipmentId]
            const substituted = generic ? Boolean(alternative) : subs[move.id] != null && subs[move.id] !== defaultEquipmentForDay(setsUpToDay, { profileId: profile.id, move, day, gymMode })
            const last = generic ? [...rows].reverse().find(row => canonicalMovementId(row.movementId) === canonicalMovementId(actualMovementId)) : rows.at(-1)
            const rowFeedback = feedbackForRows(currentFeedback, rows, { profileId: profile.id, day })
            const lastText = last ? describeSet(last,{missingAsDash:true}) : alternative ? '仅替代今天计划' : plannedTargetText(move.target, target)
            const hasRecords = rows.length > 0
            const expanded = hasRecords && openMoves.has(move.id)
            const openOrExpand = () => hasRecords ? toggleMove(move.id) : addFromRow(last, actualMovementId, equipmentId, intentFor(move))
            const detailLabel = `${actualName}，${hasRecords ? '查看已记录组' : '打开记组'}`
            const Main = item ? "div" : "button"
            const Detail = item ? "button" : "div"
            return (
              <article className="move" key={move.id} ref={node => { if (node) moveNodes.current.set(move.id, node); else moveNodes.current.delete(move.id) }}>
                <div className="move-line">
                  <Main className={"move-main"+(!item?" move-main-unified":"")} {...(!item?{type:"button",onClick:openOrExpand,"aria-expanded":hasRecords?expanded:undefined,"aria-label":detailLabel}:{})}>
                    <div className="move-heading">
                      {item ? <button
                        type="button"
                        className="move-title"
                        aria-expanded={item || !hasRecords ? undefined : expanded}
                        aria-label={item ? `定位 ${actualName}` : detailLabel}
                        onClick={item ? () => onLocate(equipmentId, move.id, intentFor(move)) : openOrExpand}
                      >
                        <h3 className="move-name">{actualName}</h3>
                      </button> : <h3 className="move-name">{actualName}</h3>}
                    </div>
                    <Detail className="move-detail" {...(item?{type:"button","aria-expanded":hasRecords?expanded:undefined,"aria-label":detailLabel,onClick:openOrExpand}:{})}>
                      <MoveMeta text={lastText} planned={!last} feedback={last?.id === rowFeedback?.setId ? rowFeedback : null} />
                      <SetProgress done={moveDone} target={target} feedback={rowFeedback} warmups={rows.filter(set => set.setType === "warmup" && !pendingSet(set)).length} />
                      {substituted && <span className="tag move-sub">{alternative ? `原计划：${move.name}` : '已替换'}</span>}
                    </Detail>
                  </Main>
                  <div className="move-icons">
                    <button
                      type="button"
                      className="add-set"
                      aria-label={`${actualName}，记一组`}
                      onClick={() => addFromRow(last, actualMovementId, equipmentId, intentFor(move))}
                    >
                      <Icon name="plus" size={18} />
                    </button>
                  </div>
                </div>
                {undoControls(rows)}
                {rows.length > 0 && <MotionCollapse key={`rows:${profile.id}:${day}`} open={expanded}>
                  <SetRows reviews={trialSession?.reviews} onReview={trialSession?.onReview} rows={rows} sets={document.sets} equipmentId={equipmentId} planMovementId={actualMovementId} customMovements={document.movements} confirmId={confirmation?.kind === 'set' ? confirmId : ''} onEdit={(id) => onOpenSet({ editId: id })} onRemove={(id) => remove('set', id)} />
                </MotionCollapse>}
                <MotionCollapse key={`manage:${profile.id}:${day}`} open={managing}><MoveActions generic={generic} canReplace move={canAlt ? move : { ...move, altId: undefined }} substituted={substituted} canSkip onReplace={() => replaceMove(move, equipmentId)} onReset={() => clearSub(move)} onAlt={() => startAlt(move)} onSkip={() => skipMove(move.id)} /></MotionCollapse>
              </article>
            )
          })}
          {/* 跳过的动作折叠在卡片底部：浅色小字 + 一键恢复，恢复后立刻回到进度里。 */}
          {managing && skippedMoves.length > 0 && (
            <ul className="skip-list" aria-label="今日已跳过的动作">
              {skippedMoves.map(({ move }) => (
                <li key={move.id}>
                  <span className="t-sub">已跳过：{move.name}</span>
                  <button type="button" className="text-btn" onClick={() => unskipMove(move.id)} aria-label={`恢复 ${move.name}`}>恢复</button>
                </li>
              ))}
            </ul>
          )}
          {skippedMoves.filter(entry => entry.rows.length > 0).map(({ move, rows }) => (
            <div key={move.id} aria-label={`${move.name} 已记录组`}>
              <p className="t-sub">{move.name} · 已记录 {rows.length} 组</p>
              <SetRows reviews={trialSession?.reviews} onReview={trialSession?.onReview} rows={rows} sets={document.sets} equipmentId="" planMovementId={move.id} customMovements={document.movements}
                confirmId={confirmation?.kind === 'set' ? confirmId : ''} onEdit={id => onOpenSet({ editId: id })} onRemove={id => remove('set', id)} />
            </div>
          ))}
        </section>
      )}

      {reusableIds.length > 0 && <>
        <button type="button" className="btn btn-ghost block repeat-training-toggle" aria-expanded={repeatSelected} onClick={repeatMovements}>{repeatSelected ? '收起上次训练动作' : '复用上次训练动作'}<Icon name="chevronDown" size={16} /></button>
        {repeatSelected && <section className="card stack" aria-label="上次训练动作">
          {reusableIds.map(id => <div className="row" key={id}>
            <span>{movementName(id, document.movements)}</span>
            <button type="button" className="text-btn" onClick={() => onOpenSet({ movementId:id, equipmentId:'', day, planSlotId:null })}>记一组</button>
          </div>)}
        </section>}
      </>}

      {!recordView && <div className={freeTraining && todaySets.length === 0 ? 'today-extra-actions initial-free-actions' : 'today-extra-actions'} role="group" aria-label="补充训练">
        <button type="button" onClick={startFree} aria-label={freeTraining ? '添加动作' : '选择自由加练动作'}><Icon name="plus" size={16} />{freeTraining ? '添加动作' : '自由加练'}</button>
        <button type="button" onClick={() => onOpenSport({ day })} aria-label="记其他运动"><Icon name="plus" size={16} />其他运动</button>
      </div>}

      {(freeGroups.length > 0 || sports.length > 0) && <div className="card today-extras">
        {freeGroups.length > 0 && <section className="today-extra" aria-label={recordView || freeTraining ? '训练记录' : '自由加练'}>
          <div className="card-head">
            <h3 className="t-head">{recordView || freeTraining ? '训练记录' : '自由加练'}</h3>
            {!recordView && !freeTraining && <span className="free-total">{`共 ${freeRows.filter(isCountablePlanSet).length} 组`}</span>}
          </div>
          {freeGroups.length > 0 && (
            <div className="free-moves" aria-label={recordView ? '历史动作' : '今日自由加练'}>
              {freeGroups.map((rows) => {
                // 续加就接着今天最后一组的那台器械、那个动作 id 记：组序与对齐序列才和记组弹层一致。
                const last = rows[rows.length - 1]
                const rowFeedback = feedbackForRows(currentFeedback, rows, { profileId: profile.id, day })
                const movementId = last.movementId
                const knownMovement = typeof movementId === 'string' && Boolean(movementId.trim())
                const name = knownMovement ? movementName(movementId, document.movements) : '未识别动作'
                const explicit = usesExplicitPlanIntent(profile) || usesVersionedPlanIntent(last)
                const freeMoveKey = `free:${knownMovement ? canonicalMovementId(movementId) : last.id}`
                // For explicit-intent profiles, a same-name free group cannot
                // inherit or reset the unrelated planned row's device override.
                const freeEquipmentOverride = explicit ? undefined : subs[movementId]
                const equipmentId = !knownMovement ? '' : recordView ? last.equipmentId : generic ? '' : equipmentSupports(freeEquipmentOverride, movementId) ? freeEquipmentOverride : equipmentSupports(last.equipmentId, movementId) ? last.equipmentId : resolveEquipmentForMove(setsUpToDay, { profileId: profile.id, move: { id: movementId }, gymMode })
                const item = EQUIPMENT_BY_ID[equipmentId]
                const move = { id: movementId, name }
                const substituted = knownMovement && !recordView && freeEquipmentOverride != null && freeEquipmentOverride !== defaultEquipmentForDay(setsUpToDay, { profileId: profile.id, move, day, free: true, gymMode })
                const locate = Boolean(item && !recordView)
                const Main = locate ? "div" : "button"
                const Detail = locate ? "button" : "div"
                return (
                  <article className="move" key={knownMovement ? canonicalMovementId(movementId) : `incomplete:${last.id}`}>
                    <div className="move-line">
                      <Main className={"move-main"+(!locate?" move-main-unified":"")} {...(!locate?{type:"button",onClick:()=>toggleMove(freeMoveKey),"aria-expanded":openMoves.has(freeMoveKey),"aria-label":`${name}，查看已记录组`}:{})}>
                        <div className="move-heading">
                          {locate ? <button
                            type="button"
                            className="move-title"
                            aria-expanded={item && !recordView ? undefined : openMoves.has(freeMoveKey)}
                            aria-label={item && !recordView ? `定位 ${name}` : `${name}，查看已记录组`}
                            onClick={() => item && !recordView ? onLocate(equipmentId, movementId,{planSlotId:null}) : toggleMove(freeMoveKey)}
                          >
                            <h3 className="move-name">{name}</h3>
                          </button> : <h3 className="move-name">{name}</h3>}
                        </div>
                        <Detail className="move-detail" {...(locate?{type:"button","aria-expanded":openMoves.has(freeMoveKey),"aria-label":`${name}，查看已记录组`,onClick:()=>toggleMove(freeMoveKey)}:{})}>
                          <MoveMeta text={describeSet(last,{missingAsDash:true})} feedback={last.id === rowFeedback?.setId ? rowFeedback : null} />
                          <SetProgress done={rows.filter(isCountablePlanSet).length} target={0} feedback={rowFeedback} warmups={rows.filter(set => set.setType === "warmup" && !pendingSet(set)).length} />
                          {substituted && <span className="tag move-sub">已替换</span>}
                        </Detail>
                      </Main>
                      <div className="move-icons">
                        {knownMovement && <button type="button" className="add-set" aria-label={`${name}，记一组`} onClick={() => addFromRow(last, movementId, generic ? '' : equipmentId, { planSlotId: null })}>
                          <Icon name="plus" size={18} />
                        </button>}
                      </div>
                    </div>
                    {undoControls(rows)}
                    <MotionCollapse key={`rows:${profile.id}:${day}`} open={openMoves.has(freeMoveKey)}>
                      <SetRows reviews={trialSession?.reviews} onReview={trialSession?.onReview} rows={rows} sets={document.sets} equipmentId={equipmentId} confirmId={confirmation?.kind === 'set' ? confirmId : ''} onEdit={knownMovement ? (id) => onOpenSet({ editId: id }) : undefined} onRemove={(id) => remove('set', id)} />
                    </MotionCollapse>
                    {knownMovement && <MotionCollapse key={`manage:${profile.id}:${day}`} open={managing}><MoveActions generic={generic} move={{ id: movementId, name }} substituted={substituted} onReplace={() => replaceMove({ id: movementId, name }, equipmentId, false, explicit)} onReset={() => clearSub(move, true, explicit)} /></MotionCollapse>}
                  </article>
                )
              })}
            </div>
          )}
        </section>}

        {sports.length > 0 && <section className="today-extra" aria-label="其他运动">
          <div className="card-head">
            <h3 className="t-head">其他运动</h3>
          </div>
          {sports.length > 0 && (
            <ul className="record-list">
              {sports.map((sport) => (
                <li key={sport.id}>
                  <button type="button" className="record" onClick={() => onOpenSport({ id: sport.id })}>
                    <span>{sport.sportName}</span>
                    <span className="t-sub">{[sport.duration ? `${sport.duration} 分钟` : '', sport.note].filter(Boolean).join(' · ') || '已记录'}</span>
                  </button>
                  <button type="button" className={confirmation?.kind === 'sport' && confirmId === sport.id ? 'icon-btn is-danger is-confirm' : 'icon-btn is-danger'} onClick={() => remove('sport', sport.id)} aria-label={`删除 ${sport.sportName}`}>{confirmation?.kind === 'sport' && confirmId === sport.id ? '确认' : <Icon name="trash" size={18} />}</button>
                </li>
              ))}
            </ul>
          )}
        </section>}
      </div>}

      {recordView && <div className="today-extra-actions" role="group" aria-label="补充训练">
        <button type="button" onClick={startFree} aria-label="选择自由加练动作"><Icon name="plus" size={16} />补录动作</button>
        <button type="button" onClick={() => onOpenSport({ day })} aria-label="记其他运动"><Icon name="plus" size={16} />其他运动</button>
      </div>}

      {picker.current && <PickerSheet {...picker.current} onClose={picker.close} />}
      {date.current && <DateSheet {...date.current} open={date.isOpen} onClose={date.close} />}
    </div>
  )
}
