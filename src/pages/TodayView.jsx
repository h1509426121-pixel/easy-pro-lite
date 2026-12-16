import { useEffect, useMemo, useRef, useState } from 'react'

import { createCustomMovement } from '../components/createMovement.js'
import DateSheet from '../components/DateSheet.jsx'
import Icon from '../components/Icon.jsx'
import MascotIllustration from '../components/MascotIllustration.jsx'
import { movementPickerOptions } from '../components/movementPicker.js'
import PickerSheet from '../components/PickerSheet.jsx'
import { showToast } from '../components/toast.js'
import { DAY_NAMES, listDate, localDate } from '../core/date.js'
import { buildPlanPrompt } from '../core/planExchange.js'
import { displayName, resolveEquipmentForMove } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, defaultMode, describeSet, movementName, movementOptions } from '../core/movements.js'
import { dayOfWeek, dayPlan } from '../core/plans.js'
import { withoutRecord } from '../core/schema.js'
import { ordinalOnDay, preferredMode } from '../core/setReference.js'
import { usePicker } from '../hooks/usePicker.js'
import { clearDayOverride, clearSkip, rememberDayOverride, rememberSkip, rememberSubstitution } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'

/** 目标里的次数 / 时长部分：「3 组 × 10–12 次（…）」→「10–12次」；没有就留空。 */
const repsOf = (target) => {
  const part = String(target ?? '').split('×')[1]
  return part ? part.split('（')[0].trim().replace(/\s+/g, '') : ''
}

/** 已记组明细：点一下修改，删除要二次确认。计划动作与今日自由加练共用这一套。 */
function SetRows({ rows, sets, equipmentId, confirmId, onEdit, onRemove }) {
  return (
    <ul className="record-list">
      {rows.map((set, index) => {
        // 组序按「同器械 + 同计重方式」数，和记组弹层标题一致；中途换器械就是另一条序列，从第 1 组数起。
        const ordinal = ordinalOnDay(sets, set) || index + 1
        // 换过器械时，和当前这台不同的记录行标出器械编码：否则两行「第 1 组 31 kg × 10 次」一模一样，分不清是哪台。
        const rowItem = EQUIPMENT_BY_ID[set.equipmentId]
        const onOther = rowItem && set.equipmentId !== equipmentId
        return (
          <li key={set.id}>
            <button type="button" className="record" onClick={() => onEdit(set.id)}>
              <span>第 {ordinal} 组{onOther && <span className="tag">{rowItem.displayCode}</span>}</span>
              <span className="t-sub">{describeSet(set)}</span>
            </button>
            <button type="button" className={confirmId === set.id ? 'icon-btn is-danger is-confirm' : 'icon-btn is-danger'} onClick={() => onRemove(set.id)} aria-label={`删除第 ${ordinal} 组`}>{confirmId === set.id ? '确认' : <Icon name="close" size={18} />}</button>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * 进度：组数数字在前、短条在后，数字区固定宽度，各行短条起点对齐。
 * 实际完成的每一组都有一根黄色短条——超额完成的那几组也照画，不停在目标数上。
 */
function SetProgress({ done, target }) {
  const text = target ? `${done}/${target}` : `${done}组`
  // 超额只在短条后面补一句「多 N」，数字区宽度不变，短条起点不会被撑歪。
  const over = target && done > target ? <span className="set-progress-over">多 {done - target}</span> : null
  // 自由加练没有目标：黄色短条只代表已记录的组数，不伪造完成百分比；短条画满一行会自己换行，文字始终写真实组数。
  if (!target) {
    return (
      <span className="set-progress">
        <span className="set-progress-text">{text}</span>
        {Array.from({ length: done }, (_, index) => <i key={index} className="is-done" />)}
      </span>
    )
  }
  if (target > 8) {
    return (
      <span className="set-progress is-continuous">
        <span className="set-progress-text">{text}</span>
        <span className="continuous-track"><i style={{ width: `${Math.min(100, Math.round((done / target) * 100))}%` }} /></span>
        {over}
      </span>
    )
  }
  return (
    <span className="set-progress">
      <span className="set-progress-text">{text}</span>
      {Array.from({ length: Math.max(target, done) }, (_, index) => <i key={index} className={index < done ? 'is-done' : ''} />)}
      {over}
    </span>
  )
}

/** 今日训练：概览卡 + 极简动作行（定位图标、记一组、更多菜单）+ 自由加练与其它运动。 */
export default function TodayView({ day, onDay, onLocate, onOpenSet, onOpenReplace, onOpenSport, openPicker, openDate, openPlanImport }) {
  const { document, profile, device, commit, updateDevice, touch } = useStore()
  const picker = usePicker(openPicker)
  const date = usePicker(openDate)
  // 调休顺延：今天临时套用周几的计划（只存本机 device，按人按天）。
  const overrideWeekday = device.dayOverrides?.[profile.id]?.[day]
  const plan = dayPlan(document, profile.id, day, overrideWeekday)
  const subs = device.subs?.[profile.id]?.[day] ?? {}
  const [confirmId, setConfirmId] = useState('')
  // 组明细默认折叠；换人或换日期时清空，避免把 A 的展开状态带到 B 的那一天。
  const [openMoves, setOpenMoves] = useState(() => new Set())
  useEffect(() => setOpenMoves(new Set()), [profile.id, day])
  const toggleMove = (key) =>
    setOpenMoves((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const moveOptions = useMemo(() => movementOptions(document.movements), [document.movements])
  const freeOptions = useMemo(() => movementPickerOptions(moveOptions), [moveOptions])
  const todaySets = document.sets.filter((set) => set.profileId === profile.id && set.day === day)
  const sports = document.sports.filter((sport) => sport.profileId === profile.id && sport.day === day)
  const today = localDate()
  // 这一页也能翻到别的日期（补录、看历史），文案里的「今天」只在真的是今天时才说。
  const isToday = day === today
  // 今日跳过只存在本机 device 里（按人按天），不写进同步文档，也不改周计划模板。
  const skippedForDay = device.skipped?.[profile.id]?.[day] ?? {}
  const activeMoves = plan.moves.filter((entry) => !skippedForDay[entry.move.id])
  const skippedMoves = plan.moves.filter((entry) => skippedForDay[entry.move.id])
  // 被跳过的动作不计入当天目标，也不再拖累进度；全部跳过时不算「已完成」。
  const total = activeMoves.reduce((sum, entry) => sum + (entry.target || 0), 0)
  const done = activeMoves.reduce((sum, entry) => sum + entry.done, 0)
  const counted = activeMoves.filter((entry) => entry.target > 0)
  const allDone = counted.length > 0 && counted.every((entry) => entry.done >= entry.target)
  const percent = total ? Math.min(100, Math.round((done / total) * 100)) : 0
  const full = percent >= 100

  const skipMove = (moveId) => {
    updateDevice({ skipped: rememberSkip(device, profile.id, day, moveId) })
  }

  const unskipMove = (moveId) => {
    updateDevice({ skipped: clearSkip(device, profile.id, day, moveId) })
  }

  const rememberSub = (moveId, equipmentId) => {
    updateDevice({ subs: rememberSubstitution(device, profile.id, day, moveId, equipmentId) })
  }

  const clearSub = (moveId) => {
    const mine = { ...(device.subs?.[profile.id] ?? {}) }
    const forDay = { ...(mine[day] ?? {}) }
    delete forDay[moveId]
    mine[day] = forDay
    updateDevice({ subs: { ...(device.subs ?? {}), [profile.id]: mine } })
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

  // 动作行只留图标：次级操作收进「更多」菜单，器械编号与名称不再占一行。
  // canSkip 只给计划动作：自由加练本来就不在计划里，没有「今日跳过」可言。
  const openMenu = (move, equipmentId, item, canSkip = false) => {
    const options = [{ value: 'replace', label: '换器械', sub: item ? `${item.displayCode} ${displayName(item)}` : '' }]
    if (subs[move.id]) options.push({ value: 'reset', label: '恢复默认器械', sub: '取消当天的临时替换' })
    // 计划自带的备选动作（如卧推 ↔ 坐姿器械推胸）：直接改练，组数照样计入同一个目标。
    if (move.altId) options.push({ value: 'alt', label: `改练：${move.altName || '备选动作'}` })
    if (canSkip) options.push({ value: 'skip', label: '今日跳过', sub: '只影响今天，不改周计划' })
    picker.open({
      title: move.name,
      options,
      onPick: (action) => {
        if (action === 'replace') replaceMove(move, equipmentId)
        else if (action === 'alt') {
          const altEquipmentId = resolveEquipmentForMove(document.sets, { profileId: profile.id, move: { id: move.altId } })
          onOpenSet({ movementId: move.altId, equipmentId: altEquipmentId, day })
        } else if (action === 'skip') skipMove(move.id)
        else clearSub(move.id)
      },
    })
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
    holdStart.current = { x: event.clientX, y: event.clientY }
    holdTimer.current = setTimeout(() => {
      holdTimer.current = 0
      openQuickMenu()
    }, 450)
  }
  const moveHold = (event) => {
    const start = holdStart.current
    if (!start || !holdTimer.current) return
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
    <div className="stack">
      <header
        className="card day-head"
        onPointerDown={startHold}
        onPointerMove={moveHold}
        onPointerUp={cancelHold}
        onPointerCancel={cancelHold}
        onPointerLeave={cancelHold}
        onContextMenu={(event) => event.preventDefault()}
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
              <strong>{done > total ? total : done}</strong>
              <span className="day-count-unit">{done > total ? ` / ${total} 组 · 多练 ${done - total} 组` : ` / ${total} 组`}</span>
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
        <div className="done-strip">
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

      {plan.moves.length > 0 && (
        <section className="card moves" aria-label="今日动作">
          {activeMoves.map(({ move, done: moveDone, target }) => {
            const equipmentId = subs[move.id] || resolveEquipmentForMove(document.sets, { profileId: profile.id, move })
            const item = EQUIPMENT_BY_ID[equipmentId]
            const ids = new Set([canonicalMovementId(move.id), move.altId ? canonicalMovementId(move.altId) : ''])
            const rows = todaySets.filter((set) => ids.has(canonicalMovementId(set.movementId)))
            const reps = repsOf(move.target)
            const last = rows.at(-1)
            const lastText = last ? describeSet(last) : target ? `计划${target}组${reps ? ` × ${reps}` : ''}` : move.target || '自由加练'
            const expanded = openMoves.has(move.id)
            return (
              <article className="move" key={move.id}>
                <div className="move-line">
                  <div className="move-main">
                    <div className="move-heading">
                      <button
                        type="button"
                        className="move-title"
                        aria-expanded={expanded}
                        aria-label={`${move.name}，查看已记录组`}
                        onClick={() => toggleMove(move.id)}
                      >
                        <h3 className="move-name">{move.name}</h3>
                      </button>
                      {/* 定位跟随动作名称：独立按钮，不与信息区或加号嵌套，四种点击互不冒泡。 */}
                      {item && (
                        <button type="button" className="icon-btn is-quiet move-pin" onClick={() => onLocate(equipmentId, move.id)} aria-label={`定位 ${move.name}`}>
                          <Icon name="pin" size={18} />
                        </button>
                      )}
                    </div>
                    <button type="button" className="move-detail" aria-expanded={expanded} aria-label={`${move.name}，查看已记录组`} onClick={() => toggleMove(move.id)}>
                      <span className="move-last">{lastText}</span>
                      <SetProgress done={moveDone} target={target} />
                      {subs[move.id] && <span className="tag move-sub">已替换</span>}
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
                    <button type="button" className="icon-btn is-quiet move-more" onClick={() => openMenu(move, equipmentId, item, true)} aria-label={`${move.name} 更多操作`}>
                      <Icon name="more" size={18} />
                    </button>
                  </div>
                </div>
                {expanded && rows.length > 0 && (
                  <SetRows rows={rows} sets={document.sets} equipmentId={equipmentId} confirmId={confirmId} onEdit={(id) => onOpenSet({ editId: id })} onRemove={(id) => remove('set', id)} />
                )}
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

      <section className={freeGroups.length ? 'card compact-card' : 'card compact-card is-empty'}>
        <div className="card-head">
          <h3 className="t-head">自由加练</h3>
          {freeTotal > 0 && <span className="free-total">共{freeTotal}组</span>}
        </div>
        {freeGroups.length > 0 && (
          <div className="free-moves" aria-label="今日自由加练">
            {freeGroups.map((rows) => {
              // 续加就接着今天最后一组的那台器械、那个动作 id 记：组序与对齐序列才和记组弹层一致。
              const last = rows[rows.length - 1]
              const movementId = last.movementId
              const name = movementName(movementId, document.movements)
              const equipmentId = subs[movementId] || last.equipmentId
              const item = EQUIPMENT_BY_ID[equipmentId]
              return (
                <article className="move" key={canonicalMovementId(movementId)}>
                  <div className="move-line">
                    <div className="move-main">
                      <div className="move-heading">
                        <button
                          type="button"
                          className="move-title"
                          aria-expanded={openMoves.has(movementId)}
                          aria-label={`${name}，查看已记录组`}
                          onClick={() => toggleMove(movementId)}
                        >
                          <h3 className="move-name">{name}</h3>
                        </button>
                        {item && (
                          <button type="button" className="icon-btn is-quiet move-pin" onClick={() => onLocate(equipmentId, movementId)} aria-label={`定位 ${name}`}>
                            <Icon name="pin" size={18} />
                          </button>
                        )}
                      </div>
                      <button type="button" className="move-detail" aria-expanded={openMoves.has(movementId)} aria-label={`${name}，查看已记录组`} onClick={() => toggleMove(movementId)}>
                        <span className="move-last">{describeSet(last)}</span>
                        <SetProgress done={rows.length} target={0} />
                        {subs[movementId] && <span className="tag move-sub">已替换</span>}
                      </button>
                    </div>
                    <div className="move-icons">
                      <button type="button" className="add-set" aria-label={`${name}，记一组`} onClick={() => onOpenSet({ movementId, equipmentId, day })}>
                        <Icon name="plus" size={18} />
                      </button>
                      <button type="button" className="icon-btn is-quiet move-more" onClick={() => openMenu({ id: movementId, name }, equipmentId, item)} aria-label={`${name} 更多操作`}>
                        <Icon name="more" size={18} />
                      </button>
                    </div>
                  </div>
                  {openMoves.has(movementId) && (
                    <SetRows rows={rows} sets={document.sets} equipmentId={equipmentId} confirmId={confirmId} onEdit={(id) => onOpenSet({ editId: id })} onRemove={(id) => remove('set', id)} />
                  )}
                </article>
              )
            })}
          </div>
        )}
        <div className="row">
          <button type="button" className="picker-btn" onClick={startFree} aria-label="选择自由加练动作">
            <span className="picker-label picker-placeholder"><Icon name="plus" size={16} /> 选择动作</span>
            <Icon name="chevronDown" size={16} />
          </button>
        </div>
      </section>

      <section className={sports.length ? 'card compact-card' : 'card compact-card is-empty'}>
        <div className="card-head">
          <h3 className="t-head">其它运动</h3>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onOpenSport({ day })} aria-label="记其它运动"><Icon name="plus" size={14} /> 添加</button>
        </div>
        {sports.length === 0 ? (
          <p className="t-sub empty">{isToday ? '今天还没有记录。' : '这天还没有记录。'}</p>
        ) : (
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
      </section>

      {picker.current && <PickerSheet {...picker.current} onClose={picker.close} />}
      {date.current && <DateSheet {...date.current} open={date.isOpen} onClose={date.close} />}
    </div>
  )
}
