import { useEffect, useMemo, useRef, useState } from 'react'

import { stepHoldMoved } from '../core/interaction.js'
import { suppressGestureClick } from '../core/gestureClick.js'

import { listDate, localDate, shortDate } from '../core/date.js'
import { equipmentLabel, resolveEquipmentForMove } from '../core/equipment.js'
import {
  EQUIPMENT_BY_ID,
  MODE_ORDER,
  canonicalMovementId,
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
import { dayPlan, ownerForMovement } from '../core/plans.js'
import { makeSet, patchSet, withoutRecord, withSet } from '../core/schema.js'
import { compareToAligned, fallbackReference, preferredMode, preferredPerSide, setReference } from '../core/setReference.js'
import { createTrainingFeedback } from '../core/trainingFeedback.js'
import { usePicker } from '../hooks/usePicker.js'
import { rememberSubstitution } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'
import DateSheet from './DateSheet.jsx'
import Icon from './Icon.jsx'
import PickerSheet from './PickerSheet.jsx'
import { Sheet, UnavailableRecordSheet } from './Sheet.jsx'
import { showToast } from './toast.js'

const toWeight = (text) => {
  const value = Number(text)
  return text !== '' && Number.isFinite(value) ? value : null
}
const toReps = (text) => {
  const value = Number.parseInt(text, 10)
  return text !== '' && Number.isInteger(value) ? value : null
}
const signed = (value, unit) => `${value > 0 ? '+' : value < 0 ? '−' : '±'}${Math.abs(value)}${unit}`
/** 左侧字段只留名称，单位交给数字右侧，避免「重量（kg）」与「13 kg」重复表达。 */
const fieldName = (label) => label.replace(/（[^）]*）/g, '')

/** 高频数字行：左侧标签、两侧步进、中间大号等宽数字，单位紧跟数字同一基线。 */
function MetricRow({ label, value, unit, inputMode, stepAttr, onChange, decProps, incProps }) {
  return (
    <div className="metric-row">
      <span className="metric-label">{label}</span>
      <div className="metric-stepper">
        <button type="button" className="step-btn" aria-label={`减少${label}`} disabled={value === ''} {...decProps}><Icon name="minus" /></button>
        <label className="metric-value">
          <input
            className="metric-input"
            style={{ width: `${Math.max(2, Math.min(7, String(value).length + 0.3))}ch` }}
            type="number"
            inputMode={inputMode}
            min="0"
            step={stepAttr}
            value={value}
            aria-label={label}
            onFocus={(event) => event.target.select()}
            onChange={(event) => onChange(event.target.value)}
          />
          <span className="metric-unit">{unit}</span>
        </label>
        <button type="button" className="step-btn" aria-label={`增加${label}`} {...incProps}><Icon name="plus" /></button>
      </div>
    </div>
  )
}

// 只让输入框跟着键盘上移；点步进按钮不滚动，单手连点时弹层不会乱跳。
const keepVisible = (event) => {
  if (event.target.matches?.('input')) event.target.scrollIntoView?.({ block: 'center' })
}

/** 步进：空值按 0 起算，最低到 0；四舍五入到两位小数，避免 0.1 + 0.2 这类浮点尾巴。 */
const stepped = (text, delta) => {
  const current = Number(text)
  const base = text !== '' && Number.isFinite(current) ? current : 0
  return String(Math.max(0, Math.round((base + delta) * 100) / 100))
}

/** 保存前的数值校验：数字键盘上误触「−」会打出负数，负的重量 / 次数没有意义，不能写进历史。 */
export const draftError = (weight, reps) => {
  if (weight === null && reps === null) return '请至少填写重量或次数'
  if ((weight !== null && weight < 0) || (reps !== null && reps < 0)) return '重量和次数不能小于 0'
  return ''
}

/**
 * 长按连发结束后，浏览器会在松手时补发一次 click；400ms 内紧跟着的那次要跳过，否则松手瞬间多跳 1 步。
 * 没连发过的轻点（holdEndedAt 为 0）与之后的键盘触发都不受影响。
 */
export const skipClickAfterHold = (holdEndedAt, now) => holdEndedAt > 0 && now - holdEndedAt < 400

/**
 * 预填：有历史就严格对齐上次的第 N 组（递增负荷习惯不动）；
 * 没有历史但今天已经记过前面几组，就沿用今天上一组，少点几下；
 * 全新动作的第 1 组只给次数 12，重量留给用户输入；计时动作的时长不猜。
 */
export const prefillFor = (ref, timed) => {
  if (ref.aligned) return { weight: ref.aligned.weight ?? '', reps: ref.aligned.reps ?? '' }
  const last = ref.today.at(-1)
  if (last) return { weight: last.weight ?? '', reps: last.reps ?? '' }
  return { weight: '', reps: timed ? '' : '12' }
}

/** 上次整轮的轻量简写：30×12；重量 / 次数缺失时按文字呈现。 */
export const shortSet = (set) => {
  const weight = set.mode === 'bar' ? '空杆' : set.mode === 'body' ? '自重' : Number.isFinite(set.weight) ? set.weight : '重量未填'
  const reps = Number.isInteger(set.reps) ? set.reps : isTimed(set.movementId) ? '时长未填' : '次数未填'
  return `${weight}×${reps}`
}

/** 保存成功的提示文案：修改只说「已更新第 N 组」；新记一组在有提升时带上正向差值。 */
export const savedToast = ({ editing, ordinal, diff = null, mode = '', weightUnit = ' kg', repsUnit = ' 次' }) => {
  if (editing) return `已更新第 ${ordinal} 组`
  const gains = []
  // 助力模式相反：助力减少才是进步。
  const weightUp = diff && (mode === 'assisted' ? diff.weight < 0 : diff.weight > 0)
  if (weightUp) gains.push(signed(diff.weight, weightUnit))
  if (diff && diff.reps > 0) gains.push(signed(diff.reps, repsUnit))
  return [`已记第 ${ordinal} 组`, ...gains].join(' · ')
}

/**
 * 记完一组后反哺当日计划行：这台器械和该行原本显示的不一样，就记成当天的替换器械，
 * 训练页立刻显示成今天实际在练的那台（定位目标也跟着走）。返回要写进 device.subs 的新值；不需要改返回 null。
 */
export function planEquipmentSubs({ document, device, profileId, set }) {
  if (!set?.equipmentId) return null
  const entries = dayPlan(document, profileId, set.day, device.dayOverrides?.[profileId]?.[set.day]).moves
  const owner = ownerForMovement(entries.map(({ move }) => move), set.movementId)
  const entry = entries.find(({ move }) => move === owner)
  if (!entry) return null
  // 备选动作可以计入主动作的目标组数，但不能把备选器械写给主动作。
  // 真正同动作的器械别名仍然允许反哺。
  if (canonicalMovementId(entry.move.id) !== canonicalMovementId(set.movementId)) return null
  const shown = device.subs?.[profileId]?.[set.day]?.[entry.move.id] ?? resolveEquipmentForMove(document.sets, { profileId, move: entry.move })
  if (shown === set.equipmentId) return null
  return rememberSubstitution(device, profileId, set.day, entry.move.id, set.equipmentId)
}

/** 记组与修改：不区分热身组与正式组；今天第 N 组严格对齐上一次的第 N 组。 */
export default function SetSheet(props) {
  const { document, profile } = useStore()
  const { ctx, open, onClose } = props
  if (ctx.editId && !document.sets.some((set) => set.id === ctx.editId && set.profileId === profile.id)) {
    return <UnavailableRecordSheet open={open} onClose={onClose} />
  }
  return <SetSheetForm {...props} />
}

function SetSheetForm({ ctx, open, openPicker, openDate, onClose, onReplace, onTrainingSaved }) {
  const { document, profile, commit, device, updateDevice } = useStore()
  const picker = usePicker(openPicker)
  const date = usePicker(openDate)
  const editing = ctx.editId ? document.sets.find((set) => set.id === ctx.editId && set.profileId === profile.id) : null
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
        // ctx.day 来自「去地图自选器械」：弹层重建时要把用户在记组里改过的日期还原回来。
        day: ctx.day || editing.day,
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
    const perSide = timed ? false : preferredPerSide(document.sets, { profileId: profile.id, movementId, equipmentId, mode, day: ctx.day }, isPerSide(movementId))
    const state = { day: ctx.day, equipmentId, mode, perSide, note: '' }
    return { ...state, ...prefillFor(reference(state), timed) }
  })
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const saved = useRef(false)

  const patch = (fields) => {
    setError('')
    setDraft((current) => ({ ...current, ...fields }))
  }
  // 换了器械 / 计重方式 / 日期就是对到另一条历史序列，新组按新的对齐组重新预填。
  const retarget = (fields) => {
    setError('')
    setDraft((current) => {
      const next = { ...current, ...fields }
      if (editing) return next
      return { ...next, ...prefillFor(reference(next), timed) }
    })
  }

  // 长按连发：起手锁定指针，滑走、捕获丢失、系统打断时立刻停。
  const hold = useRef(null)
  const holdEnd = useRef(0)
  const stopHold = (cancelTap = false, pointerId = undefined, event = null) => {
    const state = hold.current
    if (!state || (pointerId !== undefined && state.id !== pointerId)) return
    clearTimeout(state.delay)
    clearInterval(state.repeat)
    hold.current = null
    // 连发或者滑走取消后的补发 click 都不计数。下一次真实起手立即清除此标记。
    if (state.repeated || cancelTap) {
      holdEnd.current = performance.now()
      if (event) suppressGestureClick(event)
    }
  }
  const startHold = (event, tick) => {
    if (event.isPrimary === false) { stopHold(true, undefined, event); return }
    if (event.pointerType === 'mouse' && event.button !== 0) return
    stopHold()
    holdEnd.current = 0
    const state = { id: event.pointerId, x: event.clientX, y: event.clientY, delay: null, repeat: null, repeated: false }
    state.delay = setTimeout(() => {
      if (hold.current !== state) return
      state.repeated = true
      tick()
      state.repeat = setInterval(tick, 90)
    }, 450)
    hold.current = state
  }
  useEffect(() => () => stopHold(), [])
  useEffect(() => { if (open === false) stopHold(true) }, [open])
  const holdProps = (tick) => ({
    onPointerDown: (event) => startHold(event, tick),
    onPointerMove: (event) => {
      const state = hold.current
      if (state?.id === event.pointerId && stepHoldMoved(state, event, event.currentTarget.getBoundingClientRect())) stopHold(true, event.pointerId, event)
    },
    onPointerUp: (event) => stopHold(false, event.pointerId, event),
    onPointerLeave: (event) => stopHold(true, event.pointerId, event),
    onPointerCancel: (event) => stopHold(true, event.pointerId, event),
    onLostPointerCapture: (event) => stopHold(true, event.pointerId, event),
    onContextMenu: (event) => event.preventDefault(),
  })
  // 键盘操作独立；轻点走一步，连发或滑走后补发的 click 不再重复计数。
  const tapStep = (tick) => (event) => {
    if (event.detail !== 0 && skipClickAfterHold(holdEnd.current, performance.now())) {
      holdEnd.current = 0
      return
    }
    tick()
  }
  const controlProps = (tick) => ({ onClick: tapStep(tick), ...holdProps(tick) })

  const ref = reference(draft)
  // 没有同条件记录时（换了器械、第一次练这个动作），给一条别的器械上最近的记录做一键沿用。
  const fallback = useMemo(
    () =>
      ref.aligned
        ? null
        : fallbackReference(document.sets, { profileId: profile.id, movementId, equipmentId: draft.equipmentId, mode: draft.mode, perSide: draft.perSide, day: draft.day, excludeId: editing?.id || '' }),
    [document.sets, profile.id, movementId, draft.equipmentId, draft.mode, draft.perSide, draft.day, editing?.id, ref.aligned],
  )
  const weighted = isWeightedMode(draft.mode)
  const weight = weighted ? toWeight(draft.weight) : null
  const reps = toReps(draft.reps)
  const diff = compareToAligned(ref.aligned, { weight, reps })
  const item = EQUIPMENT_BY_ID[draft.equipmentId]
  // 只有相对上次真的变了才给差值胶囊；持平时不显示任何噪音。
  const changed = diff ? [diff.weight, diff.reps].filter((value) => value !== null && value !== 0) : []
  const referenceExpandable = ref.rows.length > 1 || Boolean(fallback) || changed.length > 0
  // 差值胶囊的单位与方向跟着计重方式走：计时是秒、每侧要写清是哪一侧；
  // 助力模式下重量越少越好，助力加重是退步，不能标成绿色进步。
  const weightUnit = draft.mode === 'plates' ? ' kg/侧' : draft.mode === 'dumbbell' ? ' kg/只' : ' kg'
  const repsUnit = timed ? ' 秒' : draft.perSide ? ' 次/侧' : ' 次'
  const weightIsProgress = draft.mode === 'assisted' ? diff?.weight < 0 : diff?.weight > 0

  // 首屏只留重量与次数：两侧是大号步进按钮，单手点按就能改，不用每次弹键盘。
  const weightStep = weightIncrement(draft.mode)
  const weightLabel = fieldName(weightFieldLabel(draft.mode))
  const repsLabel = timed ? '时长' : draft.perSide ? '每侧次数' : '次数'
  // 步进按最新草稿算：长按连发时每一拍都接着上一步的结果，不能用闭包里的旧值。
  const step = (field, delta) => {
    setError('')
    setDraft((current) => ({ ...current, [field]: stepped(current[field], delta) }))
  }
  const stepWeight = (direction) => step('weight', direction * weightStep)
  const stepReps = (direction) => step('reps', direction)
  const pickMode = () =>
    picker.open({
      title: '计重方式',
      value: draft.mode,
      options: MODE_ORDER.map((mode) => ({ value: mode, label: modeLabel(mode) })),
      onPick: (mode) => retarget({ mode }),
    })

  const save = () => {
    if (saved.current || open === false) return
    if (ctx.editId && !editing) return
    const message = draftError(weight, reps)
    if (message) {
      setError(message)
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
    const record = editing ? null : makeSet(fields)
    const next = editing ? patchSet(document, editing.id, fields) : withSet(document, record)
    saved.current = true
    if (!commit(next, editing ? { expectedDocument: document } : undefined)) {
      saved.current = false
      return
    }
    // 真实记录已落盘；反馈失败也不能阻止记组弹层退出。
    try {
      const subs = planEquipmentSubs({ document, device, profileId: profile.id, set: fields })
      if (subs) updateDevice({ subs })
      const message = savedToast({ editing: Boolean(editing), ordinal: ref.ordinal })
      const event = record ? createTrainingFeedback({ document, next, device, set: record, reference: ref }) : null
      if (onTrainingSaved) onTrainingSaved(event, message)
      else showToast(message)
    } catch {
      // 不重试写入，不将可选反馈异常误报成保存失败。
    } finally {
      onClose()
    }
  }

  const remove = () => {
    if (!editing || saved.current || open === false) return
    if (!confirm) {
      setConfirm(true)
      return
    }
    if (commit(withoutRecord(document, 'set', editing.id), { expectedDocument: document })) onClose()
  }

  return (
    <>
      <Sheet open={open} onClose={onClose} label="记组">
        <header className="sheet-head set-sheet-head">
          <div className="set-title">
            <h2 className="set-title-main">{name}</h2>
            <p className="set-title-sub">
              <span>第 {ref.ordinal} 组</span>
              {/* 同机代记防记串：多档案时才标出当前训练人。 */}
              {document.profiles.length > 1 && <><span aria-hidden="true">·</span><span className="who-tag">{profile.name}</span></>}
              {/* 补录历史时把日期摆在首屏，避免误记到今天；今日记录不重复展示。 */}
              {draft.day !== localDate() && <><span aria-hidden="true">·</span><span>{listDate(draft.day)}</span></>}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
        </header>
        <div className="sheet-body set-body" onFocusCapture={keepVisible}>
          {/* 上次第 N 组与摘要合成一条可点整行的折叠栏：默认收起，原有整轮 / 差值 / 跨器械参考全部保留。 */}
          {(ref.aligned || fallback) && (referenceExpandable ? <details className="ref-bar">
            <summary>
              <span>{ref.aligned ? `上次第 ${ref.exact ? ref.ordinal : ref.rows.length} 组` : '上次没有同条件记录'}</span>
              <span className="ref-bar-right">
                <strong>{describeSet(ref.aligned || fallback)}</strong>
                <Icon name="chevronDown" size={16} />
              </span>
            </summary>
            <div className="ref-panel">
              {ref.rows.length > 1 && <p className="ref-line ref-ladder">上次全轮：{ref.rows.map(shortSet).join(' · ')}</p>}
              {fallback && draft.weight === '' && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost fill-btn"
                  onClick={() => patch({ weight: Number.isFinite(fallback.weight) ? fallback.weight : '', reps: Number.isInteger(fallback.reps) ? fallback.reps : '' })}
                >
                  沿用 {shortDate(fallback.day)} {fallback.equipmentId ? '其它器械' : '未标器械'}：{describeSet(fallback)}
                </button>
              )}
              {fallback && draft.weight !== '' && <p className="ref-line">其它器械参考：{shortDate(fallback.day)} · {describeSet(fallback)}</p>}
              {changed.length > 0 && (
                <p className="diff-row">
                  {diff.weight !== null && diff.weight !== 0 && <span className={weightIsProgress ? 'pill is-up' : 'pill'}>{signed(diff.weight, weightUnit)}</span>}
                  {diff.reps !== null && diff.reps !== 0 && <span className={diff.reps > 0 ? 'pill is-up' : 'pill'}>{signed(diff.reps, repsUnit)}</span>}
                </p>
              )}
            </div>
          </details> : <div className="ref-bar ref-static">
            <span>{`上次第 ${ref.exact ? ref.ordinal : ref.rows.length} 组`}</span>
            <span className="ref-bar-right"><strong>{describeSet(ref.aligned)}</strong></span>
          </div>)}
          {weighted && (
            <MetricRow
              label={weightLabel}
              value={draft.weight}
              unit={weightUnit.trim()}
              inputMode="decimal"
              stepAttr={weightStep}
              onChange={(value) => patch({ weight: value })}
              decProps={controlProps(() => stepWeight(-1))}
              incProps={controlProps(() => stepWeight(1))}
            />
          )}
          <MetricRow
            label={repsLabel}
            value={draft.reps}
            unit={repsUnit.trim()}
            inputMode="numeric"
            stepAttr="1"
            onChange={(value) => patch({ reps: value })}
            decProps={controlProps(() => stepReps(-1))}
            incProps={controlProps(() => stepReps(1))}
          />
          <div className="set-equipment-row">
            <div className="set-equipment-info">
              <span className="set-equipment-label">当前器械</span>
              <span className="set-equipment-name">{item ? equipmentLabel(item) : '未指定器械'}</span>
            </div>
            {/* 换器械只改草稿里的器械：日期、备注、展开状态都留着。弹层不能重建，否则补录历史时改好的日期会被悄悄改回今天。 */}
            {/* day / editId 交给换器械弹窗：「去地图自选」要把记组弹层整个关掉再回来，这两项是还原草稿的全部上下文。 */}
            <button type="button" className="text-btn set-equipment-change" onClick={() => onReplace({ movementId, equipmentId: draft.equipmentId, mode: draft.mode, title: name, day: draft.day, editId: editing?.id || '', onPick: (equipmentId) => retarget({ equipmentId }) })}>更换 <Icon name="chevron" size={14} /></button>
          </div>
          <details className="more more-options">
            <summary><span>更多选项</span><Icon name="chevronDown" size={16} /></summary>
            <div className="field">
              <span>日期</span>
              {/* 补录历史时改日期：走统一日期弹层，点一下就选定，弹层里没有「清除」，不会存出没有日期的记录。 */}
              <button type="button" className="picker-btn" onClick={() => date.open({ value: draft.day, onPick: (day) => retarget({ day }) })} aria-label="日期">
                <span className="picker-label"><Icon name="calendar" size={16} /> {listDate(draft.day)}</span>
                <Icon name="chevronDown" size={16} />
              </button>
            </div>
            <div className="field">
              <span>计重方式</span>
              <button type="button" className="picker-btn" onClick={pickMode} aria-label="计重方式">
                <span className="picker-label">{modeLabel(draft.mode)}</span>
                <Icon name="chevronDown" size={16} />
              </button>
            </div>
            {!timed && (
              <label className="check">
                <input type="checkbox" checked={draft.perSide} onChange={(event) => retarget({ perSide: event.target.checked })} />
                每侧分别计数
              </label>
            )}
            <label className="field">
              <span>备注</span>
              <input className="input" type="text" value={draft.note} onChange={(event) => patch({ note: event.target.value })} placeholder="可不填" />
            </label>
          </details>
          {error && <p className="error">{error}</p>}
        </div>
        <footer className="sheet-foot set-foot">
          {editing && <button type="button" className={confirm ? 'btn btn-lg btn-danger is-confirm' : 'btn btn-lg btn-danger'} onClick={remove}>{confirm ? '确认删除' : '删除'}</button>}
          <button type="button" className="btn btn-lg btn-primary set-save" onClick={save}>保存第{ref.ordinal}组</button>
        </footer>
      </Sheet>
      {picker.current && <PickerSheet {...picker.current} open={picker.isOpen} onClose={picker.close} />}
      {date.current && <DateSheet {...date.current} open={date.isOpen} onClose={date.close} />}
    </>
  )
}
