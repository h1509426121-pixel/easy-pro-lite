import { useEffect, useMemo, useRef, useState } from 'react'

import { listDate, shortDate } from '../core/date.js'
import { displayName, resolveEquipmentForMove } from '../core/equipment.js'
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
import { dayPlan } from '../core/plans.js'
import { makeSet, patchSet, withoutRecord, withSet } from '../core/schema.js'
import { compareToAligned, fallbackReference, preferredMode, setReference } from '../core/setReference.js'
import { usePicker } from '../hooks/usePicker.js'
import { rememberSubstitution } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'
import DateSheet from './DateSheet.jsx'
import Icon from './Icon.jsx'
import PickerSheet from './PickerSheet.jsx'
import { Sheet } from './Sheet.jsx'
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
  const entry = dayPlan(document, profileId, set.day, device.dayOverrides?.[profileId]?.[set.day]).moves.find(({ move }) =>
    [canonicalMovementId(move.id), move.altId ? canonicalMovementId(move.altId) : ''].includes(canonicalMovementId(set.movementId)),
  )
  if (!entry) return null
  const shown = device.subs?.[profileId]?.[set.day]?.[entry.move.id] || resolveEquipmentForMove(document.sets, { profileId, move: entry.move })
  if (shown === set.equipmentId) return null
  return rememberSubstitution(device, profileId, set.day, entry.move.id, set.equipmentId)
}

/** 记组与修改：不区分热身组与正式组；今天第 N 组严格对齐上一次的第 N 组。 */
export default function SetSheet({ ctx, open, openPicker, openDate, onClose, onReplace }) {
  const { document, profile, commit, device, updateDevice } = useStore()
  const picker = usePicker(openPicker)
  const date = usePicker(openDate)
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
    const state = { day: ctx.day, equipmentId, mode, perSide: isPerSide(movementId), note: '' }
    return { ...state, ...prefillFor(reference(state), timed) }
  })
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)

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

  // 长按连发：按住 0.45 秒后每 0.09 秒走一步；抬手、滑走、被系统打断都立刻停。
  const hold = useRef(null)
  const holdEnd = useRef(0)
  const stopHold = () => {
    const repeated = Boolean(hold.current?.repeated)
    clearTimeout(hold.current?.delay)
    clearInterval(hold.current?.repeat)
    hold.current = null
    // 连发过的这次按压，松手时浏览器还会补发一次 click：记下时刻，紧跟着的那次 click 跳过。
    if (repeated) holdEnd.current = performance.now()
  }
  const startHold = (tick) => {
    stopHold()
    holdEnd.current = 0
    const timers = { delay: null, repeat: null, repeated: false }
    timers.delay = setTimeout(() => {
      timers.repeated = true
      tick()
      timers.repeat = setInterval(tick, 90)
    }, 450)
    hold.current = timers
  }
  useEffect(() => stopHold, [])
  const holdProps = (tick) => ({
    onPointerDown: (event) => event.button === 0 && startHold(tick),
    onPointerUp: stopHold,
    onPointerLeave: stopHold,
    onPointerCancel: stopHold,
    onContextMenu: (event) => event.preventDefault(),
  })
  // 轻点照常走一步；长按连发之后紧跟着的那次 click 不再重复计数。
  const tapStep = (tick) => () => {
    if (skipClickAfterHold(holdEnd.current, performance.now())) {
      holdEnd.current = 0
      return
    }
    tick()
  }

  const ref = reference(draft)
  // 没有同条件记录时（换了器械、第一次练这个动作），给一条别的器械上最近的记录做一键沿用。
  const fallback = useMemo(
    () =>
      ref.aligned
        ? null
        : fallbackReference(document.sets, { profileId: profile.id, movementId, equipmentId: draft.equipmentId, mode: draft.mode, day: draft.day, excludeId: editing?.id || '' }),
    [document.sets, profile.id, movementId, draft.equipmentId, draft.mode, draft.day, editing?.id, ref.aligned],
  )
  const weighted = isWeightedMode(draft.mode)
  const weight = weighted ? toWeight(draft.weight) : null
  const reps = toReps(draft.reps)
  const diff = compareToAligned(ref.aligned, { weight, reps })
  const item = EQUIPMENT_BY_ID[draft.equipmentId]
  // 参考写明是上次的第几组：器械卡上看到的是「最近那一组」的重量，两处不标组序容易让人以为读错了数。
  const referenceText = !ref.aligned
    ? '上次没有同条件记录'
    : `上次第 ${ref.exact ? ref.ordinal : ref.rows.length} 组：${describeSet(ref.aligned)}（${ref.lastDay.slice(5).replace('-', '/')}）`
  // 只有相对上次真的变了才给差值胶囊；持平时不显示任何噪音。
  const changed = diff ? [diff.weight, diff.reps].filter((value) => value !== null && value !== 0) : []
  // 差值胶囊的单位与方向跟着计重方式走：计时是秒、每侧要写清是哪一侧；
  // 助力模式下重量越少越好，助力加重是退步，不能标成绿色进步。
  const weightUnit = draft.mode === 'plates' ? ' kg/侧' : draft.mode === 'dumbbell' ? ' kg/只' : ' kg'
  const repsUnit = timed ? ' 秒' : draft.perSide ? ' 次/侧' : ' 次'
  const weightIsProgress = draft.mode === 'assisted' ? diff?.weight < 0 : diff?.weight > 0

  // 首屏只留重量与次数：两侧是大号步进按钮，单手点按就能改，不用每次弹键盘。
  const weightStep = weightIncrement(draft.mode)
  const weightLabel = weightFieldLabel(draft.mode)
  const repsLabel = timed ? '时长（秒）' : draft.perSide ? '每侧次数' : '次数'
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
    const next = editing ? patchSet(document, editing.id, fields) : withSet(document, makeSet(fields))
    if (!commit(next)) return
    // 实际用的器械和当日计划行显示的不一样：记成当天的替换器械，训练页立刻显示成今天真正在练的那台。
    const subs = planEquipmentSubs({ document, device, profileId: profile.id, set: fields })
    if (subs) updateDevice({ subs })
    // 真正写入成功才给提示：调重量、点步进都不弹，免得长按连发时刷屏挡视线。
    showToast(savedToast({ editing: Boolean(editing), ordinal: ref.ordinal, diff, mode: draft.mode, weightUnit, repsUnit }))
    onClose()
  }

  const remove = () => {
    if (!confirm) {
      setConfirm(true)
      return
    }
    if (commit(withoutRecord(document, 'set', editing.id))) onClose()
  }

  return (
    <>
      <Sheet open={open} onClose={onClose} label="记组">
        <header className="sheet-head">
          <h2 className="t-head">
            {name} · 第 {ref.ordinal} 组
            {/* 同机代记防记串：多档案时在标题旁标出当前训练人；只有一个档案时保持极简。 */}
            {document.profiles.length > 1 && <span className="tag who-tag">{profile.name}</span>}
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
        </header>
        <div className="sheet-body" onFocusCapture={keepVisible}>
          <p className="ref-line">{referenceText}</p>
          {/* 上次整轮的各组阶梯：一眼看出上次的加减重节奏。 */}
          {ref.rows.length > 1 && <p className="ref-line ref-ladder">上次全轮：{ref.rows.map(shortSet).join(' · ')}</p>}
          {/* 重量还空着时才给：预填已经填了重量就不必再占位置。 */}
          {fallback && draft.weight === '' && (
            <button
              type="button"
              className="btn btn-sm btn-ghost fill-btn"
              onClick={() => patch({ weight: Number.isFinite(fallback.weight) ? fallback.weight : '', reps: Number.isInteger(fallback.reps) ? fallback.reps : '' })}
            >
              沿用 {shortDate(fallback.day)} {fallback.equipmentId ? '其它器械' : '未标器械'}：{describeSet(fallback)}
            </button>
          )}
          {changed.length > 0 && (
            <p className="diff-row">
              {diff.weight !== null && diff.weight !== 0 && <span className={weightIsProgress ? 'pill is-up' : 'pill'}>{signed(diff.weight, weightUnit)}</span>}
              {diff.reps !== null && diff.reps !== 0 && <span className={diff.reps > 0 ? 'pill is-up' : 'pill'}>{signed(diff.reps, repsUnit)}</span>}
            </p>
          )}
          {weighted && (
            <div className="field">
              <span>{weightLabel}</span>
              <div className="stepper">
                <button type="button" className="step-btn" aria-label={`减少${weightLabel}`} disabled={draft.weight === ''} onClick={tapStep(() => stepWeight(-1))} {...holdProps(() => stepWeight(-1))}><Icon name="minus" /></button>
                <input
                  className="input step-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step={weightStep}
                  value={draft.weight}
                  aria-label={weightLabel}
                  onFocus={(event) => event.target.select()}
                  onChange={(event) => patch({ weight: event.target.value })}
                />
                <button type="button" className="step-btn" aria-label={`增加${weightLabel}`} onClick={tapStep(() => stepWeight(1))} {...holdProps(() => stepWeight(1))}><Icon name="plus" /></button>
              </div>
            </div>
          )}
          <div className="field">
            <span>{repsLabel}</span>
            <div className="stepper">
              <button type="button" className="step-btn" aria-label={`减少${repsLabel}`} disabled={draft.reps === ''} onClick={tapStep(() => stepReps(-1))} {...holdProps(() => stepReps(-1))}><Icon name="minus" /></button>
              <input
                className="input step-input"
                type="number"
                inputMode="numeric"
                min="0"
                value={draft.reps}
                aria-label={repsLabel}
                onFocus={(event) => event.target.select()}
                onChange={(event) => patch({ reps: event.target.value })}
              />
              <button type="button" className="step-btn" aria-label={`增加${repsLabel}`} onClick={tapStep(() => stepReps(1))} {...holdProps(() => stepReps(1))}><Icon name="plus" /></button>
            </div>
          </div>
          <div className="field">
            <span>器械</span>
            <div className="row">
              <span className="field-value">{item ? `${item.displayCode} ${displayName(item)}` : '未指定器械'}</span>
              {/* 换器械只改草稿里的器械：日期、备注、展开状态都留着。弹层不能重建，否则补录历史时改好的日期会被悄悄改回今天。 */}
              {/* day / editId 交给换器械弹窗：「去地图自选」要把记组弹层整个关掉再回来，这两项是还原草稿的全部上下文。 */}
              <button type="button" className="btn btn-ghost" onClick={() => onReplace({ movementId, equipmentId: draft.equipmentId, mode: draft.mode, title: name, day: draft.day, editId: editing?.id || '', onPick: (equipmentId) => retarget({ equipmentId }) })}>换器械</button>
            </div>
          </div>
          <details className="more">
            <summary><Icon name="chevron" size={16} /> 更多选项</summary>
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
        <footer className="sheet-foot">
          {editing && <button type="button" className={confirm ? 'btn btn-lg btn-danger is-confirm' : 'btn btn-lg btn-danger'} onClick={remove}>{confirm ? '确认删除' : '删除'}</button>}
          <button type="button" className="btn btn-lg btn-ghost" onClick={onClose}>取消</button>
          <button type="button" className="btn btn-lg btn-primary" onClick={save}>保存</button>
        </footer>
      </Sheet>
      {picker.current && <PickerSheet {...picker.current} open={picker.isOpen} onClose={picker.close} />}
      {date.current && <DateSheet {...date.current} open={date.isOpen} onClose={date.close} />}
    </>
  )
}
