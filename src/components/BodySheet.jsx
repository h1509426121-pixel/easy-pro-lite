import { useState } from 'react'

import { makeBodyStat, withoutRecord, withBodyStat } from '../core/schema.js'
import Icon from './Icon.jsx'
import { useKeyboardInset } from '../hooks/useKeyboardInset.js'
import { useStore } from '../state/StoreContext.jsx'

export const BODY_FIELDS = [
  { key: 'weight', label: '体重（kg）' },
  { key: 'bodyFat', label: '体脂率（%）' },
  { key: 'skeletalMuscle', label: '骨骼肌量（kg）' },
  { key: 'chest', label: '胸围（cm）' },
  { key: 'waist', label: '腰围（cm）' },
  { key: 'hips', label: '臀围（cm）' },
]

const toNumber = (text) => {
  const value = Number(text)
  return text !== '' && Number.isFinite(value) ? value : null
}

/** 身体指标（纯手动）：一天一条，按日期覆盖。 */
export default function BodySheet({ ctx, onClose }) {
  const { document, profile, commit } = useStore()
  const inset = useKeyboardInset()
  const editing = ctx.id
    ? document.bodyStats.find((stat) => stat.id === ctx.id)
    : document.bodyStats.find((stat) => stat.profileId === profile.id && stat.day === ctx.day)
  const [day, setDay] = useState(editing?.day ?? ctx.day)
  const [values, setValues] = useState(() => Object.fromEntries(BODY_FIELDS.map(({ key }) => [key, editing?.[key] ?? ''])))
  const [confirm, setConfirm] = useState(false)

  const save = () => {
    const stat = makeBodyStat({ profileId: profile.id, day, ...Object.fromEntries(BODY_FIELDS.map(({ key }) => [key, toNumber(values[key])])) })
    let next = withBodyStat(document, stat)
    if (editing && editing.id !== stat.id) next = withoutRecord(next, 'body', editing.id)
    if (commit(next)) onClose()
  }

  const remove = () => {
    if (!confirm) {
      setConfirm(true)
      return
    }
    if (commit(withoutRecord(document, 'body', editing.id))) onClose()
  }

  return (
    <div className="sheet-backdrop">
      <section className="sheet" style={{ '--kb': `${inset}px` }} role="dialog" aria-modal="true" aria-label="身体指标">
        <header className="sheet-head">
          <h2 className="t-head">{editing ? '修改身体指标' : '记录身体指标'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
        </header>
        <div className="sheet-body" onFocusCapture={(event) => event.target.scrollIntoView?.({ block: 'center' })}>
          <label className="field">
            <span>日期</span>
            <input className="input" type="date" value={day} onChange={(event) => setDay(event.target.value)} />
          </label>
          {BODY_FIELDS.map(({ key, label }) => (
            <label className="field" key={key}>
              <span>{label}</span>
              <input
                className="input"
                type="number"
                inputMode="decimal"
                step="0.1"
                value={values[key]}
                onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
                placeholder="可不填"
              />
            </label>
          ))}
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
