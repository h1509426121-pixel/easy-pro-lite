import { useState } from 'react'

import { conflictMessage, displayedInput, inputDraftValue, parseEntryNumber, sameEntry } from '../core/entryDraft.js'
import { isoNow, listDate } from '../core/date.js'
import { SPORT_PRESETS } from '../core/movements.js'
import { makeSport, withoutRecord, withSport } from '../core/schema.js'
import { usePicker } from '../hooks/usePicker.js'
import DateSheet from './DateSheet.jsx'
import ChipGroup from './ChipGroup.jsx'
import Icon from './Icon.jsx'
import { Sheet, UnavailableRecordSheet } from './Sheet.jsx'
import { useStore } from '../state/StoreContext.jsx'

/** 保存前的校验：名称必填，时长不能为负（数字键盘上误触「−」会打出负数）。 */
export const sportError = (sportName, duration) => {
  if (!sportName.trim()) return '请填写运动名称'
  if (Number.isNaN(duration)) return '请输入有效的时长'
  if (duration !== null && duration < 0) return '时长不能小于 0'
  return ''
}

/** 记其他运动：8 种预设或自定义名称、时长（分钟）、备注。 */
export default function SportSheet(props) {
  const { document, profile } = useStore()
  const { ctx, open, onClose } = props
  if (!ctx.profileId && ctx.id && !document.sports.some((sport) => sport.id === ctx.id && sport.profileId === profile.id)) {
    return <UnavailableRecordSheet open={open} onClose={onClose} />
  }
  return <SportSheetForm key={JSON.stringify([ctx.profileId || profile.id, ctx.id || '', ctx.day || ''])} {...props} />
}

function SportSheetForm({ ctx, open, onClose, openDate }) {
  const { document, profile, commit } = useStore()
  const ownerId = ctx.profileId || profile.id
  const ownerMismatch = ownerId !== profile.id
  const date = usePicker(openDate)
  const editing = ctx.id ? document.sports.find((sport) => sport.id === ctx.id && sport.profileId === ownerId) : null
  const [baseline] = useState(() => editing)
  const [draft, setDraft] = useState(() => ({
    day: editing?.day ?? ctx.day,
    sportName: editing?.sportName ?? '',
    duration: editing?.duration ?? '',
    note: editing?.note ?? '',
  }))
  const [custom, setCustom] = useState(() => Boolean(editing?.sportName && !SPORT_PRESETS.includes(editing.sportName)))
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const patch = (fields) => {
    setError('')
    setDraft((current) => ({ ...current, ...fields }))
  }

  const save = () => {
    if (open === false || ownerMismatch || (ctx.id && !editing)) return
    if (!sameEntry(baseline, editing)) { setError(conflictMessage); return }
    const sportName = draft.sportName.trim()
    const duration = parseEntryNumber(draft.duration)
    const message = sportError(sportName, duration)
    if (message) {
      setError(message)
      return
    }
    const fields = { profileId: ownerId, day: draft.day, sportName, duration, note: draft.note.trim() }
    const next = editing ? withSport(document, { ...editing, ...fields, updatedAt: isoNow() }) : withSport(document, makeSport(fields))
    if (commit(next, { expectedDocument: document, onError: setError })) onClose()
  }

  const remove = () => {
    if (!editing || open === false || ownerMismatch) return
    if (!sameEntry(baseline, editing)) { setError(conflictMessage); return }
    if (!confirm) {
      setConfirm(true)
      return
    }
    if (commit(withoutRecord(document, 'sport', editing.id), { expectedDocument: document, onError: setError })) onClose()
  }

  return (
    <>
      <Sheet open={open} onClose={onClose} label="记其他运动" className="sport-sheet">
        <header className="sheet-head">
          <h2 className="t-head">{editing ? '修改其他运动' : '记其他运动'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
        </header>
        <div className="sheet-body" onFocusCapture={(event) => event.target.scrollIntoView?.({ block: 'center' })}>
          <ChipGroup scrollFirst="auto" label="运动预设" variant="sports" value={custom ? '__custom__' : draft.sportName} onPick={(name) => {
              if (name === '__custom__') { setCustom(true); if (SPORT_PRESETS.includes(draft.sportName)) patch({ sportName: '' }) }
              else { setCustom(false); patch({ sportName: name }) }
            }}
            items={[...SPORT_PRESETS.map((name) => ({ value: name, label: name })), { value: '__custom__', label: '自定义' }]} />
          {custom && <label className="field">
            <span>项目名称</span>
            <input className="input" type="text" value={draft.sportName} onChange={(event) => patch({ sportName: event.target.value })} placeholder="输入运动名称" />
          </label>}
          <div className="sport-fields">
            <div className="field">
              <span>日期</span>
              {/* 统一日期弹层：点一下就选定，没有「清除」，保存时不会写出一条没有日期的记录。 */}
              <button type="button" className="picker-btn" onClick={() => date.open({ value: draft.day, onPick: (day) => patch({ day }) })} aria-label="日期">
                <span className="picker-label"><Icon name="calendar" size={16} /> {listDate(draft.day)}</span>
                <Icon name="chevronDown" size={16} />
              </button>
            </div>
            <label className="field">
              <span>时长（分钟）</span>
              <input className="input" type="number" inputMode="numeric" min="0" placeholder="可不填" value={displayedInput(draft.duration)} onInput={(event) => patch({ duration: inputDraftValue(event.currentTarget) })} />
            </label>
          </div>
          <label className="field">
            <span>备注</span>
            <input className="input" type="text" value={draft.note} onChange={(event) => patch({ note: event.target.value })} placeholder="可不填" />
          </label>
        </div>
        {(ownerMismatch || error || (ctx.id && !editing)) && <p className="error sheet-inline-error" role="alert">{ownerMismatch ? '原训练人已切换或删除，本次草稿不会记入其他档案。' : error || conflictMessage}</p>}
        <footer className="sheet-foot">
          {editing && <button type="button" className={confirm ? 'btn btn-lg btn-danger is-confirm' : 'btn btn-lg btn-danger'} disabled={ownerMismatch} onClick={remove}>{confirm ? '确认删除' : '删除'}</button>}
          <button type="button" className="btn btn-lg btn-primary" disabled={ownerMismatch || Boolean(ctx.id && !editing)} onClick={save}>保存</button>
        </footer>
      </Sheet>
      {date.current && <DateSheet {...date.current} open={date.isOpen} onClose={date.close} />}
    </>
  )
}
