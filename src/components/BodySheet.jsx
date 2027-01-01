import { Fragment, useRef, useState } from 'react'

import { conflictMessage, displayedInput, inputDraftValue, parseEntryNumber, sameEntry } from '../core/entryDraft.js'
import { BODY_EXTRA_NUMERIC_FIELDS, BODY_EXTRA_TEXT_FIELDS, makeBodyStat, withoutRecord, withBodyStat } from '../core/schema.js'
import { isDataDay } from '../core/dataDates.js'
import { MEASURE_CONDITIONS } from '../core/healthDataSchema.js'
import { isoNow, listDate, localDate } from '../core/date.js'
import { usePicker } from '../hooks/usePicker.js'
import DateSheet from './DateSheet.jsx'
import Icon from './Icon.jsx'
import { Sheet, UnavailableRecordSheet } from './Sheet.jsx'
import { useStore } from '../state/StoreContext.jsx'

export const BODY_FIELDS = [
  { key: 'weight', label: '体重（kg）' },
  { key: 'bodyFat', label: '体脂率（%）' },
  { key: 'skeletalMuscle', label: '骨骼肌量（kg）' },
  { key: 'chest', label: '胸围（cm）' },
  { key: 'waist', label: '腰围（cm）' },
  { key: 'hips', label: '臀围（cm）' },
]

export const EXTRA_BODY_NUMERIC_FIELDS = [
  { key: 'height', label: '身高（cm）' },
  { key: 'leanMass', label: '去脂体重（kg）' },
  { key: 'fatMass', label: '脂肪重量（kg）' },
  { key: 'bodyWater', label: '身体水分（%）' },
  { key: 'bmr', label: '基础代谢（kcal）' },
  { key: 'visceralFat', label: '内脏脂肪等级（级）' },
  { key: 'arm', label: '上臂围（cm）' },
  { key: 'thigh', label: '大腿围（cm）' },
  { key: 'calf', label: '小腿围（cm）' },
  { key: 'neck', label: '颈围（cm）' },
]

const ALL_NUMERIC_FIELDS = [...BODY_FIELDS, ...EXTRA_BODY_NUMERIC_FIELDS]
const extraCircumferences = new Set(['arm','thigh','calf','neck'])
const FORM_NUMERIC_FIELDS = [...BODY_FIELDS,
  ...EXTRA_BODY_NUMERIC_FIELDS.filter(({key})=>extraCircumferences.has(key)),
  ...EXTRA_BODY_NUMERIC_FIELDS.filter(({key})=>!extraCircumferences.has(key)),
]

const hasExtra = (values) =>
  ALL_NUMERIC_FIELDS.slice(3).some(({ key }) => parseEntryNumber(values[key]) !== null) ||
  Boolean(values.measureCondition || values.measureDevice)

const valuesOf = (stat) => Object.fromEntries([
  ...ALL_NUMERIC_FIELDS.map(({ key }) => [key, stat?.[key] ?? '']),
  ['measureCondition', stat?.measureCondition ?? ''],
  ['measureDevice', stat?.measureDevice ?? ''],
])

/** 保存前的校验：全空与负数都不放行（全空会写出一条「未填数值」的垃圾记录）。 */
export const bodyError = (values) => {
  const numbers = ALL_NUMERIC_FIELDS.map(({ key }) => parseEntryNumber(values[key]))
  if (numbers.some(Number.isNaN)) return '请输入有效的数值'
  if (numbers.every((value) => value === null)) return '请至少填写一项'
  if (numbers.some((value) => value !== null && value < 0)) return '数值不能小于 0'
  if (parseEntryNumber(values.bodyFat) > 100) return '体脂率不能超过 100%'
  if (parseEntryNumber(values.bodyWater) > 100) return '身体水分不能超过 100%'
  return ''
}

/**
 * 身体数据（纯手动）：一天一条，按日期覆盖。
 * 改日期 = 切换到那一天的记录（载入该日已有数值），保存只写这一天，绝不动到原来那天的数据。
 */
export function bodyDraftRecord(profileId, day, values, old) {
  const nums = Object.fromEntries(ALL_NUMERIC_FIELDS.map(({ key }) => [key, parseEntryNumber(values[key])]))
  const extraNums = {}
  for (const key of BODY_EXTRA_NUMERIC_FIELDS) {
    if (Number.isFinite(nums[key])) extraNums[key] = nums[key]
  }
  const extraText = {
    ...(values.measureCondition ? { measureCondition: String(values.measureCondition).trim() } : {}),
    ...(values.measureDevice ? { measureDevice: String(values.measureDevice).trim() } : {}),
    measuredAt: old?.measuredAt || isoNow(),
    dataSource: old?.dataSource || 'manual',
  }
  const fresh = makeBodyStat({
    profileId,
    day,
    ...Object.fromEntries(BODY_FIELDS.map(({ key }) => [key, nums[key]])),
    ...extraNums,
    ...Object.fromEntries(Object.entries(extraText).filter(([k]) => BODY_EXTRA_TEXT_FIELDS.includes(k))),
  })
  return old ? { ...old, ...fresh, id: old.id } : fresh
}

export default function BodySheet(props) {
  const { document, profile } = useStore()
  const { ctx, open, onClose } = props
  // Pinned forms retain their draft even when a remote deletion changes the
  // active person. Only legacy, unpinned edit callers need the old fallback.
  if (!ctx.profileId && ctx.id && !document.bodyStats.some(row => row.id === ctx.id && row.profileId === profile.id && isDataDay(row.day))) {
    return <UnavailableRecordSheet open={open} onClose={onClose} />
  }
  return <BodySheetForm key={JSON.stringify([ctx.profileId || profile.id, ctx.id || '', ctx.day || ''])} {...props} />
}

function BodySheetForm({ ctx, open, onClose, openDate }) {
  const { document, profile, commit } = useStore()
  const ownerId = ctx.profileId || profile.id
  const ownerMismatch = ownerId !== profile.id || !document.profiles.some(person => person.id === ownerId)
  const date = usePicker(openDate)
  const atDay = day => document.bodyStats.find(stat => stat.profileId === ownerId && stat.day === day) ?? null
  const initial = ctx.id
    ? document.bodyStats.find(stat => stat.profileId === ownerId && stat.id === ctx.id && isDataDay(stat.day)) ?? null
    : atDay(ctx.day)
  const [initialMissing] = useState(() => Boolean(ctx.id && !initial))
  const blocked = ownerMismatch || initialMissing
  // A date picker may keep the original callback alive through a profile
  // switch. Check the current lock, not only the captured render's profile.
  const blockedRef = useRef(blocked)
  blockedRef.current = blocked
  const [baseline, setBaseline] = useState(() => initial)
  const [day, setDay] = useState(() => initial?.day ?? (isDataDay(ctx.day) ? ctx.day : localDate()))
  const [values, setValues] = useState(() => valuesOf(initial))
  const [expanded, setExpanded] = useState(() => hasExtra(values))
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [pendingDay, setPendingDay] = useState('')
  // A blocked form must never re-arm an old deletion or date-switch prompt
  // if the user returns to its original profile. Adjust before the next paint.
  if (blocked && (pendingDay || confirm)) {
    if (pendingDay) setPendingDay('')
    if (confirm) setConfirm(false)
  }
  const dirty = ALL_NUMERIC_FIELDS.some(({ key }) => !Object.is(parseEntryNumber(values[key]), parseEntryNumber(baseline?.[key])))
    || (values.measureCondition || '') !== (baseline?.measureCondition || '')
    || (values.measureDevice || '') !== (baseline?.measureDevice || '')

  // 标题与删除按钮都以「当前日期那条记录」为准。
  const current = baseline ? document.bodyStats.find(stat => stat.id === baseline.id && stat.profileId === ownerId) ?? null : atDay(day)

  const loadDay = (next) => {
    if (blockedRef.current || !isDataDay(next)) return
    setDay(next)
    const target = atDay(next)
    setBaseline(target)
    const nextValues = valuesOf(target)
    setValues(nextValues)
    setExpanded(hasExtra(nextValues))
    setError('')
    setConfirm(false)
    setPendingDay('')
  }
  const changeDay = (next) => {
    if (blockedRef.current || next === day || !isDataDay(next)) return
    if (dirty) { setPendingDay(next); setConfirm(false); return }
    loadDay(next)
  }
  const patch = (key, value) => {
    setError('')
    setConfirm(false)
    setValues((current) => ({ ...current, [key]: value }))
  }

  const save = () => {
    if (open === false || pendingDay || blockedRef.current) return
    if (!sameEntry(baseline, current)) { setError(conflictMessage); return }
    const message = bodyError(values)
    if (message) {
      setError(message)
      return
    }
    const stat = bodyDraftRecord(ownerId, day, values, baseline)
    if (!baseline && document.bodyStats.some(row => row.id === stat.id)) { setError(conflictMessage); return }
    if (commit(withBodyStat(document, stat), { expectedDocument: document, onError: setError })) onClose()
  }

  const remove = () => {
    if (open === false || !baseline || pendingDay || blockedRef.current) return
    if (!sameEntry(baseline, current)) { setError(conflictMessage); return }
    if (!confirm) {
      setConfirm(true)
      return
    }
    if (commit(withoutRecord(document, 'body', baseline.id), { expectedDocument: document, onError: setError })) onClose()
  }

  return (
    <>
      <Sheet open={open} onClose={onClose} label="身体数据">
        <header className="sheet-head">
          <h2 className="t-head">{baseline ? '修改身体数据' : '记录身体数据'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
        </header>
        <div className="sheet-body body-form" onFocusCapture={(event) => event.target.scrollIntoView?.({ block: 'center' })}>
          <div className="body-form-row body-form-date">
            <span>日期</span>
            {/* 统一日期弹层：点一下就选定，没有「清除」，不会存出没有日期的记录（列表里会显示成「NaN月NaN日」）。 */}
            <button type="button" className="picker-btn" disabled={blocked} onClick={() => date.open({ value: day, onPick: changeDay })} aria-label="日期">
              <span className="picker-label">{listDate(day)}</span>
              <Icon name="chevronDown" size={16} />
            </button>
          </div>
          {FORM_NUMERIC_FIELDS.map(({ key, label }, index) => (
            <Fragment key={key}>
              {index === 3 && <button type="button" className="text-btn body-extra-toggle" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>更多身体数据<Icon name="chevronDown" size={16} /></button>}
              {expanded && [3,10].includes(index) && <p className="t-cap body-extra-heading">{index === 3 ? '身体围度' : '身体成分与其他指标'}</p>}
              {(index < 3 || expanded) && <label className="body-form-row">
              <span>{label.replace(/（.*）/, '')}</span>
              <input
                className="input"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.1"
                aria-label={label}
                value={displayedInput(values[key])}
                onInput={(event) => patch(key, inputDraftValue(event.currentTarget))}
                placeholder="—"
              />
              <span className="body-form-unit">{label.match(/（(.+)）/)?.[1]}</span>
            </label>}
            </Fragment>
          ))}
          {expanded && <>
            <label className="body-form-row">
              <span>测量条件</span>
              <select className="input" aria-label="测量条件" value={values.measureCondition} onChange={(event) => patch('measureCondition', event.target.value)}>
                <option value="">未选择</option>
                {MEASURE_CONDITIONS.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              <span className="body-form-unit" />
            </label>
            <label className="body-form-row">
              <span>测量设备</span>
              <input className="input" type="text" enterKeyHint="done" aria-label="测量设备" value={values.measureDevice} onChange={(event) => patch('measureDevice', event.target.value)} placeholder="选填" />
              <span className="body-form-unit" />
            </label>
          </>}
        </div>
        {(blocked || error) && <p className="error sheet-inline-error" role="alert">{ownerMismatch ? '原训练人已切换或删除，本次草稿不会记入其他档案。' : initialMissing ? conflictMessage : error}</p>}
        {pendingDay && !blocked && <div style={{ padding: '8px var(--pad)' }} role="group" aria-label="确认切换日期">
          <p className="t-sub" role="status">已有未保存修改。切换到{listDate(pendingDay)}将放弃当前修改。</p>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button type="button" className="btn btn-ghost" style={{ flex: 1 }} onClick={() => setPendingDay('')}>继续编辑</button>
            <button type="button" className="btn" style={{ flex: 1 }} onClick={() => loadDay(pendingDay)}>切换日期</button>
          </div>
        </div>}
        <footer className="sheet-foot">
          {baseline && <button type="button" className={confirm ? 'btn btn-lg btn-danger is-confirm' : 'btn btn-lg btn-danger'} disabled={blocked || Boolean(pendingDay)} onClick={remove}>{confirm ? '确认删除' : '删除'}</button>}
          <button type="button" className="btn btn-lg btn-primary" disabled={blocked || Boolean(pendingDay) || ALL_NUMERIC_FIELDS.every(({ key }) => parseEntryNumber(values[key]) === null)} onClick={save}>保存</button>
        </footer>
      </Sheet>
      {date.current && <DateSheet {...date.current} open={date.isOpen} onClose={date.close} />}
    </>
  )
}
