import { useState } from 'react'

import { isoNow } from '../core/date.js'
import Icon from './Icon.jsx'
import { SPORT_PRESETS } from '../core/movements.js'
import { makeSport, withoutRecord, withSport } from '../core/schema.js'
import { useKeyboardInset } from '../hooks/useKeyboardInset.js'
import { useStore } from '../state/StoreContext.jsx'

const toDuration = (text) => {
  const value = Number(text)
  return text !== '' && Number.isFinite(value) ? value : null
}

/** 保存前的校验：名称必填，时长不能为负（数字键盘上误触「−」会打出负数）。 */
export const sportError = (sportName, duration) => {
  if (!sportName.trim()) return '请填写运动名称'
  if (duration !== null && duration < 0) return '时长不能小于 0'
  return ''
}

/** 记其它运动：8 种预设或自定义名称、时长（分钟）、备注。 */
export default function SportSheet({ ctx, onClose }) {
  const { document, profile, commit } = useStore()
  const inset = useKeyboardInset()
  const editing = ctx.id ? document.sports.find((sport) => sport.id === ctx.id) : null
  const [draft, setDraft] = useState(() => ({
    day: editing?.day ?? ctx.day,
    sportName: editing?.sportName ?? '',
    duration: editing?.duration ?? '',
    note: editing?.note ?? '',
  }))
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const patch = (fields) => {
    setError('')
    setDraft((current) => ({ ...current, ...fields }))
  }

  const save = () => {
    const sportName = draft.sportName.trim()
    const duration = toDuration(draft.duration)
    const message = sportError(sportName, duration)
    if (message) {
      setError(message)
      return
    }
    const fields = { profileId: profile.id, day: draft.day, sportName, duration, note: draft.note.trim() }
    const next = editing ? withSport(document, { ...editing, ...fields, updatedAt: isoNow() }) : withSport(document, makeSport(fields))
    if (commit(next)) onClose()
  }

  const remove = () => {
    if (!confirm) {
      setConfirm(true)
      return
    }
    if (commit(withoutRecord(document, 'sport', editing.id))) onClose()
  }

  return (
    <div className="sheet-backdrop">
      <section className="sheet" style={{ '--kb': `${inset}px` }} role="dialog" aria-modal="true" aria-label="记其它运动">
        <header className="sheet-head">
          <h2 className="t-head">{editing ? '修改其它运动' : '记其它运动'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
        </header>
        <div className="sheet-body" onFocusCapture={(event) => event.target.scrollIntoView?.({ block: 'center' })}>
          <div className="chips">
            {SPORT_PRESETS.map((name) => (
              <button key={name} type="button" className={draft.sportName === name ? 'chip is-active' : 'chip'} onClick={() => patch({ sportName: name })}>{name}</button>
            ))}
          </div>
          <label className="field">
            <span>项目名称</span>
            <input className="input" type="text" value={draft.sportName} onChange={(event) => patch({ sportName: event.target.value })} placeholder="点上面的预设，或自己写" />
          </label>
          <label className="field">
            <span>日期</span>
            {/* 清空日期后保存会写出一条没有日期的记录：空值直接弹回原来的日期。 */}
            <input className="input" type="date" value={draft.day} onChange={(event) => event.target.value && patch({ day: event.target.value })} />
          </label>
          <label className="field">
            <span>时长（分钟）</span>
            <input className="input" type="number" inputMode="numeric" min="0" value={draft.duration} onChange={(event) => patch({ duration: event.target.value })} />
          </label>
          <label className="field">
            <span>备注</span>
            <input className="input" type="text" value={draft.note} onChange={(event) => patch({ note: event.target.value })} placeholder="可不填" />
          </label>
          {error && <p className="error">{error}</p>}
        </div>
        <footer className="sheet-foot">
          {editing && <button type="button" className={confirm ? 'btn btn-lg btn-danger is-confirm' : 'btn btn-lg btn-danger'} onClick={remove}>{confirm ? '确认删除' : '删除'}</button>}
          <button type="button" className="btn btn-lg btn-ghost" onClick={onClose}>取消</button>
          <button type="button" className="btn btn-lg btn-primary" onClick={save}>保存</button>
        </footer>
      </section>
    </div>
  )
}
