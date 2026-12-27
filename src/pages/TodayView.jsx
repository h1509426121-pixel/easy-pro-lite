import { displayPlanNote } from '../data/planTemplates.js'
import { enabledArchiveIds } from '../core/movementPresentation.js'
import { planTitle, historyTitle } from '../core/trainingTitle.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import '../ux-today.css'
import '../ux-friend-trial.css'
import { trialSessionFor, trialStartItems, trialPlanSlot } from '../core/friendTrialSession.js'

import { createCustomMovement } from '../components/createMovement.js'
import DateSheet from '../components/DateSheet.jsx'
import Icon from '../components/Icon.jsx'
import MotionCollapse from '../components/MotionCollapse.jsx'
import MascotIllustration from '../components/MascotIllustration.jsx'
import { movementPickerOptions, recentMovementItems } from '../components/movementPicker.js'
import PickerSheet from '../components/PickerSheet.jsx'
import { showToast } from '../components/toast.js'
import { DAY_NAMES, listDate, localDate } from '../core/date.js'
import { defaultEquipmentForDay, equipmentLabel, equipmentSupports, gymModeFor, resolveEquipmentForMove } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, defaultMode, describeSet, movementName, movementOptions } from '../core/movements.js'
import { dayOfWeek, isCountablePlanSet, lastSessionMovements, planCompletion, planSlotId, rememberDayAlternative, usesExplicitPlanIntent } from '../core/plans.js'
import { dayDecisionProjection, updateGenericDayDecision, usesDurableDayDecisions } from '../core/dayPlanState.js'
import { isPendingTrainingSet as pendingSet } from '../core/dataProgress.js'
import { withoutRecord } from '../core/schema.js'
import { sameEntry } from '../core/entryDraft.js'
import { orderedSets, ordinalOnDay, preferredMode, activeTrialRepeatDraft } from '../core/setReference.js'
import { feedbackForRows } from '../core/trainingFeedback.js'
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
const completionLabel = rows => {
  const complete = rows.filter(isCountablePlanSet).length
  const pending = rows.filter(pendingSet).length
  return { complete, pending }
}
function SetRows({ rows, sets, equipmentId, planMovementId, customMovements, confirmId, onEdit, onRemove, generic = false, stage1 = false }) {
  return (
    <ul className="record-list set-rows">
      {rows.map((set, index) => {
        // 组序与记组弹层一致：试用版按动作连续计数；原有档案仍按器械及计重方式分组。
        const ordinal = ordinalOnDay(sets, set, {stage1}) || index + 1
        // 换过器械时，和当前这台不同的记录行标出器械名称：否则两行「第 1 组 31 kg × 10 次」一模一样，分不清是哪台。
        const rowItem = EQUIPMENT_BY_ID[set.equipmentId]
        const onOther = rowItem && set.equipmentId !== equipmentId
        const otherMove = planMovementId && canonicalMovementId(planMovementId) !== canonicalMovementId(set.movementId)
        const actualName = set.movementName || movementName(set.movementId, customMovements || [])
        return (
          <li key={set.id}>
            <button type="button" className="record" disabled={!onEdit} onClick={onEdit ? () => onEdit(set.id) : undefined}>
              <span className="equipment-record-title">第 {ordinal} 组{otherMove && <span className="tag">{actualName}</span>}{onOther && <span className="tag">{equipmentLabel(rowItem)}</span>}</span>
              <span className="t-sub">{describeSet(set)}{generic && pendingSet(set) && <span className="pending-set-label"> · 待补</span>}</span>
            </button>
            <button type="button" className={confirmId === set.id ? 'icon-btn is-danger is-confirm' : 'icon-btn is-danger'} onClick={() => onRemove(set.id)} aria-label={`删除第 ${ordinal} 组`}>{confirmId === set.id ? '确认' : <Icon name="close" size={18} />}</button>
          </li>
        )
      })}
    </ul>
  )
}

/** 数字区与短条分栏，计划组和自由加练统一单位；超额组照常显示。 */
export function SetProgress({ done, target, feedback, pending = 0 }) {
  return (
    <span className="set-progress">
      <span className="set-progress-text">{target ? `${done}/${target} 组` : `${done} 组`}{pending > 0 && <span className="pending-set-label"> · {pending} 组待补</span>}</span>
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
export default function TodayView({ feedback, day, onDay, onLocate, onOpenSet, onOpenReplace, onOpenSport, openPicker, openDate, showPlanSetup = false, onChoosePlan, onOpenWeek, trialSession = null }) {
  const { document, profile, device, commit, updateDevice, touch } = useStore()
  const gymMode = gymModeFor(device, profile)
  const generic = gymMode === 'generic'
  const currentFeedback = feedback?.profileId === profile.id && feedback?.day === day ? feedback : null
  const picker = usePicker(openPicker)
  const date = usePicker(openDate)
  // 通用档案的当日决定随训练档案备份；旧映射档案仍使用原本的本机设置。
  const decisions = dayDecisionProjection(document, device, profile.id, day)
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
  const moveOptions = useMemo(() => movementOptions(document.movements, { gymMode }), [document.movements, gymMode])
  const freeOptions = useMemo(() => movementPickerOptions(moveOptions, { gymMode }), [moveOptions, gymMode])
  const todaySets = orderedSets(document.sets.filter((set) => set.profileId === profile.id && set.day === day))
  const sports = document.sports.filter((sport) => sport.profileId === profile.id && sport.day === day)
  const today = localDate()
  // 这一页也能翻到别的日期（补录、看历史），文案里的「今天」只在真的是今天时才说。
  const isToday = day === today
  // 过去与已有未来实际记录只看事实，不用当前周计划反向推断。
  const recordView = day < today || (day > today && (todaySets.length > 0 || sports.length > 0))
  const previewOnly = day > today && !recordView
  const unconfigured = profile.gymMode === 'generic' && isToday && showPlanSetup
  const emptyFreeTraining = unconfigured && !todaySets.length && !sports.length
  const countGeneric = profile.gymMode === 'generic'
  const todayCounts = countGeneric ? completionLabel(todaySets) : { complete: todaySets.length, pending: 0 }
  const plan = recordView ? { ...scheduled, day: { isFreeDay: false, moves: [] }, moves: [] } : scheduled
  // 不改周计划模板，通用档案按具体方案和当天槽位保存。
  const skippedForDay = decisions.skippedForDay
  const activeMoves = plan.moves.filter((entry) => !skippedForDay[entry.move.id])
  const skippedMoves = plan.moves.filter((entry) => skippedForDay[entry.move.id])
  // 被跳过的动作不计入当天目标，也不再拖累进度；全部跳过时不算「已完成」。
  const { total, done, extra, allDone, percent, full } = planCompletion(activeMoves)
  const moveNodes = useRef(new Map())
  const incomplete = isToday ? nextIncompleteMove(activeMoves) : null
  const ProgressCount = incomplete ? 'button' : 'span'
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
  const intentFor = (move) => generic || usesExplicitPlanIntent(profile) ? { planSlotId: slotFor(move) } : {}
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
  const clearSub = (move, free = false) => {
    if (free && usesExplicitPlanIntent(profile)) return
    if (generic) { if (!free) setAlternative(move, ''); return }
    const equipmentId = defaultEquipmentForDay(document.sets, { profileId: profile.id, move, day, free, gymMode })
    // 固定回当天默认；直接删除覆盖值会再选中刚用过的替换器械。
    rememberSub(move.id, equipmentId)
  }

  const startChosenAlternative = (move, movementId, source = document) => {
    if (setAlternative(move, movementId, source) === false) return
    onOpenSet({ movementId, equipmentId: '', day, ...intentFor(move) })
  }

  const replaceMove = (move, equipmentId, fromPlan = true) => {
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
      ...(fromPlan ? intentFor(move) : {}),
      onPick: (picked) => {
        if (fromPlan || !usesExplicitPlanIntent(profile)) rememberSub(move.id, picked)
        onOpenSet({ movementId: move.id, equipmentId: picked, day, ...(fromPlan ? intentFor(move) : {}) })
      },
    })
  }

  // 沿用原有备选动作记组入口，不修改计划和历史记录。
  const startAlt = (move) => {
    if (generic) { startChosenAlternative(move, move.altId); return }
    const altEquipmentId = resolveEquipmentForMove(document.sets.filter(set => set.day <= day), { profileId: profile.id, move: { id: move.altId }, gymMode })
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

  const trialIntent = movementId => trialSession && isToday ? {
    planSlotId: trialPlanSlot(activeMoves.map(({move}) => ({ actualId: plannedAlternative(move) || move.id, slotId: slotFor(move) })), movementId, canonicalMovementId)
  } : {}
  // 自由加练：点触发栏 → 选动作（可搜索、可按部位筛）→ 直接进记组弹层。
  const startFree = () => {
    picker.open({
      title: countGeneric && unconfigured ? '选择动作' : '选择自由加练动作',
      movementList: true,
      enabledArchives: enabledArchiveIds(document, profile.id),
      options: recentMovementItems(freeOptions.items, document.sets, profile.id, day),
      filters: freeOptions.filters,
      searchPlaceholder: '搜索动作，或输入新动作名称',
      onPick: (movementId) => {
        const equipmentId = resolveEquipmentForMove(document.sets.filter(set => set.day <= day), { profileId: profile.id, move: { id: movementId }, gymMode })
        onOpenSet({ movementId, equipmentId, day, ...trialIntent(movementId) })
      },
      // 新建自定义动作：写进档案并给云同步记一笔，然后直接进记组弹层。
      onCreate: (name) => {
        const created = createCustomMovement({ document, name, commit: next => commit(next, { expectedDocument: document }), touch })
        if (!created) return
        const equipmentId = resolveEquipmentForMove(document.sets.filter(set => set.day <= day), { profileId: profile.id, move: { id: created.id }, gymMode })
        onOpenSet({ movementId: created.id, equipmentId, day })
      },
    })
  }

  const trialStartMovement = movementId => onOpenSet({ movementId, equipmentId: '', day, profileId: profile.id, ...trialIntent(movementId) })
  const trialRepeat = (row, slot = null) => {
    if (!trialSession || !isToday || !row || (row.planSlotId ?? null) !== slot || !isCountablePlanSet(row) ||
      /待确认|待补|估计|待核|回忆/.test(row.note || '')) return null
    const active = trialSessionFor(device,profile.id).active
    if (!active?.ids.includes(row.id)) return null
    return activeTrialRepeatDraft(document, { profileId: profile.id, day, movementId: row.movementId,
      equipmentId: row.equipmentId || '', mode: row.mode, perSide: Boolean(row.perSide),
      loadContext: row.loadContext || '', planSlotId: slot },active)
  }
  const repeatControls = (draft, name, rows) => (draft || rows.some(row => row.id === trialSession?.undoId)) && <div className="trial-repeat-controls">
    {rows.some(row => row.id === trialSession?.undoId) && <button type="button" className="text-btn" onClick={trialSession.onUndo}>撤销</button>}
    {draft && <button type="button" className="trial-repeat" aria-label={`${name}，再记一组与刚才相同`}
        onClick={() => trialSession.onRepeat(draft, document)}>再记一组</button>}
  </div>

  // 今日计划外的已练动作：自由加练记完第 1 组就固定在今日列表里，直接点「记一组」续加，不用再回动作库搜一遍。
  const plannedSetIds = new Set(plan.moves.flatMap(entry => entry.rows.map(row => row.id)))
  const freeGroups = []
  const freeIndex = new Map()
  for (const set of todaySets) {
    const key = canonicalMovementId(set.movementId)
    if (plannedSetIds.has(set.id)) continue
    if (!freeIndex.has(key)) {
      freeIndex.set(key, freeGroups.length)
      freeGroups.push([])
    }
    freeGroups[freeIndex.get(key)].push(set)
  }
  const freeCounts = countGeneric ? completionLabel(freeGroups.flat()) : { complete: freeGroups.reduce((sum, rows) => sum + rows.length, 0), pending: 0 }
  const knownOptions = new Set(moveOptions.map(option => option.id))
  const reusableIds = generic && isToday && !plan.moves.length ? lastSessionMovements(document.sets, profile.id, day).filter(id => knownOptions.has(id) &&
    !plan.moves.some(entry => canonicalMovementId(entry.move.id) === id || canonicalMovementId(entry.move.altId) === id || canonicalMovementId(plannedAlternative(entry.move)) === id) &&
    !freeIndex.has(id)) : []
  const repeatSelected = device.repeatTrainingDay?.[profile.id] === day
  const repeatMovements = () => updateDevice({ repeatTrainingDay: { ...device.repeatTrainingDay, [profile.id]: day } })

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
    <div className={`stack today-view${countGeneric ? " ux-generic-today" : ""}`}>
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
    <div className={`stack today-view${countGeneric ? " ux-generic-today" : ""}`}>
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
        <div className="day-line2">
          <h2 className="t-head">{recordView ? todaySets.length || sports.length ? historyTitle({ sets: todaySets, sports }) : '无训练记录' : unconfigured ? '自由训练' : planTitle(plan.day)}</h2>
          {(recordView || unconfigured) && todaySets.length > 0 && <span className="day-count"><strong>{todayCounts.complete}</strong><span className="day-count-unit"> 组{countGeneric && !trialSession ? '完成' : ''}</span></span>}
          {/* 超额完成时不写「10 / 9 组」这种看着像出错的数字：进度封顶，再单独说明多练了几组。 */}
          {!plan.day.isFreeDay && total > 0 && (
            <ProgressCount className={full ? 'day-count is-full' : 'day-count'} {...(incomplete ? { type: 'button', onClick: jumpToIncomplete, 'aria-label': `定位未完成动作，已完成 ${done}/${total} 组` } : {})}>
              <strong>{done}</strong>
              <span className="day-count-unit">{extra > 0 ? ` / ${total} 组 · 多练 ${extra} 组` : ` / ${total} 组`}</span>
            </ProgressCount>
          )}
        </div>
        {recordView && (todaySets.length > 0 || sports.length > 0) && <p className="t-sub">{[freeGroups.length ? `${freeGroups.length} 个动作` : '', sports.length ? `${sports.length} 项其他运动` : ''].filter(Boolean).join(' · ')}</p>}
        {countGeneric && todayCounts.pending > 0 && <button type="button" className="text-btn today-pending" onClick={() => onOpenSet({ editId: todaySets.filter(pendingSet).at(-1).id })} >{trialSession ? `补齐 ${todayCounts.pending} 组` : <>{todayCounts.pending} 组待补 · 补记</>}</button>}
        {/* 计划日一个动作都没有时不画「0 / 0 组」和空进度条：没有目标，就没有进度可言。 */}
        {!plan.day.isFreeDay && total > 0 && (
          <div className="day-progress-wrap">
            <div className="day-progress" role="progressbar" aria-label="今日计划进度" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
              <i className={full ? 'is-full' : undefined} style={{ width: `${percent}%` }} />
            </div>
            {incomplete && <button type="button" className="day-progress-hit" aria-label="定位未完成动作" onClick={jumpToIncomplete} />}
          </div>
        )}
        {allDone && (
          <div className={currentFeedback?.dayComplete ? 'day-complete is-fresh' : 'day-complete'}>
            <MascotIllustration mood="completed" size={24} />
            <span>{isToday ? '今日计划已完成' : '计划已完成'}</span>
          </div>
        )}
      </header>

      {isToday && trialSession?.remind && <section className="card trial-inline" role="status">
        <strong>上次训练还没结束</strong>
        <div className="trial-inline-actions">
          <button className="text-btn" type="button" onClick={trialSession.onEnd}>结束训练</button>
          <button className="btn btn-primary" type="button" onClick={trialSession.onContinue}>继续记录</button>
        </div>
      </section>}
      {isToday && trialSession?.reviews?.length > 0 && <section className="card trial-inline" aria-label="确认训练动作">
        <strong>确认训练动作</strong>
        {trialSession.reviews.map(review => <div key={review.id} className="trial-review-item">
          <span>{review.name} · 待确认</span>
          {review.options.map(item => <button key={item.slotId} type="button" className="text-btn" onClick={()=>trialSession.onReview(review,item.slotId)}>{item.name}</button>)}
          <button type="button" className="text-btn" onClick={()=>trialSession.onReview(review,null)}>自由训练</button>
        </div>)}
      </section>}
      {isToday && trialSession?.offer && <section className="card trial-inline">
        <strong>注册后换手机也不丢</strong>
        <div className="trial-inline-actions">
          <button type="button" className="text-btn" onClick={trialSession.onSkip}>暂时跳过</button>
          <button type="button" className="btn btn-primary" onClick={trialSession.onRegister}>注册账号</button>
        </div>
      </section>}
      {emptyFreeTraining && trialSession && <section className="card trial-start" aria-label="选择动作">
        {trialStartItems(recentMovementItems(freeOptions.items, document.sets, profile.id, day)).map(item =>
          <button className="trial-start-row" type="button" key={item.value} onClick={()=>trialStartMovement(item.value)}>
            <span>{item.label}</span><Icon name="plus" size={18} />
          </button>)}
        <button type="button" className="btn btn-primary block" onClick={startFree}>查找动作</button>
        <button type="button" className="text-btn trial-plan" onClick={onChoosePlan || onOpenWeek}>建立训练计划</button>
      </section>}
      {emptyFreeTraining && !trialSession && <section className="card stack free-training-start" aria-label="首次训练">
        <button type="button" className="btn btn-primary block" onClick={startFree}>开始训练</button>
        <button type="button" className="text-btn free-plan-choice" onClick={onChoosePlan || onOpenWeek}>建立训练计划</button>
      </section>}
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
            const equipmentId = generic ? '' : equipmentSupports(subs[move.id], move.id) ? subs[move.id] : resolveEquipmentForMove(document.sets.filter(set => set.day <= day), { profileId: profile.id, move, gymMode })
            const item = EQUIPMENT_BY_ID[equipmentId]
            const substituted = generic ? Boolean(alternative) : subs[move.id] != null && subs[move.id] !== defaultEquipmentForDay(document.sets, { profileId: profile.id, move, day, gymMode })
            const last = generic ? [...rows].reverse().find(row => canonicalMovementId(row.movementId) === canonicalMovementId(actualMovementId)) : rows.at(-1)
            const rowFeedback = feedbackForRows(currentFeedback, rows, { profileId: profile.id, day })
            const lastText = last ? describeSet(last) : alternative ? '仅替代今天计划' : plannedTargetText(move.target, target)
            const expanded = openMoves.has(move.id)
            const repeatDraft = trialRepeat(last, slotFor(move))
            return (
              <article className="move" key={move.id} ref={node => { if (node) moveNodes.current.set(move.id, node); else moveNodes.current.delete(move.id) }}>
                <div className="move-line">
                  <div className="move-main">
                    <div className="move-heading">
                      <button
                        type="button"
                        className="move-title"
                        aria-expanded={item ? undefined : expanded}
                        aria-label={item ? `定位 ${actualName}` : `${actualName}，查看已记录组`}
                        onClick={() => item
                          ? usesExplicitPlanIntent(profile) ? onLocate(equipmentId, move.id, intentFor(move)) : onLocate(equipmentId, move.id)
                          : toggleMove(move.id)}
                      >
                        <h3 className="move-name">{actualName}</h3>
                      </button>
                    </div>
                    <button type="button" className="move-detail" aria-expanded={expanded} aria-label={`${actualName}，查看已记录组`} onClick={() => toggleMove(move.id)}>
                      <MoveMeta text={lastText} planned={!last} feedback={last?.id === rowFeedback?.setId ? rowFeedback : null} />
                      <SetProgress done={moveDone} target={target} feedback={rowFeedback} pending={countGeneric ? rows.filter(pendingSet).length : 0} />
                      {substituted && <span className="tag move-sub">{alternative ? `原计划：${move.name}` : '已替换'}</span>}
                    </button>
                  </div>
                  <div className="move-icons">
                    <button
                      type="button"
                      className="add-set"
                      aria-label={`${actualName}，记一组`}
                      onClick={() => onOpenSet({ movementId: actualMovementId, equipmentId, day, ...intentFor(move) })}
                    >
                      <Icon name="plus" size={18} />
                    </button>
                  </div>
                </div>
                {repeatControls(repeatDraft, actualName, rows)}
                {rows.length > 0 && <MotionCollapse key={`rows:${profile.id}:${day}`} open={expanded}>
                  <SetRows stage1={countGeneric && Boolean(trialSession)} generic={countGeneric} rows={rows} sets={document.sets} equipmentId={equipmentId} planMovementId={actualMovementId} customMovements={document.movements} confirmId={confirmation?.kind === 'set' ? confirmId : ''} onEdit={(id) => onOpenSet({ editId: id })} onRemove={(id) => remove('set', id)} />
                </MotionCollapse>}
                <MotionCollapse key={`manage:${profile.id}:${day}`} open={managing}><MoveActions generic={generic} canReplace move={canAlt ? move : { ...move, altId: undefined }} substituted={substituted} canSkip onReplace={() => replaceMove(move, equipmentId)} onReset={() => clearSub(move)} onAlt={() => startAlt(move)} onSkip={() => skipMove(move.id)} /></MotionCollapse>
              </article>
            )
          })}
          {/* 跳过的动作折叠在卡片底部：浅色小字 + 一键恢复，恢复后立刻回到进度里。 */}
          {skippedMoves.length > 0 && (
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
              <SetRows stage1={countGeneric && Boolean(trialSession)} generic={countGeneric} rows={rows} sets={document.sets} equipmentId="" planMovementId={move.id} customMovements={document.movements}
                confirmId={confirmation?.kind === 'set' ? confirmId : ''} onEdit={id => onOpenSet({ editId: id })} onRemove={id => remove('set', id)} />
            </div>
          ))}
        </section>
      )}

      {reusableIds.length > 0 && (repeatSelected ? <section className="card stack" aria-label="上次训练动作">
        <h3 className="t-head">上次训练动作</h3>
        {reusableIds.map(id => <div className="row" key={id}>
          <span>{movementName(id, document.movements)}</span>
          <button type="button" className="text-btn" onClick={() => onOpenSet({ movementId:id, equipmentId:'', day })}>记一组</button>
        </div>)}
      </section> : <button type="button" className="btn btn-ghost block" onClick={repeatMovements}>复用上次训练动作</button>)}

      {!recordView && !unconfigured && <div className="today-extra-actions" role="group" aria-label="补充训练">
        {!unconfigured && <button type="button" onClick={startFree} aria-label="选择自由加练动作"><Icon name="plus" size={16} />{recordView ? '补录动作' : '自由加练'}</button>}
        <button type="button" onClick={() => onOpenSport({ day })} aria-label="记其他运动"><Icon name="plus" size={16} />其他运动</button>
      </div>}

      {(freeGroups.length > 0 || sports.length > 0) && <div className="card today-extras">
        {freeGroups.length > 0 && <section className="today-extra" aria-label={recordView || unconfigured ? '训练记录' : '自由加练'}>
          <div className="card-head">
            <h3 className="t-head">{recordView || unconfigured ? '训练记录' : '自由加练'}</h3>
            {!recordView && !unconfigured && <span className="free-total">{countGeneric ? `${trialSession ? `完成 ${freeCounts.complete} 组` : `${freeCounts.complete} 组完成`}${freeCounts.pending ? ` · ${freeCounts.pending} 组待补` : ''}` : `共 ${freeCounts.complete} 组`}</span>}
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
                const explicit = usesExplicitPlanIntent(profile)
                const freeMoveKey = explicit ? `free:${knownMovement ? canonicalMovementId(movementId) : last.id}` : movementId
                // For explicit-intent profiles, a same-name free group cannot
                // inherit or reset the unrelated planned row's device override.
                const freeEquipmentOverride = explicit ? undefined : subs[movementId]
                const equipmentId = !knownMovement ? '' : recordView ? last.equipmentId : generic ? '' : equipmentSupports(freeEquipmentOverride, movementId) ? freeEquipmentOverride : equipmentSupports(last.equipmentId, movementId) ? last.equipmentId : resolveEquipmentForMove(document.sets.filter(set => set.day <= day), { profileId: profile.id, move: { id: movementId }, gymMode })
                const item = EQUIPMENT_BY_ID[equipmentId]
                const move = { id: movementId, name }
                const repeatDraft = trialRepeat(last)
                const substituted = knownMovement && !recordView && freeEquipmentOverride != null && freeEquipmentOverride !== defaultEquipmentForDay(document.sets, { profileId: profile.id, move, day, free: true, gymMode })
                return (
                  <article className="move" key={knownMovement ? canonicalMovementId(movementId) : `incomplete:${last.id}`}>
                    <div className="move-line">
                      <div className="move-main">
                        <div className="move-heading">
                          <button
                            type="button"
                            className="move-title"
                            aria-expanded={item && !recordView ? undefined : openMoves.has(freeMoveKey)}
                            aria-label={item && !recordView ? `定位 ${name}` : `${name}，查看已记录组`}
                            onClick={() => item && !recordView ? onLocate(equipmentId, movementId) : toggleMove(freeMoveKey)}
                          >
                            <h3 className="move-name">{name}</h3>
                          </button>
                        </div>
                        <button type="button" className="move-detail" aria-expanded={openMoves.has(freeMoveKey)} aria-label={`${name}，查看已记录组`} onClick={() => toggleMove(freeMoveKey)}>
                          <MoveMeta text={describeSet(last)} feedback={last.id === rowFeedback?.setId ? rowFeedback : null} />
                          <SetProgress done={countGeneric ? rows.filter(isCountablePlanSet).length : rows.length} target={0} feedback={rowFeedback} pending={countGeneric ? rows.filter(pendingSet).length : 0} />
                          {substituted && <span className="tag move-sub">已替换</span>}
                        </button>
                      </div>
                      <div className="move-icons">
                        {knownMovement && <button type="button" className="add-set" aria-label={`${name}，记一组`} onClick={() => onOpenSet({ movementId, equipmentId: generic ? '' : equipmentId, day })}>
                          <Icon name="plus" size={18} />
                        </button>}
                      </div>
                    </div>
                    {repeatControls(repeatDraft, name, rows)}
                    <MotionCollapse key={`rows:${profile.id}:${day}`} open={openMoves.has(freeMoveKey)}>
                      <SetRows stage1={countGeneric && Boolean(trialSession)} generic={countGeneric} rows={rows} sets={document.sets} equipmentId={equipmentId} confirmId={confirmation?.kind === 'set' ? confirmId : ''} onEdit={knownMovement ? (id) => onOpenSet({ editId: id }) : undefined} onRemove={(id) => remove('set', id)} />
                    </MotionCollapse>
                    {knownMovement && <MotionCollapse key={`manage:${profile.id}:${day}`} open={managing}><MoveActions generic={generic} move={{ id: movementId, name }} substituted={substituted} onReplace={() => replaceMove({ id: movementId, name }, equipmentId, false)} onReset={() => clearSub(move, true)} /></MotionCollapse>}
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
                  <button type="button" className={confirmation?.kind === 'sport' && confirmId === sport.id ? 'icon-btn is-danger is-confirm' : 'icon-btn is-danger'} onClick={() => remove('sport', sport.id)} aria-label={`删除 ${sport.sportName}`}>{confirmation?.kind === 'sport' && confirmId === sport.id ? '确认' : <Icon name="close" size={18} />}</button>
                </li>
              ))}
            </ul>
          )}
        </section>}
      </div>}

      {unconfigured && <div className="today-extra-actions" role="group" aria-label="补充训练">
        {!emptyFreeTraining && <button type="button" onClick={startFree} aria-label="选择自由加练动作"><Icon name="plus" size={16} />添加动作</button>}
        <button type="button" onClick={() => onOpenSport({day})} aria-label="记其他运动"><Icon name="plus" size={16} />其他运动</button>
      </div>}
      {recordView && <div className="today-extra-actions" role="group" aria-label="补充训练">
        <button type="button" onClick={startFree} aria-label="选择自由加练动作"><Icon name="plus" size={16} />{recordView ? '补录动作' : '自由加练'}</button>
        <button type="button" onClick={() => onOpenSport({ day })} aria-label="记其他运动"><Icon name="plus" size={16} />其他运动</button>
      </div>}

      {isToday && trialSession?.active && !trialSession.remind && <button className="btn btn-ghost block trial-finish" type="button" onClick={trialSession.onEnd}>结束训练</button>}
      {picker.current && <PickerSheet {...picker.current} onClose={picker.close} />}
      {date.current && <DateSheet {...date.current} open={date.isOpen} onClose={date.close} />}
    </div>
  )
}
