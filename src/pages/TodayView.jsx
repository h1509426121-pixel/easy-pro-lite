import { useMemo, useRef, useState } from 'react'

import Icon from '../components/Icon.jsx'
import MascotIllustration from '../components/MascotIllustration.jsx'
import { movementPickerOptions } from '../components/movementPicker.js'
import PickerSheet from '../components/PickerSheet.jsx'
import { listDate, localDate } from '../core/date.js'
import { displayName, resolveEquipmentForMove } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, defaultMode, describeSet, movementOptions } from '../core/movements.js'
import { dayPlan } from '../core/plans.js'
import { withoutRecord } from '../core/schema.js'
import { ordinalOnDay, preferredMode } from '../core/setReference.js'
import useProfileScoped from '../hooks/useProfileScoped.js'
import { usePicker } from '../hooks/usePicker.js'
import { rememberSubstitution } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'

/** 目标里的次数 / 时长部分：「3 组 × 10–12 次（…）」→「10–12次」；没有就留空。 */
const repsOf = (target) => {
  const part = String(target ?? '').split('×')[1]
  return part ? part.split('（')[0].trim().replace(/\s+/g, '') : ''
}

/** 今日训练：概览卡 + 极简动作行（定位图标、记一组、更多菜单）+ 自由加练与其它运动。 */
export default function TodayView({ day, onDay, onLocate, onOpenSet, onOpenReplace, onOpenSport, openPicker }) {
  const { document, profile, device, commit, updateDevice } = useStore()
  const picker = usePicker(openPicker)
  const plan = dayPlan(document, profile.id, day)
  const subs = device.subs?.[profile.id]?.[day] ?? {}
  const [confirmId, setConfirmId] = useState('')
  // 日期选择框的展开态跟着训练人走：上一个人翻开的输入框不该挂在下一个人面前。
  const [showDate, setShowDate] = useProfileScoped(profile.id, false)
  const moveOptions = useMemo(() => movementOptions(document.movements), [document.movements])
  const freeOptions = useMemo(() => movementPickerOptions(moveOptions), [moveOptions])
  const todaySets = document.sets.filter((set) => set.profileId === profile.id && set.day === day)
  const sports = document.sports.filter((sport) => sport.profileId === profile.id && sport.day === day)
  const today = localDate()
  // 这一页也能翻到别的日期（补录、看历史），文案里的「今天」只在真的是今天时才说。
  const isToday = day === today
  const total = plan.moves.reduce((sum, entry) => sum + (entry.target || 0), 0)
  const done = plan.moves.reduce((sum, entry) => sum + entry.done, 0)
  const allDone = plan.moves.length > 0 && plan.moves.every((entry) => entry.target && entry.done >= entry.target)
  const percent = total ? Math.min(100, Math.round((done / total) * 100)) : 0
  const full = percent >= 100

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
  const openMenu = (move, equipmentId, item) => {
    const options = [{ value: 'replace', label: '换器械', sub: item ? `${item.displayCode} ${displayName(item)}` : '' }]
    if (subs[move.id]) options.push({ value: 'reset', label: '恢复默认器械', sub: '取消当天的临时替换' })
    picker.open({
      title: move.name,
      options,
      onPick: (action) => {
        if (action === 'replace') replaceMove(move, equipmentId)
        else clearSub(move.id)
      },
    })
  }

  // 自由加练：点触发栏 → 选动作（可搜索、可按部位筛）→ 直接进记组弹层。
  const startFree = () => {
    picker.open({
      title: '选择自由加练动作',
      options: freeOptions.items,
      filters: freeOptions.filters,
      searchPlaceholder: '搜索动作',
      onPick: (movementId) => {
        const equipmentId = resolveEquipmentForMove(document.sets, { profileId: profile.id, move: { id: movementId } })
        onOpenSet({ movementId, equipmentId, day })
      },
    })
  }

  const remove = (kind, id) => {
    if (confirmId !== id) {
      setConfirmId(id)
      return
    }
    setConfirmId('')
    commit(withoutRecord(document, kind, id))
  }

  // 手指点出来的日期（系统选择器）选完就收起；键盘逐位输入时每敲一位都会触发 change，中途收起就再也打不完。
  const typing = useRef(false)
  const pickDay = (value, keepOpen = false) => {
    // 只拦空值：日期输入框自己只会给出完整日期或空串。
    if (!value) return
    onDay(value)
    if (!keepOpen) setShowDate(false)
  }

  return (
    <div className="stack">
      <header className="card day-head">
        <div className="day-line1">
          <button type="button" className="day-date" aria-expanded={showDate} onClick={() => setShowDate((open) => !open)}>
            <span>{listDate(day)} · {plan.dayName}</span>
            <Icon name="chevronDown" size={14} />
          </button>
          <span className="tag">{plan.scheme?.name || '无方案'}</span>
        </div>
        {showDate && (
          <div className="row">
            <input
              className="input"
              type="date"
              value={day}
              aria-label="训练日期"
              onPointerDown={() => { typing.current = false }}
              onKeyDown={(event) => {
                typing.current = true
                if (event.key === 'Enter') setShowDate(false)
              }}
              onChange={(event) => pickDay(event.target.value, typing.current)}
            />
            {day !== today && <button type="button" className="btn btn-ghost" onClick={() => pickDay(today)}>回到今天</button>}
          </div>
        )}
        <div className="day-line2">
          <h2 className="t-head">{plan.day.title}</h2>
          {/* 超额完成时不写「10 / 9 组」这种看着像出错的数字：进度封顶，再单独说明多练了几组。 */}
          {!plan.day.isFreeDay && total > 0 && (
            <span className={full ? 't-sub day-count is-full' : 't-sub day-count'}>
              {done > total ? `${total} / ${total} 组 · 多练 ${done - total} 组` : `${done} / ${total} 组`}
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
          {plan.moves.map(({ move, done: moveDone, target }) => {
            const equipmentId = subs[move.id] || resolveEquipmentForMove(document.sets, { profileId: profile.id, move })
            const item = EQUIPMENT_BY_ID[equipmentId]
            const ids = new Set([canonicalMovementId(move.id), move.altId ? canonicalMovementId(move.altId) : ''])
            const rows = todaySets.filter((set) => ids.has(canonicalMovementId(set.movementId)))
            const finished = Boolean(target && moveDone >= target)
            const reps = repsOf(move.target)
            return (
              <article className="move" key={move.id}>
                <div className="move-line">
                  <div className="move-title">
                    <h3 className="t-head">{move.name}</h3>
                    <div className="move-meta">
                      {reps && <span className="t-sub">{reps}</span>}
                      <span className={finished ? 'pill is-done' : 'pill'}>{target ? `${moveDone}/${target}` : moveDone}</span>
                      {subs[move.id] && <span className="tag">已替换</span>}
                    </div>
                  </div>
                  <div className="move-icons">
                    {item && (
                      <button type="button" className="icon-btn is-quiet" onClick={() => onLocate(equipmentId, move.id)} aria-label={`定位 ${move.name}`}>
                        <Icon name="pin" size={16} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={finished ? 'btn btn-sm btn-done' : 'btn btn-sm btn-primary'}
                      aria-label={finished ? `再记一组 ${move.name}` : `记一组 ${move.name}`}
                      onClick={() => onOpenSet({ movementId: move.id, equipmentId, day })}
                    >
                      {finished ? <><Icon name="check" size={14} /> 已完成</> : '记一组'}
                    </button>
                    <button type="button" className="icon-btn is-quiet" onClick={() => openMenu(move, equipmentId, item)} aria-label={`${move.name} 更多操作`}>
                      <Icon name="more" size={18} />
                    </button>
                  </div>
                </div>
                {rows.length > 0 && (
                  <ul className="record-list">
                    {rows.map((set, index) => {
                      // 组序按「同器械 + 同计重方式」数，和记组弹层标题一致；中途换器械就是另一条序列，从第 1 组数起。
                      const ordinal = ordinalOnDay(document.sets, set) || index + 1
                      // 换过器械时，和当前这台不同的记录行标出器械编码：否则两行「第 1 组 31 kg × 10 次」一模一样，分不清是哪台。
                      const rowItem = EQUIPMENT_BY_ID[set.equipmentId]
                      const onOther = rowItem && set.equipmentId !== equipmentId
                      return (
                        <li key={set.id}>
                          <button type="button" className="record" onClick={() => onOpenSet({ editId: set.id })}>
                            <span>第 {ordinal} 组{onOther && <span className="tag">{rowItem.displayCode}</span>}</span>
                            <span className="t-sub">{describeSet(set)}</span>
                          </button>
                          <button type="button" className={confirmId === set.id ? 'icon-btn is-danger is-confirm' : 'icon-btn is-danger'} onClick={() => remove('set', set.id)} aria-label={`删除第 ${ordinal} 组`}>{confirmId === set.id ? '确认' : <Icon name="close" size={18} />}</button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </article>
            )
          })}
        </section>
      )}

      <section className="card">
        <h3 className="t-head">自由加练</h3>
        <div className="row">
          <button type="button" className="picker-btn" onClick={startFree} aria-label="选择自由加练动作">
            <span className="picker-label picker-placeholder"><Icon name="plus" size={16} /> 选择动作</span>
            <Icon name="chevronDown" size={16} />
          </button>
        </div>
      </section>

      <section className="card">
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
    </div>
  )
}
