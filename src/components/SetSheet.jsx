import { useState } from 'react'

import { shortDate } from '../core/date.js'
import { displayName } from '../core/equipment.js'
import {
  EQUIPMENT_BY_ID,
  MODE_ORDER,
  defaultMode,
  describeSet,
  isPerSide,
  isTimed,
  isWeightedMode,
  modeLabel,
  movementName,
  weightFieldLabel,
  weightIncrement,
} from '../core/movements.js'
import { makeSet, patchSet, withoutRecord, withSet } from '../core/schema.js'
import { compareToAligned, preferredMode, setReference } from '../core/setReference.js'
import { useKeyboardInset } from '../hooks/useKeyboardInset.js'
import { useStore } from '../state/StoreContext.jsx'

const toWeight = (text) => {
  const value = Number(text)
  return text !== '' && Number.isFinite(value) ? value : null
}
const toReps = (text) => {
  const value = Number.parseInt(text, 10)
  return text !== '' && Number.isInteger(value) ? value : null
}
const signed = (value, unit) => `${value > 0 ? '+' : value < 0 ? '−' : '±'}${Math.abs(value)}${unit}`
const keepVisible = (event) => event.target.scrollIntoView?.({ block: 'center' })

/** 记组与修改：不区分热身组与正式组；今天第 N 组严格对齐上一次的第 N 组。 */
export default function SetSheet({ ctx, onClose, onReplace }) {
  const { document, profile, commit } = useStore()
  const inset = useKeyboardInset()
  const editing = ctx.editId ? document.sets.find((set) => set.id === ctx.editId) : null
  const movementId = editing ? editing.movementId : ctx.movementId
  const name = movementName(movementId, document.movements)
  const timed = isTimed(movementId)

  const reference = (state) =>
    setReference(document.sets, {
      profileId: profile.id,
      movementId,
      equipmentId: state.equipmentId,
      mode: state.mode,
      perSide: state.perSide,
      day: state.day,
      excludeId: editing?.id || '',
    })

  const [draft, setDraft] = useState(() => {
    if (editing) {
      return {
        day: editing.day,
        equipmentId: ctx.equipmentId ?? editing.equipmentId,
        mode: editing.mode,
        perSide: editing.perSide,
        weight: editing.weight ?? '',
        reps: editing.reps ?? '',
        note: editing.note || '',
      }
    }
    const equipmentId = ctx.equipmentId || ''
    const mode = preferredMode(document.sets, { profileId: profile.id, movementId, equipmentId, day: ctx.day }) || defaultMode(movementId, equipmentId)
    const state = { day: ctx.day, equipmentId, mode, perSide: isPerSide(movementId), note: '' }
    const aligned = reference(state).aligned
    return { ...state, weight: aligned?.weight ?? '', reps: aligned?.reps ?? '' }
  })
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)

  const patch = (fields) => setDraft((current) => ({ ...current, ...fields }))
  // 换了器械 / 计重方式 / 日期就是对到另一条历史序列，新组按新的对齐组重新预填。
  const retarget = (fields) =>
    setDraft((current) => {
      const next = { ...current, ...fields }
      if (editing) return next
      const aligned = reference(next).aligned
      return { ...next, weight: aligned?.weight ?? '', reps: aligned?.reps ?? '' }
    })

  const ref = reference(draft)
  const weighted = isWeightedMode(draft.mode)
  const weight = weighted ? toWeight(draft.weight) : null
  const reps = toReps(draft.reps)
  const diff = compareToAligned(ref.aligned, { weight, reps })
  const item = EQUIPMENT_BY_ID[draft.equipmentId]
  const referenceText = !ref.aligned
    ? '上次没有同条件记录'
    : ref.exact
      ? `上次第 ${ref.ordinal} 组：${describeSet(ref.aligned)}`
      : `上次共 ${ref.rows.length} 组，沿用第 ${ref.rows.length} 组：${describeSet(ref.aligned)}`

  const save = () => {
    if (weight === null && reps === null) {
      setError('请至少填写重量或次数')
      return
    }
    const fields = {
      profileId: profile.id,
      day: draft.day,
      movementId,
      movementName: name,
      equipmentId: draft.equipmentId,
      mode: draft.mode,
      weight,
      reps,
      perSide: draft.perSide,
      note: draft.note.trim(),
    }
    const next = editing ? patchSet(document, editing.id, fields) : withSet(document, makeSet(fields))
    if (commit(next)) onClose()
  }

  const remove = () => {
    if (!confirm) {
      setConfirm(true)
      return
    }
    if (commit(withoutRecord(document, 'set', editing.id))) onClose()
  }

  return (
    <div className="sheet-backdrop">
      <section className="sheet" style={{ '--kb': `${inset}px` }} role="dialog" aria-modal="true" aria-label="记组">
        <header className="sheet-head">
          <h2>{name} · 第 {ref.ordinal} 组</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">✕</button>
        </header>
        <div className="sheet-body" onFocusCapture={keepVisible}>
          <p className="ref-line">
            {referenceText}
            {ref.lastDay && <span className="muted">（{shortDate(ref.lastDay)}）</span>}
          </p>
          {diff && (diff.weight !== null || diff.reps !== null) && (
            <p className="diff-row">
              {diff.weight !== null && <span className={diff.weight > 0 ? 'pill is-up' : 'pill'}>{diff.weight === 0 ? '重量持平' : `重量 ${signed(diff.weight, ' kg')}`}</span>}
              {diff.reps !== null && <span className={diff.reps > 0 ? 'pill is-up' : 'pill'}>{diff.reps === 0 ? '次数持平' : `次数 ${signed(diff.reps, ' 次')}`}</span>}
            </p>
          )}
          <label className="field">
            <span>日期</span>
            <input className="input" type="date" value={draft.day} onChange={(event) => retarget({ day: event.target.value })} />
          </label>
          <label className="field">
            <span>计重方式</span>
            <select className="input" value={draft.mode} onChange={(event) => retarget({ mode: event.target.value })}>
              {MODE_ORDER.map((mode) => <option key={mode} value={mode}>{modeLabel(mode)}</option>)}
            </select>
          </label>
          {weighted && (
            <label className="field">
              <span>{weightFieldLabel(draft.mode)}</span>
              <input
                className="input"
                type="number"
                inputMode="decimal"
                step={weightIncrement(draft.mode)}
                value={draft.weight}
                onChange={(event) => patch({ weight: event.target.value })}
              />
            </label>
          )}
          <label className="field">
            <span>{timed ? '时长（秒）' : draft.perSide ? '每侧次数' : '次数'}</span>
            <input className="input" type="number" inputMode="numeric" value={draft.reps} onChange={(event) => patch({ reps: event.target.value })} />
          </label>
          {!timed && (
            <label className="check">
              <input type="checkbox" checked={draft.perSide} onChange={(event) => retarget({ perSide: event.target.checked })} />
              每侧分别计数
            </label>
          )}
          <div className="field">
            <span>器械</span>
            <div className="row">
              <span className="field-value">{item ? `${item.displayCode} ${displayName(item)}` : '未指定器械'}</span>
              <button type="button" className="btn btn-ghost" onClick={() => onReplace({ movementId, equipmentId: draft.equipmentId, mode: draft.mode, title: name })}>换器械</button>
            </div>
          </div>
          <label className="field">
            <span>备注</span>
            <input className="input" type="text" value={draft.note} onChange={(event) => patch({ note: event.target.value })} placeholder="可不填" />
          </label>
          {ref.unmarked && (
            <p className="hint">未标器械旧记录参考：{shortDate(ref.unmarked.day)} {ref.unmarked.rows.map(describeSet).join('；')}</p>
          )}
          {error && <p className="error">{error}</p>}
        </div>
        <footer className="sheet-foot">
          {editing && <button type="button" className="btn btn-danger" onClick={remove}>{confirm ? '确认删除' : '删除'}</button>}
          <button type="button" className="btn btn-ghost" onClick={onClose}>取消</button>
          <button type="button" className="btn btn-primary" onClick={save}>保存</button>
        </footer>
      </section>
    </div>
  )
}
