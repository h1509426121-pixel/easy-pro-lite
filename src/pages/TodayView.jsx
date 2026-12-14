import { useMemo, useState } from 'react'

import Icon from '../components/Icon.jsx'
import { localDate, shortDate, validDate } from '../core/date.js'
import { displayName, resolveEquipmentForMove } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, defaultMode, describeSet, movementOptions } from '../core/movements.js'
import { dayPlan } from '../core/plans.js'
import { withoutRecord } from '../core/schema.js'
import { preferredMode } from '../core/setReference.js'
import { rememberSubstitution } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'

/** 今日训练：周计划动作 + 完成组数、定位、换器械、自由加练、其它运动。 */
export default function TodayView({ day, onDay, onLocate, onOpenSet, onOpenReplace, onOpenSport }) {
  const { document, profile, device, commit, updateDevice } = useStore()
  const plan = dayPlan(document, profile.id, day)
  const subs = device.subs?.[profile.id]?.[day] ?? {}
  const [freeMove, setFreeMove] = useState('')
  const [confirmId, setConfirmId] = useState('')
  const [showDate, setShowDate] = useState(false)
  const options = useMemo(() => movementOptions(document.movements), [document.movements])
  const todaySets = document.sets.filter((set) => set.profileId === profile.id && set.day === day)
  const sports = document.sports.filter((sport) => sport.profileId === profile.id && sport.day === day)
  const today = localDate()

  const rememberSub = (moveId, equipmentId) => {
    updateDevice({ subs: rememberSubstitution(device, profile.id, day, moveId, equipmentId) })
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

  const startFree = () => {
    const equipmentId = resolveEquipmentForMove(document.sets, { profileId: profile.id, move: { id: freeMove } })
    onOpenSet({ movementId: freeMove, equipmentId, day })
  }

  const remove = (kind, id) => {
    if (confirmId !== id) {
      setConfirmId(id)
      return
    }
    setConfirmId('')
    commit(withoutRecord(document, kind, id))
  }

  // 原生日期框收在标题里：点标题才展开，选完日期自动收起，首屏留给今天的动作。
  const pickDay = (value) => {
    if (!validDate(value)) return
    onDay(value)
    setShowDate(false)
  }

  return (
    <div className="stack">
      <header className="card day-head">
        <h2>
          <button type="button" className="day-switch" aria-expanded={showDate} onClick={() => setShowDate((open) => !open)}>
            <span>{plan.dayName}{day === today ? ' · 今天' : ` · ${shortDate(day)}`}</span>
            <Icon name="chevron" size={16} />
          </button>
        </h2>
        {showDate && (
          <div className="row">
            <input className="input" type="date" value={day} aria-label="训练日期" onChange={(event) => pickDay(event.target.value)} />
            {day !== today && <button type="button" className="btn btn-ghost" onClick={() => pickDay(today)}>回到今天</button>}
          </div>
        )}
        <p className="day-title">{plan.day.title}</p>
        {plan.day.note && <p className="muted">{plan.day.note}</p>}
        <p className="muted">当前方案：{plan.scheme?.name || '无'}</p>
      </header>

      {plan.day.isFreeDay && <p className="card empty">今天不排固定计划，想练就自由加练或记其它运动。</p>}

      {plan.moves.map(({ move, done, target }) => {
        const equipmentId = subs[move.id] || resolveEquipmentForMove(document.sets, { profileId: profile.id, move })
        const item = EQUIPMENT_BY_ID[equipmentId]
        const ids = new Set([canonicalMovementId(move.id), move.altId ? canonicalMovementId(move.altId) : ''])
        const rows = todaySets.filter((set) => ids.has(canonicalMovementId(set.movementId)))
        return (
          <article className="card move" key={move.id}>
            <div className="move-head">
              <div>
                <h3>{move.name}</h3>
                <p className="muted">{move.target || '按计划练'}{move.altName ? ` · 可换 ${move.altName}` : ''}</p>
              </div>
              <span className={target && done >= target ? 'pill is-done' : 'pill'}>{done}{target ? ` / ${target}` : ''} 组</span>
            </div>
            <p className="move-eq">
              {item ? `${item.displayCode} ${displayName(item)}` : '没有找到对应器械'}
              {subs[move.id] && <span className="tag">今日已替换</span>}
            </p>
            <div className="row wrap">
              <button type="button" className="btn btn-ghost" disabled={!item} onClick={() => onLocate(equipmentId, move.id)} aria-label={`定位 ${move.name}`}><Icon name="pin" size={16} /> 定位</button>
              <button type="button" className="btn btn-ghost" onClick={() => replaceMove(move, equipmentId)}>换器械</button>
              <button type="button" className="btn btn-primary" onClick={() => onOpenSet({ movementId: move.id, equipmentId, day })}>记一组</button>
            </div>
            {rows.length > 0 && (
              <ul className="record-list">
                {rows.map((set, index) => (
                  <li key={set.id}>
                    <button type="button" className="record" onClick={() => onOpenSet({ editId: set.id })}>
                      <span>第 {index + 1} 组</span>
                      <span className="muted">{describeSet(set)}</span>
                    </button>
                    <button type="button" className={confirmId === set.id ? 'icon-btn is-danger' : 'icon-btn'} onClick={() => remove('set', set.id)} aria-label={`删除第 ${index + 1} 组`}>{confirmId === set.id ? '确认' : <Icon name="close" size={18} />}</button>
                  </li>
                ))}
              </ul>
            )}
          </article>
        )
      })}

      <section className="card">
        <h3>自由加练</h3>
        <div className="row">
          <select className="input" value={freeMove} aria-label="选择动作" onChange={(event) => setFreeMove(event.target.value)}>
            <option value="">选一个动作…</option>
            {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
          <button type="button" className="btn btn-primary" disabled={!freeMove} onClick={startFree}>开记</button>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>其它运动</h3>
          <button type="button" className="btn btn-ghost" onClick={() => onOpenSport({ day })}><Icon name="plus" size={16} /> 记其它运动</button>
        </div>
        {sports.length === 0 ? (
          <p className="muted">今天还没有记录。</p>
        ) : (
          <ul className="record-list">
            {sports.map((sport) => (
              <li key={sport.id}>
                <button type="button" className="record" onClick={() => onOpenSport({ id: sport.id })}>
                  <span>{sport.sportName}</span>
                  <span className="muted">{[sport.duration ? `${sport.duration} 分钟` : '', sport.note].filter(Boolean).join(' · ') || '已记录'}</span>
                </button>
                <button type="button" className={confirmId === sport.id ? 'icon-btn is-danger' : 'icon-btn'} onClick={() => remove('sport', sport.id)} aria-label={`删除 ${sport.sportName}`}>{confirmId === sport.id ? '确认' : <Icon name="close" size={18} />}</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
