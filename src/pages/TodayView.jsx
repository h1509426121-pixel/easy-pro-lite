import { useEffect, useMemo, useRef, useState } from 'react'

import { createCustomMovement } from '../components/createMovement.js'
import DateSheet from '../components/DateSheet.jsx'
import Icon from '../components/Icon.jsx'
import MotionCollapse from '../components/MotionCollapse.jsx'
import MascotIllustration from '../components/MascotIllustration.jsx'
import { movementPickerOptions } from '../components/movementPicker.js'
import PickerSheet from '../components/PickerSheet.jsx'
import { showToast } from '../components/toast.js'
import { DAY_NAMES, listDate, localDate } from '../core/date.js'
import { canHoldHeader } from '../core/interaction.js'
import { buildPlanPrompt } from '../core/planExchange.js'
import { defaultEquipmentForDay, equipmentLabel, resolveEquipmentForMove } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, defaultMode, describeSet, movementName, movementOptions } from '../core/movements.js'
import { dayOfWeek, dayPlan, planCompletion } from '../core/plans.js'
import { withoutRecord } from '../core/schema.js'
import { orderedSets, ordinalOnDay, preferredMode } from '../core/setReference.js'
import { feedbackForRows } from '../core/trainingFeedback.js'
import { usePicker } from '../hooks/usePicker.js'
import { clearDayOverride, clearSkip, rememberDayOverride, rememberSkip, rememberSubstitution } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'

/** 只精简与进度条组数一致的普通次数/时长目标；其它说明一律原样展示，不写回计划。 */
export function plannedTargetText(target, groups) {
  const raw = String(target ?? '')
  if (!groups) return raw || '自由加练'
  if (!raw.trim()) return ''
  const simple = raw.match(/^\s*(\d+)\s*组(?:\s*×\s*(\d+(?:\s*[–—~～至-]\s*\d+)?)\s*(次|秒))?\s*$/)
  if (!simple || Number(simple[1]) !== groups) return raw
  return simple[2] ? `目标 ${simple[2].replace(/\s+/g, '')} ${simple[3]}` : ''
}

/** 已记组明细：点一下修改，删除要二次确认。计划动作与今日自由加练共用这一套。 */
function SetRows({ rows, sets, equipmentId, confirmId, onEdit, onRemove }) {
  return (
    <ul className="record-list">
      {rows.map((set, index) => {
        // 组序按「同器械 + 同计重方式」数，和记组弹层标题一致；中途换器械就是另一条序列，从第 1 组数起。
        const ordinal = ordinalOnDay(sets, set) || index + 1
        // 换过器械时，和当前这台不同的记录行标出器械名称：否则两行「第 1 组 31 kg × 10 次」一模一样，分不清是哪台。
        const rowItem = EQUIPMENT_BY_ID[set.equipmentId]
        const onOther = rowItem && set.equipmentId !== equipmentId
        return (
          <li key={set.id}>
            <button type="button" className="record" onClick={() => onEdit(set.id)}>
              <span className="equipment-record-title">第 {ordinal} 组{onOther && <span className="tag">{equipmentLabel(rowItem)}</span>}</span>
              <span className="t-sub">{describeSet(set)}</span>
            </button>
            <button type="button" className={confirmId === set.id ? 'icon-btn is-danger is-confirm' : 'icon-btn is-danger'} onClick={() => onRemove(set.id)} aria-label={`删除第 ${ordinal} 组`}>{confirmId === set.id ? '确认' : <Icon name="close" size={18} />}</button>
          </li>
        )
      })}
    </ul>
  )
}

/** 数字区与短条分栏，计划组和自由加练统一单位；超额组照常显示。 */
export function SetProgress({ done, target, feedback }) {
  return (
    <span className="set-progress">
      <span className="set-progress-text">{target ? `${done}/${target} 组` : `${done} 组`}</span>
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
export function MoveActions({ move, substituted, canSkip = false, onReplace, onReset, onAlt, onSkip }) {
  return (
    <div className="move-actions" role="group" aria-label={`${move.name} 管理操作`}>
      <button type="button" onClick={onReplace} aria-label={`${move.name}，换器械`}>换器械</button>
      {substituted && <button type="button" onClick={onReset} aria-label={`${move.name}，恢复默认器械`}>恢复默认</button>}
      {move.altId && <button type="button" onClick={onAlt} aria-label={`${move.name}，改练：${move.altName || '备选动作'}`} title={move.altName || '备选动作'}>改练</button>}
      {canSkip && <button type="button" onClick={onSkip} aria-label={`${move.name}，今日跳过`}>跳过</button>}
    </div>
  )
}

/** 今日训练：保留原有动作列表与记录流程，名称定位、统一管理入口。 */
export default function TodayView({ feedback, day, onDay, onLocate, onOpenSet, onOpenReplace, onOpenSport, openPicker, openDate, openPlanImport }) {
  const { document, profile, device, commit, updateDevice, touch } = useStore()
  const currentFeedback = feedback?.profileId === profile.id && feedback?.day === day ? feedback : null
  const picker = usePicker(openPicker)
  const date = usePicker(openDate)
  // 调休顺延：今天临时套用周几的计划（只存本机 device，按人按天）。
  const overrideWeekday = device.dayOverrides?.[profile.id]?.[day]
  const plan = dayPlan(document, profile.id, day, overrideWeekday)
  const subs = device.subs?.[profile.id]?.[day] ?? {}
  const [confirmId, setConfirmId] = useState('')
  // 组明细默认折叠；换人或换日期时清空，避免把 A 的展开状态带到 B 的那一天。
  const [openMoves, setOpenMoves] = useState(() => new Set())
  const [managing, setManaging] = useState(false)
  useEffect(() => {
    setOpenMoves(new Set())
    setManaging(false)
    setConfirmId('')
  }, [profile.id, day])
  const toggleMove = (key) =>
    setOpenMoves((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const moveOptions = useMemo(() => movementOptions(document.movements), [document.movements])
  const freeOptions = useMemo(() => movementPickerOptions(moveOptions), [moveOptions])
  const todaySets = orderedSets(document.sets.filter((set) => set.profileId === profile.id && set.day === day))
  const sports = document.sports.filter((sport) => sport.profileId === profile.id && sport.day === day)
  const today = localDate()
  // 这一页也能翻到别的日期（补录、看历史），文案里的「今天」只在真的是今天时才说。
  const isToday = day === today
  // 今日跳过只存在本机 device 里（按人按天），不写进同步文档，也不改周计划模板。
  const skippedForDay = device.skipped?.[profile.id]?.[day] ?? {}
  const activeMoves = plan.moves.filter((entry) => !skippedForDay[entry.move.id])
  const skippedMoves = plan.moves.filter((entry) => skippedForDay[entry.move.id])
  // 被跳过的动作不计入当天目标，也不再拖累进度；全部跳过时不算「已完成」。
  const { total, done, extra, allDone, percent, full } = planCompletion(activeMoves)

  const skipMove = (moveId) => {
    updateDevice({ skipped: rememberSkip(device, profile.id, day, moveId) })
  }

  const unskipMove = (moveId) => {
    updateDevice({ skipped: clearSkip(device, profile.id, day, moveId) })
  }

  const rememberSub = (moveId, equipmentId) => {
    updateDevice({ subs: rememberSubstitution(device, profile.id, day, moveId, equipmentId) })
  }

  const clearSub = (move, free = false) => {
    const equipmentId = defaultEquipmentForDay(document.sets, { profileId: profile.id, move, day, free })
    // 固定回当天默认；直接删除覆盖值会再选中刚用过的替换器械。
    rememberSub(move.id, equipmentId)
  }

  const replaceMove = (move, equipmentId) => {
    const mode = preferredMode(document.sets, { profileId: profile.id, movementId: move.id, equipmentId, day }) || defaultMode(move.id, equipmentId)
    onOpenReplace({
      movementId: move.id,
      equipmentId,
      mode,
      title: move.name,
      onPick: (picked) => {
        rememberSub(move.id, picked)
        onOpenSet({ movementId: move.id, equipmentId: picked, day })
      },
    })
  }

  // 沿用原有备选动作记组入口，不修改计划和历史记录。
  const startAlt = (move) => {
    const altEquipmentId = resolveEquipmentForMove(document.sets, { profileId: profile.id, move: { id: move.altId } })
    onOpenSet({ movementId: move.altId, equipmentId: altEquipmentId, day })
  }

  // 调休换天：今天没去成、想直接套用另一天的计划。覆盖只影响今天，不改周计划模板。
  const openOverride = () => {
    const options = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      value: weekday,
      label: `按${DAY_NAMES[weekday]}练（${dayOfWeek(plan.scheme, weekday).title}）`,
      badge: weekday === plan.naturalWeekday ? '今天' : '',
    }))
    if (overrideWeekday) options.push({ value: 'reset', label: '恢复今日原计划' })
    picker.open({
      title: '调休换天',
      options,
      onPick: (value) => {
        updateDevice({ dayOverrides: value === 'reset' ? clearDayOverride(device, profile.id, day) : rememberDayOverride(device, profile.id, day, value) })
      },
    })
  }

  // 长按概览卡的快捷入口：AI 模板导出 / 粘贴替换今日计划 / 调休换天收在一个菜单里。
  // 导入弹层由 App 统一挂载（走弹层栈）；导入成功后清掉当天可能生效的调休覆盖，否则界面还被覆盖着的周几计划遮住。
  const openDayImport = () =>
    openPlanImport?.({
      mode: 'day',
      weekday: plan.naturalWeekday,
      scheme: plan.scheme,
      onImported: () => updateDevice({ dayOverrides: clearDayOverride(device, profile.id, day) }),
    })

  const copyTodayPrompt = async () => {
    const prompt = buildPlanPrompt({ document, mode: 'day', weekday: plan.naturalWeekday, scheme: plan.scheme })
    try {
      await navigator.clipboard.writeText(prompt)
      showToast('已复制模板，去 AI 里粘贴吧')
    } catch {
      // 复制被拦：打开导入弹层，模板在文本框里可以手动全选复制
      openDayImport()
    }
  }

  const openQuickMenu = () => {
    picker.open({
      title: '今日快捷操作',
      options: [
        { value: 'copy', label: '复制今天 AI 模板' },
        { value: 'import', label: '粘贴替换今日计划', sub: '只改今天，不动其他天与历史记录' },
        { value: 'override', label: '今天临时按周几练', sub: '调休换天' },
      ],
      onPick: (action) => {
        if (action === 'copy') copyTodayPrompt()
        else if (action === 'import') openDayImport()
        else openOverride()
      },
    })
  }

  // 长按手势：按住 450ms 触发；手指移动超过 8px 或松手立刻取消，绝不与左右横滑翻页抢。
  const holdTimer = useRef(0)
  const holdStart = useRef(null)
  const cancelHold = () => {
    clearTimeout(holdTimer.current)
    holdTimer.current = 0
  }
  const startHold = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    cancelHold()
    if (event.isPrimary === false || !canHoldHeader(event.target)) return
    holdStart.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    holdTimer.current = setTimeout(() => {
      holdTimer.current = 0
      openQuickMenu()
    }, 450)
  }
  const moveHold = (event) => {
    const start = holdStart.current
    if (!start || !holdTimer.current || event.pointerId !== start.id) return
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) cancelHold()
  }
  useEffect(() => cancelHold, [])

  // 自由加练：点触发栏 → 选动作（可搜索、可按部位筛）→ 直接进记组弹层。
  const startFree = () => {
    picker.open({
      title: '选择自由加练动作',
      options: freeOptions.items,
      filters: freeOptions.filters,
      searchPlaceholder: '搜索动作，或输入新动作名称',
      onPick: (movementId) => {
        const equipmentId = resolveEquipmentForMove(document.sets, { profileId: profile.id, move: { id: movementId } })
        onOpenSet({ movementId, equipmentId, day })
      },
      // 新建自定义动作：写进档案并给云同步记一笔，然后直接进记组弹层。
      onCreate: (name) => {
        const created = createCustomMovement({ document, name, commit, touch })
        if (!created) return
        const equipmentId = resolveEquipmentForMove(document.sets, { profileId: profile.id, move: { id: created.id } })
        onOpenSet({ movementId: created.id, equipmentId, day })
      },
    })
  }

  // 今日计划外的已练动作：自由加练记完第 1 组就固定在今日列表里，直接点「记一组」续加，不用再回动作库搜一遍。
  const planIds = new Set(plan.moves.flatMap(({ move }) => [canonicalMovementId(move.id), move.altId ? canonicalMovementId(move.altId) : '']).filter(Boolean))
  const freeGroups = []
  const freeIndex = new Map()
  for (const set of todaySets) {
    const key = canonicalMovementId(set.movementId)
    if (planIds.has(key)) continue
    if (!freeIndex.has(key)) {
      freeIndex.set(key, freeGroups.length)
      freeGroups.push([])
    }
    freeGroups[freeIndex.get(key)].push(set)
  }
  const freeTotal = freeGroups.reduce((sum, rows) => sum + rows.length, 0)

  const remove = (kind, id) => {
    if (confirmId !== id) {
      setConfirmId(id)
      return
    }
    setConfirmId('')
    commit(withoutRecord(document, kind, id))
  }

  return (
    <div className="stack today-view">
      <header
        className="card day-head"
        onPointerDown={startHold}
        onPointerMove={moveHold}
        onPointerUp={cancelHold}
        onPointerCancel={cancelHold}
        onPointerLeave={cancelHold}
        onContextMenu={(event) => { if (canHoldHeader(event.target)) event.preventDefault() }}
      >
        <div className="day-line1">
          {/* 点日期直出日期弹层：选完即切日期，不再先展开一行原生日期框。日期行永远写日历上的星期几。 */}
          <button type="button" className="day-date" aria-haspopup="dialog" onClick={() => date.open({ value: day, onPick: onDay })}>
            <span>{listDate(day)} · {DAY_NAMES[plan.naturalWeekday]}</span>
            <Icon name="chevronDown" size={14} />
          </button>
          {/* 调休换天与 AI 模板原本要长按才出现，统一收进右上角可见的更多菜单。 */}
          <button type="button" className="icon-btn is-quiet" onClick={openQuickMenu} aria-label="今日更多操作"><Icon name="more" size={18} /></button>
        </div>
        {overrideWeekday && <p className="t-sub override-hint">按{DAY_NAMES[overrideWeekday]}计划练</p>}
        <div className="day-line2">
          <h2 className="t-head">{plan.day.isFreeDay ? '自由日' : plan.day.title}</h2>
          {/* 超额完成时不写「10 / 9 组」这种看着像出错的数字：进度封顶，再单独说明多练了几组。 */}
          {!plan.day.isFreeDay && total > 0 && (
            <span className={full ? 'day-count is-full' : 'day-count'}>
              <strong>{done}</strong>
              <span className="day-count-unit">{extra > 0 ? ` / ${total} 组 · 多练 ${extra} 组` : ` / ${total} 组`}</span>
            </span>
          )}
        </div>
        {/* 计划日一个动作都没有时不画「0 / 0 组」和空进度条：没有目标，就没有进度可言。 */}
        {!plan.day.isFreeDay && total > 0 && (
          <div className="day-progress" role="progressbar" aria-label="今日计划进度" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
            <i className={full ? 'is-full' : undefined} style={{ width: `${percent}%` }} />
          </div>
        )}
      </header>

      {allDone && (
        <div className={currentFeedback?.dayComplete ? 'done-strip is-fresh' : 'done-strip'}>
          <MascotIllustration mood="completed" size={56} />
          <p className="t-sub">{isToday ? '今日计划已完成' : '计划已完成'}</p>
        </div>
      )}

      {plan.day.isFreeDay && (
        <section className="card rest-card">
          <MascotIllustration mood="rest" size={112} />
          <p className="t-sub">{isToday ? '今天休息，想练随时加练。' : '这天休息，想练随时加练。'}</p>
        </section>
      )}

      {(plan.moves.length > 0 || freeGroups.length > 0) && (
        <div className="today-manage-head">
          <span className="t-sub">训练动作</span>
          <button type="button" className="today-manage-toggle" aria-pressed={managing} onClick={() => setManaging((value) => !value)}>{managing ? '完成' : '管理'}</button>
        </div>
      )}

      {plan.moves.length > 0 && (
        <section className="card moves" aria-label="今日动作">
          {activeMoves.map(({ move, done: moveDone, target, rows, canAlt }) => {
            const equipmentId = subs[move.id] ?? resolveEquipmentForMove(document.sets, { profileId: profile.id, move })
            const item = EQUIPMENT_BY_ID[equipmentId]
            const baseline = defaultEquipmentForDay(document.sets, { profileId: profile.id, move, day })
            const substituted = subs[move.id] != null && subs[move.id] !== baseline
            const last = rows.at(-1)
            const rowFeedback = feedbackForRows(currentFeedback, rows, { profileId: profile.id, day })
            const lastText = last ? describeSet(last) : plannedTargetText(move.target, target)
            const expanded = openMoves.has(move.id)
            return (
              <article className="move" key={move.id}>
                <div className="move-line">
                  <div className="move-main">
                    <div className="move-heading">
                      <button
                        type="button"
                        className="move-title"
                        aria-expanded={item ? undefined : expanded}
                        aria-label={item ? `定位 ${move.name}` : `${move.name}，查看已记录组`}
                        onClick={() => item ? onLocate(equipmentId, move.id) : toggleMove(move.id)}
                      >
                        <h3 className="move-name">{move.name}</h3>
                      </button>
                    </div>
                    <button type="button" className="move-detail" aria-expanded={expanded} aria-label={`${move.name}，查看已记录组`} onClick={() => toggleMove(move.id)}>
                      <MoveMeta text={lastText} planned={!last} feedback={last?.id === rowFeedback?.setId ? rowFeedback : null} />
                      <SetProgress done={moveDone} target={target} feedback={rowFeedback} />
                      {substituted && <span className="tag move-sub">已替换</span>}
                    </button>
                  </div>
                  <div className="move-icons">
                    <button
                      type="button"
                      className="add-set"
                      aria-label={`${move.name}，记一组`}
                      onClick={() => onOpenSet({ movementId: move.id, equipmentId, day })}
                    >
                      <Icon name="plus" size={18} />
                    </button>
                  </div>
                </div>
                {rows.length > 0 && <MotionCollapse key={`rows:${profile.id}:${day}`} open={expanded}>
                  <SetRows rows={rows} sets={document.sets} equipmentId={equipmentId} confirmId={confirmId} onEdit={(id) => onOpenSet({ editId: id })} onRemove={(id) => remove('set', id)} />
                </MotionCollapse>}
                <MotionCollapse key={`manage:${profile.id}:${day}`} open={managing}><MoveActions move={canAlt ? move : { ...move, altId: undefined }} substituted={substituted} canSkip onReplace={() => replaceMove(move, equipmentId)} onReset={() => clearSub(move)} onAlt={() => startAlt(move)} onSkip={() => skipMove(move.id)} /></MotionCollapse>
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
        </section>
      )}

      <div className="today-extra-actions" role="group" aria-label="补充训练">
        <button type="button" onClick={startFree} aria-label="选择自由加练动作"><Icon name="plus" size={16} />自由加练</button>
        <button type="button" onClick={() => onOpenSport({ day })} aria-label="记其他运动"><Icon name="plus" size={16} />其他运动</button>
      </div>

      {(freeGroups.length > 0 || sports.length > 0) && <div className="card today-extras">
        {freeGroups.length > 0 && <section className="today-extra" aria-label="自由加练">
          <div className="card-head">
            <h3 className="t-head">自由加练</h3>
            <span className="free-total">共 {freeTotal} 组</span>
          </div>
          {freeGroups.length > 0 && (
            <div className="free-moves" aria-label="今日自由加练">
              {freeGroups.map((rows) => {
                // 续加就接着今天最后一组的那台器械、那个动作 id 记：组序与对齐序列才和记组弹层一致。
                const last = rows[rows.length - 1]
                const rowFeedback = feedbackForRows(currentFeedback, rows, { profileId: profile.id, day })
                const movementId = last.movementId
                const name = movementName(movementId, document.movements)
                const equipmentId = subs[movementId] ?? last.equipmentId
                const item = EQUIPMENT_BY_ID[equipmentId]
                const move = { id: movementId, name }
                const baseline = defaultEquipmentForDay(document.sets, { profileId: profile.id, move, day, free: true })
                const substituted = subs[movementId] != null && subs[movementId] !== baseline
                return (
                  <article className="move" key={canonicalMovementId(movementId)}>
                    <div className="move-line">
                      <div className="move-main">
                        <div className="move-heading">
                          <button
                            type="button"
                            className="move-title"
                            aria-expanded={item ? undefined : openMoves.has(movementId)}
                            aria-label={item ? `定位 ${name}` : `${name}，查看已记录组`}
                            onClick={() => item ? onLocate(equipmentId, movementId) : toggleMove(movementId)}
                          >
                            <h3 className="move-name">{name}</h3>
                          </button>
                        </div>
                        <button type="button" className="move-detail" aria-expanded={openMoves.has(movementId)} aria-label={`${name}，查看已记录组`} onClick={() => toggleMove(movementId)}>
                          <MoveMeta text={describeSet(last)} feedback={last.id === rowFeedback?.setId ? rowFeedback : null} />
                          <SetProgress done={rows.length} target={0} feedback={rowFeedback} />
                          {substituted && <span className="tag move-sub">已替换</span>}
                        </button>
                      </div>
                      <div className="move-icons">
                        <button type="button" className="add-set" aria-label={`${name}，记一组`} onClick={() => onOpenSet({ movementId, equipmentId, day })}>
                          <Icon name="plus" size={18} />
                        </button>
                      </div>
                    </div>
                    <MotionCollapse key={`rows:${profile.id}:${day}`} open={openMoves.has(movementId)}>
                      <SetRows rows={rows} sets={document.sets} equipmentId={equipmentId} confirmId={confirmId} onEdit={(id) => onOpenSet({ editId: id })} onRemove={(id) => remove('set', id)} />
                    </MotionCollapse>
                    <MotionCollapse key={`manage:${profile.id}:${day}`} open={managing}><MoveActions move={{ id: movementId, name }} substituted={substituted} onReplace={() => replaceMove({ id: movementId, name }, equipmentId)} onReset={() => clearSub(move, true)} /></MotionCollapse>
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
                  <button type="button" className={confirmId === sport.id ? 'icon-btn is-danger is-confirm' : 'icon-btn is-danger'} onClick={() => remove('sport', sport.id)} aria-label={`删除 ${sport.sportName}`}>{confirmId === sport.id ? '确认' : <Icon name="close" size={18} />}</button>
                </li>
              ))}
            </ul>
          )}
        </section>}
      </div>}

      {picker.current && <PickerSheet {...picker.current} onClose={picker.close} />}
      {date.current && <DateSheet {...date.current} open={date.isOpen} onClose={date.close} />}
    </div>
  )
}
