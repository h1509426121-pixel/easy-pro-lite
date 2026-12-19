import { Fragment, useState } from 'react'

import { listDate } from '../core/date.js'
import { makeBodyStat, withoutRecord, withBodyStat } from '../core/schema.js'
import { usePicker } from '../hooks/usePicker.js'
import DateSheet from './DateSheet.jsx'
import Icon from './Icon.jsx'
import { Sheet } from './Sheet.jsx'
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
  return text != null && String(text).trim() !== '' && Number.isFinite(value) ? value : null
}

const hasExtra = (values) => BODY_FIELDS.slice(3).some(({ key }) => toNumber(values[key]) !== null)

const valuesOf = (stat) => Object.fromEntries(BODY_FIELDS.map(({ key }) => [key, stat?.[key] ?? '']))

/** 保存前的校验：全空与负数都不放行（全空会写出一条「未填数值」的垃圾记录）。 */
export const bodyError = (values) => {
  const numbers = BODY_FIELDS.map(({ key }) => toNumber(values[key]))
  if (numbers.every((value) => value === null)) return '请至少填写一项'
  if (numbers.some((value) => value !== null && value < 0)) return '数值不能小于 0'
  if (toNumber(values.bodyFat) > 100) return '体脂率不能超过 100%'
  return ''
}

/**
 * 身体指标（纯手动）：一天一条，按日期覆盖。
 * 改日期 = 切换到那一天的记录（载入该日已有数值），保存只写这一天，绝不动到原来那天的数据。
 */
export default function BodySheet({ ctx, open, onClose, openDate }) {
  const { document, profile, commit } = useStore()
  const date = usePicker(openDate)
  const startDay = ctx.id ? document.bodyStats.find((stat) => stat.id === ctx.id)?.day ?? ctx.day : ctx.day
  const [day, setDay] = useState(startDay)
  const [values, setValues] = useState(() => valuesOf(document.bodyStats.find((stat) => stat.profileId === profile.id && stat.day === startDay)))
  const [expanded, setExpanded] = useState(() => hasExtra(values))
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)

  // 标题与删除按钮都以「当前日期那条记录」为准。
  const current = document.bodyStats.find((stat) => stat.profileId === profile.id && stat.day === day) || null

  const changeDay = (next) => {
    setDay(next)
    const nextValues = valuesOf(document.bodyStats.find((stat) => stat.profileId === profile.id && stat.day === next))
    setValues(nextValues)
    setExpanded(hasExtra(nextValues))
    setError('')
    setConfirm(false)
  }
  const patch = (key, value) => {
    setError('')
    setValues((current) => ({ ...current, [key]: value }))
  }

  const save = () => {
    const message = bodyError(values)
    if (message) {
      setError(message)
      return
    }
    const stat = makeBodyStat({ profileId: profile.id, day, ...Object.fromEntries(BODY_FIELDS.map(({ key }) => [key, toNumber(values[key])])) })
    if (commit(withBodyStat(document, stat))) onClose()
  }

  const remove = () => {
    if (!confirm) {
      setConfirm(true)
      return
    }
    if (commit(withoutRecord(document, 'body', current.id))) onClose()
  }

  return (
    <>
      <Sheet open={open} onClose={onClose} label="身体指标">
        <header className="sheet-head">
          <h2 className="t-head">{current ? '修改身体指标' : '记录身体指标'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
        </header>
        <div className="sheet-body body-form" onFocusCapture={(event) => event.target.scrollIntoView?.({ block: 'center' })}>
          <div className="body-form-row body-form-date">
            <span>日期</span>
            {/* 统一日期弹层：点一下就选定，没有「清除」，不会存出没有日期的记录（列表里会显示成「NaN月NaN日」）。 */}
            <button type="button" className="picker-btn" onClick={() => date.open({ value: day, onPick: changeDay })} aria-label="日期">
              <span className="picker-label">{listDate(day)}</span>
              <Icon name="chevronDown" size={16} />
            </button>
          </div>
          {BODY_FIELDS.map(({ key, label }, index) => (
            <Fragment key={key}>
              {index === 3 && <button type="button" className="text-btn body-extra-toggle" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>更多身体指标<Icon name="chevronDown" size={16} /></button>}
              {(index < 3 || expanded) && <label className="body-form-row">
              <span>{label.replace(/（.*）/, '')}</span>
              <input
                className="input"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.1"
                aria-label={label}
                value={values[key]}
                onChange={(event) => patch(key, event.target.value)}
                placeholder="—"
              />
              <span className="body-form-unit">{label.match(/（(.+)）/)?.[1]}</span>
            </label>}
            </Fragment>
          ))}
          {error && <p className="error">{error}</p>}
        </div>
        <footer className="sheet-foot">
          {current && <button type="button" className={confirm ? 'btn btn-lg btn-danger is-confirm' : 'btn btn-lg btn-danger'} onClick={remove}>{confirm ? '确认删除' : '删除'}</button>}
          <button type="button" className="btn btn-lg btn-primary" disabled={BODY_FIELDS.every(({ key }) => toNumber(values[key]) === null)} onClick={save}>保存</button>
        </footer>
      </Sheet>
      {date.current && <DateSheet {...date.current} open={date.isOpen} onClose={date.close} />}
    </>
  )
}
