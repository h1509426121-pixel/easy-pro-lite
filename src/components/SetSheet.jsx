import { useEffect, useMemo, useRef, useState } from 'react'
import '../ux-today.css'
import './set-sheet.css'

import { originalUnit, labelInUnit, trainingSetText, trainingRecordName } from './trainingRecordPresentation.js'
import { growthKey } from '../core/growth.js'
import { useStepHold } from '../hooks/useStepHold.js'

import { conflictMessage, displayedInput, inputDraftValue, parseEntryNumber, sameEntry } from '../core/entryDraft.js'
import { listDate, localDate, shortDate } from '../core/date.js'
import { compactEquipmentLabel, mapViewFor, resolveEquipmentForMove, equipmentSupports } from '../core/equipment.js'
import {
  EQUIPMENT_BY_ID,
  MODE_ORDER,
  canonicalMovementId,
  defaultMode,
  trainingDefaultMode,
  describeSetWeight,
  isPerSide,
  isDistance, isTimed,
  isWeightedMode,
  modeLabel,
  weightIncrement,
} from '../core/movements.js'
import { ownerForMovement, planSetIntentFields, planSlotId, usesExplicitPlanIntent, usesVersionedPlanIntent } from '../core/plans.js'
import { dayDecisionProjection } from '../core/dayPlanState.js'
import { completeMeasurementError } from '../core/dataProgress.js'
import { makeSet, patchSet, withoutRecord, withSet } from '../core/schema.js'
import { compareToAligned, hasUncertainLoadNote, readOnlyLoadReference, preferredMode, preferredPerSide, setReference, activeTrialRepeatDraft } from '../core/setReference.js'
import { FREE_WEIGHT_CONTEXT, loadContextOf, loadContextLabel, machineContext, standardFreeWeight, equipmentContextKey, comparableLoad, weightModeUnit } from '../core/loadContext.js'
import { FRIEND_TRIAL_STAGE2_ENABLED } from '../core/friendTrialPhase.js'
import { personalMachineChoices } from '../core/personalGymMap.js'
import { trialSessionFor } from '../core/friendTrialSession.js'
import { assignSetSessionId, trialSessionFresh } from '../core/trainingSessionTiming.js'
import { RIR_OPTIONS, SET_SCHEMA_VERSION, localTimeZone, normalizeRir } from '../core/trainingMetricsMeta.js'
import { buildLoadSnapshot } from '../core/loadStandardization.js'
import { listEquipmentSpecs } from '../core/healthStore.js'
import { isoNow } from '../core/date.js'
import { createTrainingFeedback } from '../core/trainingFeedback.js'
import { recordUsage } from '../core/experienceMetrics.js'
import { createSetExperience } from '../core/experienceFlow.js'
import { usePicker } from '../hooks/usePicker.js'
import { rememberSubstitution } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'
import DateSheet from './DateSheet.jsx'
import Icon from './Icon.jsx'
import PickerSheet from './PickerSheet.jsx'
import { Sheet, UnavailableRecordSheet } from './Sheet.jsx'
import { showToast } from './toast.js'

const signed = (value, unit) => `${value > 0 ? '+' : value < 0 ? '−' : '±'}${Math.abs(value)}${unit}`
/** 高频数字行：左侧标签、两侧步进、中间大号等宽数字，单位紧跟数字同一基线。 */
function MetricRow({ label, value, unit, inputMode, stepAttr, inputRef, nextField, onChange, decProps, incProps, showEmptyDash = false }) {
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
            ref={inputRef}
            enterKeyHint={nextField ? 'next' : 'done'}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
              event.preventDefault()
              // 数字键盘只移动焦点或收键盘，不提交；保存永远是一项明确操作。
              if (event.repeat) return
              if (nextField?.current) nextField.current.focus()
              else event.currentTarget.blur()
            }}
            min="0"
            step={stepAttr}
            value={displayedInput(value)}
            placeholder={showEmptyDash ? "–" : undefined}
            aria-label={label}
            onFocus={(event) => event.target.select()}
            onInput={(event) => onChange(inputDraftValue(event.currentTarget))}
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
  if (Number.isNaN(weight)) return '请输入有效的重量'
  if (reps !== null && !Number.isSafeInteger(reps)) return '次数、时长或距离必须为整数'
  if (weight === null && reps === null) return '请至少填写重量或次数'
  if ((weight !== null && weight < 0) || (reps !== null && reps < 0)) return '重量和次数不能小于 0'
  return ''
}

/**
 * 长按连发结束后，浏览器会在松手时补发一次 click；400ms 内紧跟着的那次要跳过，否则松手瞬间多跳 1 步。
 * 没连发过的轻点（holdEndedAt 为 0）与之后的键盘触发都不受影响。
 */
export { skipClickAfterHold } from '../hooks/useStepHold.js'

/**
 * 预填：有历史就严格对齐上次的第 N 组（递增负荷习惯不动）；
 * 没有历史但今天已经记过前面几组，就沿用今天上一组，少点几下；
 * 全新动作没有可靠历史，不猜任何数值；用户明确输入后才保存。
 */
export const prefillFor = (ref, timed) => {
  const last = ref.aligned || (!ref.unconfirmed && ref.today.at(-1))
  if (last && !hasUncertainLoadNote(last)) return { weight: originalUnit(last) === 'kg' ? last.weight ?? '' : '', reps: last.reps ?? '' }
  return { weight: '', reps: '' }
}

/** 上次整轮的轻量简写：30×12；重量 / 次数缺失时按文字呈现。 */
export const shortSet = (set, explicitUnit = originalUnit(set) !== 'kg') => {
  const weight = set.mode === 'bar' ? '空杆' : set.mode === 'body' ? '自重' : Number.isFinite(set.weight) ? (explicitUnit ? labelInUnit(describeSetWeight(set), set) : set.weight) : '重量未填'
  const reps = Number.isInteger(set.reps) ? set.reps : isDistance(set.movementId) ? '距离未填' : isTimed(set.movementId) ? '时长未填' : '次数未填'
  return `${weight}×${reps}${Number.isInteger(set.reps) ? isDistance(set.movementId) ? '米' : isTimed(set.movementId) ? '秒' : '' : ''}${hasUncertainLoadNote(set) ? '（待确认）' : ''}`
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
  if (!set?.equipmentId || mapViewFor(device, document.profiles?.find(p => p.id === profileId), FRIEND_TRIAL_STAGE2_ENABLED) !== 'built-in') return null
  const {plan} = dayDecisionProjection(document, device, profileId, set.day)
  const entries = plan.moves
  const intentBased = usesVersionedPlanIntent(set) || usesExplicitPlanIntent(document.profiles?.find(p => p.id === profileId))
  const owner = intentBased ? null : ownerForMovement(entries.map(({ move }) => move), set.movementId)
  const entry = intentBased
    ? entries.find(({ move }) => planSlotId(plan.scheme, plan.weekday, move) === set.planSlotId)
    : entries.find(({ move }) => move === owner)
  if (!entry) return null
  // 备选动作可以计入主动作的目标组数，但不能把备选器械写给主动作。
  // 真正同动作的器械别名仍然允许反哺。
  if (canonicalMovementId(entry.move.id) !== canonicalMovementId(set.movementId)) return null
  const shown = device.subs?.[profileId]?.[set.day]?.[entry.move.id] ?? resolveEquipmentForMove(document.sets, { profileId, move: entry.move })
  if (shown === set.equipmentId) return null
  return rememberSubstitution(device, profileId, set.day, entry.move.id, set.equipmentId)
}

/** 记组与修改：不区分热身组与正式组；今天第 N 组严格对齐上一次的第 N 组。 */
export function restoreMapDraft(fresh, old, editing = false) {
  if (!old) return fresh
  // Same equipment: restore the exact unit and manually entered values. A new
  // equipment type keeps only values whose units still mean the same thing.
  const sameEquipment = fresh.equipmentId === old.equipmentId
  return { ...fresh, mode: sameEquipment ? old.mode : fresh.mode, perSide: old.perSide,
    weight: sameEquipment || (editing && fresh.mode === old.mode) ? old.weight : fresh.weight,
    reps: old.reps, note: old.note }
}

export default function SetSheet(props) {
  const { document, profile } = useStore()
  const { ctx, open, onClose } = props
  if (!ctx.profileId && ctx.editId && !document.sets.some((set) => set.id === ctx.editId && set.profileId === profile.id)) {
    return <UnavailableRecordSheet open={open} onClose={onClose} />
  }
  return <SetSheetForm key={ctx.profileId || profile.id} {...props} />
}

function SetSheetForm({ ctx, open, openPicker, openDate, onClose, onReplace, onTrainingSaved, quickBuddyName, onSaveThenBuddy }) {
  const { document, profile, commit, device, updateDevice, getCurrentDocument } = useStore()
  const ownerId = ctx.profileId || profile.id
  const generic = ctx.personalGym === true || mapViewFor(device, profile, FRIEND_TRIAL_STAGE2_ENABLED) !== 'built-in'
  const ownerMismatch = ownerId !== profile.id
  const picker = usePicker(openPicker)
  const date = usePicker(openDate)
  const editing = ctx.editId ? document.sets.find((set) => set.id === ctx.editId && set.profileId === ownerId) : null
  const [baseline] = useState(() => ctx.editBaseline ?? editing)
  const movementId = editing?.movementId ?? baseline?.movementId ?? ctx.movementId
  // An orphaned catalogue entry keeps its recorded name on edit and on the
  // explicit "+" from that exact same-person, same-movement record.
  const nameSource = editing || (ctx.nameFromSetId && document.sets.find(s => s.id === ctx.nameFromSetId && s.profileId === ownerId && s.movementId === movementId))
  const name = trainingRecordName(movementId, document.movements, nameSource?.movementName)
  const timed = isTimed(movementId)
  const distance = isDistance(movementId)

  const reference = (state) =>
    setReference(document.sets, {
      profileId: ownerId,
      movementId,
      equipmentId: state.equipmentId,
      generic,
      loadContext: state.loadContext,
      mode: state.mode,
      perSide: state.perSide,
      day: state.day,
      excludeId: editing?.id || '',
    })

  // A '+' on an actual current-workout row may carry its original physical
  // station even when the map is hidden; never trust a naked stale map ID.
  const session = trialSessionFor(device, ownerId).active
  const active = !ctx.draft && ownerId === profile.id && ctx.day === localDate() && trialSessionFresh(session)
    ? session : null
  const source = ctx.repeatFromId && active?.day === ctx.day && active.ids.includes(ctx.repeatFromId)
    ? document.sets.find(row => row.id === ctx.repeatFromId && row.profileId === ownerId && row.day === ctx.day &&
        canonicalMovementId(row.movementId) === canonicalMovementId(movementId) &&
        row.equipmentId === ctx.equipmentId && (row.planSlotId ?? null) === (ctx.planSlotId ?? null))
    : null
  const allowedEquipment = generic ? source?.equipmentId || '' : ctx.equipmentId || ''
  const [draft, setDraft] = useState(() => {
    if (editing) {
      const target = generic ? (editing.equipmentId || '') : ctx.equipmentId ?? editing.equipmentId
      const changedEquipment = target !== editing.equipmentId
      const mode = changedEquipment ? preferredMode(document.sets, { profileId: ownerId, movementId, equipmentId: target, day: ctx.day || editing.day }) || defaultMode(movementId, target) : editing.mode
      return restoreMapDraft({
        // ctx.day 来自「去地图自选器械」：弹层重建时要把用户在记组里改过的日期还原回来。
        day: ctx.day || editing.day,
        equipmentId: target,
        loadContext: editing.loadContext || '',
        mode,
        perSide: editing.perSide,
        weight: mode === editing.mode ? editing.weight ?? '' : '',
        reps: editing.reps ?? '',
        note: editing.note || '',
      }, ctx.draft, true)
    }
    const equipmentId = allowedEquipment
    // A gym-map tile is a specific station and counting mode, not a guess
    // from the last anonymous group. Only accept a validated explicit context.
    const initialMode = generic && MODE_ORDER.includes(ctx.initialMode) &&
      (ctx.initialMode === 'body' || Boolean(loadContextOf({movementId,mode:ctx.initialMode,loadContext:ctx.loadContext})))
      ? ctx.initialMode : ''
    // An explicit plus during the current workout starts from the actual last
    // complete group, including user-chosen mode. Never infer an unknown
    // station's load from an older workout or from a different explicit node.
    const continuation = active && (!generic || !ctx.equipmentId || source) && activeTrialRepeatDraft({
      ...document,
      // Preserve the actual row ordering. Do not fall back to an older group
      // just because the latest imported load cannot populate a kg input.
      sets:document.sets.map(row => originalUnit(row) !== 'kg' ? {...row,weight:null} : row),
    }, {
      profileId:ownerId, movementId, day:ctx.day, equipmentId,
      planSlotId:ctx.planSlotId ?? null,
      ...(Object.hasOwn(ctx,'loadContext') && ctx.loadContext !== undefined ? {loadContext:ctx.loadContext} : {}),
      ...(initialMode || ctx.mode ? {mode:initialMode || ctx.mode} : {}),
      ...(typeof ctx.perSide === 'boolean' ? {perSide:ctx.perSide} : {}),
    },active)
    if (continuation && continuation.equipmentId === equipmentId) return {
      day:ctx.day,equipmentId,loadContext:continuation.loadContext || '',
      mode:continuation.mode,perSide:continuation.perSide,
      weight:continuation.weight ?? '',reps:continuation.reps ?? '',note:'',
    }
    const defaultCount = initialMode || trainingDefaultMode(movementId, equipmentId)
    // Across workouts only standard free weights or a deliberately selected
    // station are comparable; a named machine used earlier today is not an opt-in.
    const returnedContext = generic ? loadContextOf({ movementId, mode: defaultCount, loadContext: ctx.loadContext }) : ''
    const loadContext = returnedContext || (generic && standardFreeWeight(movementId, defaultCount) ? FREE_WEIGHT_CONTEXT : '')
    const pref = { profileId: ownerId, movementId, equipmentId, day: ctx.day, loadContext, contextMode: defaultCount }
    const mode = initialMode || preferredMode(document.sets, pref) || defaultCount
    const perSide = timed ? false : preferredPerSide(document.sets, { ...pref, mode }, isPerSide(movementId))
    const state = { day: ctx.day, equipmentId, loadContext, mode, perSide, note: '' }
    return restoreMapDraft({ ...state, ...prefillFor(reference(state), timed || distance) }, ctx.draft)
  })
  const [rir, setRir] = useState(() => (editing ? normalizeRir(editing).rir : null))
  const [eqSpecs, setEqSpecs] = useState({})
  useEffect(() => {
    let activeFlag = true
    listEquipmentSpecs(ownerId).then(specs => { if (activeFlag) setEqSpecs(specs || {}) }).catch(() => {})
    return () => { activeFlag = false }
  }, [ownerId])
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const saved = useRef(false)
  const [experience] = useState(() => createSetExperience({record: recordUsage}))
  // Count only new-set forms, never edit inputs or values. A strict-mode effect replay is idempotent.
  useEffect(() => {
    if (ctx.editId) return
    if (open !== false) experience.open()
    else experience.finish(false)
  }, [ctx.editId, open, experience])
  const repsField = useRef(null)
  // Guesses may follow the target station; an explicit entry is not a guess.
  const manual = useRef({
    weight: Boolean(ctx.draft?.manual?.weight),
    reps: Boolean(ctx.draft?.manual?.reps),
  })

  const patch = (fields) => {
    for (const field of ['weight', 'reps']) if (field in fields) manual.current[field] = true
    setError('')
    setDraft((current) => ({ ...current, ...fields }))
  }
  // 新参考只替换自动预填，不替换用户实际输入。单位改变时留空，绝不把旧数字作新单位。
  const retarget = (fields) => {
    const typed = { ...manual.current }
    const station = Object.hasOwn(fields, 'equipmentId')
    setError('')
    setDraft((current) => {
      if (Object.entries(fields).every(([key, value]) => current[key] === value)) return current
      const next = { ...current, ...fields }
      if (station) {
        const ctx = { profileId: ownerId, movementId, equipmentId: next.equipmentId, day: next.day }
        next.mode = preferredMode(document.sets, ctx) || defaultMode(movementId, next.equipmentId)
        // Changing equipment is not consent to change the meaning of an entered rep count.
        next.perSide = editing || typed.reps
          ? current.perSide
          : !timed && !distance && preferredPerSide(document.sets, { ...ctx, mode: next.mode }, isPerSide(movementId))
      }
      if (!editing && Object.hasOwn(fields,'loadContext') && next.loadContext !== current.loadContext && next.loadContext) {
        const context = {profileId:ownerId, movementId, equipmentId:next.equipmentId, day:next.day, generic, loadContext:next.loadContext, contextMode:next.mode}
        next.mode = preferredMode(document.sets, context) || next.mode
        if (!typed.reps && !timed && !distance) next.perSide = preferredPerSide(document.sets, {...context,mode:next.mode}, next.perSide)
      }
      if (generic && !editing && next.loadContext === FREE_WEIGHT_CONTEXT && !standardFreeWeight(movementId, next.mode)) next.loadContext = ''
      if (generic && !editing && !next.loadContext && standardFreeWeight(movementId, next.mode)) next.loadContext = FREE_WEIGHT_CONTEXT
      if (generic && next.mode === 'body') next.loadContext = ''
      // Comparing numbers implies comparing the same load. Never carry a
      // typed or auto-filled weight into a different generic machine context.
      const contextChanged =
        equipmentContextKey({ ...next, movementId }) !== equipmentContextKey({ ...current, movementId })
      // Naming an unmarked machine is a classification of the measured set,
      // not an instruction to throw away a number the person just entered.
      // In edit mode, context changes also relabel the historical record;
      // physical station and counting-mode changes retain previous semantics.
      const labelledCurrent = contextChanged && !comparableLoad({ ...current, movementId }) && Boolean(loadContextOf({ ...next, movementId }))
      const weightCompatible = next.mode === current.mode && (!contextChanged || (editing || (!station && labelledCurrent)))
      const repsCompatible = next.perSide === current.perSide
      if (editing) return {
        ...next,
        weight: weightCompatible ? current.weight : '',
        reps: repsCompatible ? current.reps : '',
      }
      const fill = prefillFor(reference(next), timed || distance)
      if (typed.weight && (!contextChanged || labelledCurrent)) fill.weight = weightCompatible ? current.weight : ''
      if (contextChanged && !comparableLoad({ ...next, movementId })) fill.weight = ''
      if (typed.reps) fill.reps = repsCompatible ? current.reps : ''
      return { ...next, ...fill }
    })
  }

  const controlProps = useStepHold(open !== false)

  const ref = useMemo(() => reference(draft), [document.sets, ownerId, movementId, draft.equipmentId, generic, draft.loadContext, draft.mode, draft.perSide, draft.day, editing?.id])
  // Other or unconfirmed resistance scales are useful reading-only hints.
  // Even a mapped station's different-machine history is not a one-tap copy.
  const historyHint = useMemo(() => ref.aligned ? null : readOnlyLoadReference(document.sets, {
    profileId: ownerId, movementId, equipmentId: draft.equipmentId, loadContext: draft.loadContext,
    mode: draft.mode, perSide: draft.perSide, day: draft.day, excludeId: editing?.id || '',
    activeIds: active?.day === draft.day ? active.ids : [],
  }), [document.sets, ownerId, movementId, draft.equipmentId, draft.loadContext, draft.mode,
    draft.perSide, draft.day, editing?.id, ref.aligned, active])
  const historyHintLabel = historyHint && (comparableLoad(historyHint) && comparableLoad({...draft, movementId}) ? '其他器械，仅供参考' : '器械未确认，仅供参考')
  const weighted = isWeightedMode(draft.mode)
  const weight = weighted ? parseEntryNumber(draft.weight) : null
  const reps = parseEntryNumber(draft.reps, true)
  // The stored generic profile, not a map display preference, owns accounting.
  // A new group must have complete measurements. Zero weight is a real measurement.
  const measurementError = draftError(weight, reps) || completeMeasurementError({ mode: draft.mode, weight, reps })
  const diff = originalUnit(ref.aligned) !== originalUnit(editing) ? null : compareToAligned(ref.aligned, { weight, reps, note:draft.note })
  const item = EQUIPMENT_BY_ID[draft.equipmentId]
  // 只有相对上次真的变了才给差值胶囊；持平时不显示任何噪音。
  const changed = diff ? [diff.weight, diff.reps].filter((value) => value !== null && value !== 0) : []
  const ladderNeedsUnits = ref.rows.some(row => originalUnit(row) !== 'kg')
  const referenceExpandable = ref.rows.length > 1 || changed.length > 0
  // 差值胶囊的单位与方向跟着计重方式走：计时是秒、每侧要写清是哪一侧；
  // 助力模式下重量越少越好，助力加重是退步，不能标成绿色进步。
  const weightUnit = labelInUnit(draft.mode === 'plates' ? ' kg/侧' : draft.mode === 'dumbbell' ? ' kg/只' : ' kg', editing)
  const repsUnit = distance ? ' 米' : timed ? ' 秒' : draft.perSide ? ' 次/侧' : ' 次'
  const weightIsProgress = draft.mode === 'assisted' ? diff?.weight < 0 : diff?.weight > 0

  // 首屏只留重量与次数：两侧是大号步进按钮，单手点按就能改，不用每次弹键盘。
  const weightStep = weightIncrement(draft.mode)
  const weightLabel = draft.mode === 'assisted' ? '助力' : '重量'
  const repsLabel = distance ? '距离' : timed ? '时长' : draft.perSide ? '每侧次数' : '次数'
  // 步进按最新草稿算：长按连发时每一拍都接着上一步的结果，不能用闭包里的旧值。
  const step = (field, delta) => {
    manual.current[field] = true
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

  const contextLabel = loadContextLabel({ ...draft, movementId })
  const machineChoices = useMemo(()=>personalMachineChoices(document, ownerId, movementId, draft.day),[document,ownerId,movementId,draft.day])
  const chooseContext = () => picker.open({
    title: '器械标记（选填）',
    value: draft.loadContext || '',
    options: [{ value: '', label: '不指定；只记训练' }, ...machineChoices],
    searchPlaceholder: '搜索或输入本台器械的简称',
    onPick: loadContext => {
      const mode = !editing && machineChoices.find(c=>c.value===loadContext)?.mode
      retarget({loadContext,...(mode?{mode}:{})})
    },
    onCreate: label => {
      const loadContext = machineContext(label)
      if (loadContext) retarget({ loadContext })
      else setError('器械简称需在 40 个字以内')
    },
  })
  const quickBuddyAvailable = !ctx.editId && Boolean(quickBuddyName && onSaveThenBuddy) && draft.day === localDate()
  const save = (thenBuddy = false) => {
    if (saved.current || open === false || ownerMismatch) return
    if (generic && draft.equipmentId !== (editing?.equipmentId || allowedEquipment)) { setError('训练设置已变化，请重新打开记组'); return }
    if (!sameEntry(baseline, editing)) { setError(conflictMessage); return }
    if (ctx.editId && !editing) return
    if (draft.equipmentId && !equipmentSupports(draft.equipmentId, movementId) && (!editing || draft.equipmentId !== editing.equipmentId)) {
      setError('请选择支持此动作的实际器械')
      return
    }
    const message = measurementError
    if (message) {
      setError(message)
      return
    }
    const todayIso = localDate()
    const isBackfill = draft.day !== todayIso
    const nowStamp = isoNow()
    const eqSpec = draft.equipmentId ? eqSpecs[draft.equipmentId] : null
    const snapshot = !editing ? buildLoadSnapshot(eqSpec, { equipmentId: draft.equipmentId, movementId, mode: draft.mode, perSide: draft.perSide }) : undefined
    const fields = {
      profileId: ownerId,
      day: draft.day,
      movementId,
      movementName: editing?.movementName || name,
      equipmentId: draft.equipmentId,
      mode: draft.mode,
      weight,
      reps,
      perSide: draft.perSide,
      note: draft.note.trim(),
      // Do not retrofit an old unknown record. Editing may explicitly change its
      // context; clear the old marker if changing the associated counting mode.
      ...(draft.loadContext || editing?.loadContext ? { loadContext: loadContextOf({ ...draft, movementId }) || null } : {}),
      ...planSetIntentFields({ document, profile, ctx: { ...ctx, profileId: ownerId }, day: draft.day, editing }),
      ...(editing ? (editing.setType === 'warmup' || editing.setType === 'work' ? { setType: editing.setType } : {}) : { setType: 'work' }),
      ...(rir === null
        ? (editing && editing.rir !== undefined ? { rir: null, rirCapped: null } : {})
        : { rir, ...(rir === 4 ? { rirCapped: true } : { rirCapped: null }) }),
      ...(editing ? {} : {
        recordedAt: nowStamp,
        performedAt: isBackfill ? null : nowStamp,
        recordSource: isBackfill ? 'backfill' : 'live',
        timeAccuracy: isBackfill ? 'unknown' : 'estimated',
        timezone: localTimeZone(),
        sessionId: assignSetSessionId(document.sets, { profileId: ownerId, day: draft.day, performedAt: isBackfill ? null : nowStamp, createdAt: nowStamp }),
        ...(weighted ? { weightUnit: 'kg' } : {}),
        ...(snapshot ? { loadSnapshot: snapshot } : {}),
        schemaVersion: SET_SCHEMA_VERSION,
      }),
    }
    const record = editing ? null : makeSet(fields)
    const next = editing ? patchSet(document, editing.id, fields) : withSet(document, record)
    saved.current = true
    if (!commit(next, { expectedDocument: document, onError: setError })) {
      saved.current = false
      if (!ctx.editId) experience.failed()
      return
    }
    if (!ctx.editId) experience.finish(true)
    // 真实记录已落盘；反馈失败也不能阻止记组弹层退出。
    let transitioned = false
    try {
      const subs = planEquipmentSubs({ document, device, profileId: ownerId, set: { ...editing, ...fields } })
      if (subs) updateDevice({ subs })
      const message = savedToast({ editing: Boolean(editing), ordinal: ref.ordinal })
      const event = record ? createTrainingFeedback({ document, next, device, set: record, reference: ref }) : null
      // Historic growth keys predate imported units. Keep completion feedback
      // intact; suppress a transient gain if its raw-unit series is ambiguous.
      const feedback = event?.label && weighted && document.sets.some(row => row.profileId === ownerId && row.day <= record.day &&
        originalUnit(row) !== originalUnit(record) && growthKey(row) === growthKey(record))
        ? { ...event, kind:'normal', label:'' } : event
      const reviewSlots = record && !record.planSlotId && draft.day === ctx.day && Array.isArray(ctx.planReviewSlots) && ctx.planReviewSlots.length > 1 ? ctx.planReviewSlots : null
      // commit() may stamp a different sync version; compare against the
      // immutable row actually committed, not the pre-commit makeSet draft.
      const committedRecord = record && typeof getCurrentDocument === 'function'
        ? getCurrentDocument().sets.find(row => row.id === record.id && row.profileId === ownerId)
        : null
      const undo = committedRecord ? () => {
        const current = getCurrentDocument()
        const savedRecord = current.sets.find(row => row.id === committedRecord.id && row.profileId === ownerId)
        if (!sameEntry(committedRecord, savedRecord)) { showToast('记录已变化，无法撤销'); return false }
        return commit(withoutRecord(current, 'set', record.id), {expectedDocument:current,onError:showToast})
      } : undefined
      // Keep the established two-argument contract for legacy callers and
      // edits. Only completed new saves carry undo metadata.
      if (onTrainingSaved) {
        if (undo || (committedRecord && reviewSlots)) onTrainingSaved(feedback, message, {record:committedRecord,...(undo ? {undo} : {}),...(reviewSlots ? {planReviewSlots:reviewSlots} : {})})
        else onTrainingSaved(feedback, message)
      }
      else showToast(message)
      if (thenBuddy && quickBuddyAvailable && record) transitioned = onSaveThenBuddy({ day: fields.day, movementId, movementName: name, equipmentId: fields.equipmentId, ...(fields.planSlotId ? { planSlotId: fields.planSlotId } : {}), ...(fields.loadContext ? { loadContext: fields.loadContext } : {}) }) === true
    } catch {
      // 不重试写入，不将可选反馈异常误报成保存失败。
    } finally {
      if (!transitioned) onClose()
    }
  }

  const remove = () => {
    if (!editing || saved.current || open === false || ownerMismatch) return
    if (!sameEntry(baseline, editing)) { setError(conflictMessage); return }
    if (!confirm) {
      setConfirm(true)
      return
    }
    if (commit(withoutRecord(document, 'set', editing.id), { expectedDocument: document, onError: setError })) onClose()
  }

  return (
    <>
      <Sheet open={open} onClose={onClose} label="记组" className="record-set-sheet" onClickCapture={ctx.editId ? undefined : event => { if (event.target?.closest?.('button,summary,input,select,textarea')) experience.click() }}>
        <header className="sheet-head set-sheet-head">
          <div className="set-title">
            <h2 className="set-title-main">{name}</h2>
            <p className="set-title-sub">
              <span>第 {ref.ordinal} 组</span>
              {/* 同机代记防记串：多档案时才标出当前训练人。 */}
              {document.profiles.length > 1 && <><span aria-hidden="true">·</span><span className="who-tag">{profile.name}</span></>}
              {/* 补录历史时把日期摆在首屏，避免误记到今天；今日记录不重复展示。 */}
              {draft.day !== localDate() && <><span aria-hidden="true">·</span><span>{listDate(draft.day)}</span></>}
              {generic && !draft.equipmentId && loadContextOf({...draft,movementId}).startsWith('machine:') && <><span aria-hidden="true">·</span><span className="set-machine-tag">{contextLabel}</span></>}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
        </header>
        <div className="sheet-body set-body" onFocusCapture={keepVisible}>
          {/* Exact prior-N alignment keeps its expandable whole-session and
              difference panel; different-machine history is read-only below. */}
          {ref.aligned && (referenceExpandable ? <details className="ref-bar">
            <summary>
              <span>{`上次第 ${ref.exact ? ref.ordinal : ref.rows.length} 组`}</span>
              <span className="ref-bar-right">
                <strong>{trainingSetText(ref.aligned)}{hasUncertainLoadNote(ref.aligned)?' · 待确认':''}</strong>
                <Icon name="chevronDown" size={16} />
              </span>
            </summary>
            <div className="ref-panel">
              {ref.rows.length > 1 && <p className="ref-line ref-ladder">上次全轮：{ref.rows.map(row => shortSet(row, ladderNeedsUnits)).join(' · ')}</p>}
              {changed.length > 0 && (
                <p className="diff-row">
                  {diff.weight !== null && diff.weight !== 0 && <span className={weightIsProgress ? 'pill is-up' : 'pill'}>{signed(diff.weight, weightUnit)}</span>}
                  {diff.reps !== null && diff.reps !== 0 && <span className={diff.reps > 0 ? 'pill is-up' : 'pill'}>{signed(diff.reps, repsUnit)}</span>}
                </p>
              )}
            </div>
          </details> : <div className="ref-bar ref-static">
            <span>{`上次第 ${ref.exact ? ref.ordinal : ref.rows.length} 组`}</span>
            <span className="ref-bar-right"><strong>{trainingSetText(ref.aligned)}{hasUncertainLoadNote(ref.aligned)?' · 待确认':''}</strong></span>
          </div>)}
          {historyHint && <div className="ref-bar ref-static ref-readonly">
            <span>{shortDate(historyHint.day)} · {historyHintLabel}</span>
            <span className="ref-bar-right"><strong>{trainingSetText(historyHint, {explicitTotal:true})}{hasUncertainLoadNote(historyHint) ? ' · 待确认' : ''}</strong></span>
          </div>}
          {weighted && (
            <MetricRow
              label={weightLabel}
              value={draft.weight}
              showEmptyDash
              unit={labelInUnit(weightModeUnit(draft.mode), editing)}
              inputMode="decimal"
              nextField={repsField}
              stepAttr={weightStep}
              onChange={(value) => patch({ weight: value })}
              decProps={controlProps(() => stepWeight(-1))}
              incProps={controlProps(() => stepWeight(1))}
            />
          )}
          <MetricRow
            label={repsLabel}
            value={draft.reps}
            showEmptyDash
            unit={repsUnit.trim()}
            inputMode="numeric"
            inputRef={repsField}
            stepAttr="1"
            onChange={(value) => patch({ reps: value })}
            decProps={controlProps(() => stepReps(-1))}
            incProps={controlProps(() => stepReps(1))}
          />
          {!timed && !distance && <div className="set-meta-controls" role="group" aria-label="剩余次数（选填）">
            <div className="set-meta-line">
              <span className="set-meta-label">还能做几次</span>
              <div className="set-inline-pills" role="group" aria-label="剩余次数">
                {RIR_OPTIONS.map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    className="set-mini-pill"
                    disabled={ownerMismatch}
                    aria-label={opt.value === 0 ? '力竭' : opt.capped ? '至少还能做4次' : `还能做${opt.label}`}
                    aria-pressed={rir === opt.value}
                    onClick={() => setRir(cur => (cur === opt.value ? null : opt.value))}
                  >
                    {opt.value === 0 ? '力竭' : opt.capped ? '4+' : String(opt.value)}
                  </button>
                ))}
              </div>
            </div>
          </div>}
          {(!generic || draft.equipmentId) && <div className="set-equipment-row">
            <div className="set-equipment-info">
              <span className="set-equipment-name">{item ? compactEquipmentLabel(item, Object.values(EQUIPMENT_BY_ID).filter(other => equipmentSupports(other.id, movementId))) : '未指定器械'}</span>
            </div>
            {/* 换器械只改草稿里的器械：日期、备注、展开状态都留着。弹层不能重建，否则补录历史时改好的日期会被悄悄改回今天。 */}
            {/* day / editId 交给换器械弹窗：「去地图自选」要把记组弹层整个关掉再回来，同时带走草稿及编辑基线。 */}
            {!generic && <button type="button" className="text-btn set-equipment-change" disabled={ownerMismatch} onClick={() => onReplace({ profileId: ownerId, movementId, equipmentId: draft.equipmentId, mode: draft.mode, title: name, day: draft.day, editId: editing?.id || '', draft: { ...draft, manual: { ...manual.current } }, ...planSetIntentFields({ document, profile, ctx: { ...ctx, profileId: ownerId }, day: draft.day, editing }), ...(draft.day === ctx.day && Array.isArray(ctx.planReviewSlots) ? { planReviewSlots: ctx.planReviewSlots } : {}), ...(!editing && !Object.hasOwn(ctx,'planSlotId') ? { planMatchOnDifferentMove:true } : {}), ...(baseline ? { editBaseline: baseline } : {}), onPick: (equipmentId) => retarget({ equipmentId }) })}>更换 <Icon name="chevron" size={14} /></button>}
          </div>}
          <details className="more more-options">
            <summary><span>更多</span><Icon name="chevronDown" size={16} /></summary>
          {generic && !draft.equipmentId && draft.mode !== 'body' && (!standardFreeWeight(movementId, draft.mode) || machineChoices.length > 0 || contextLabel && draft.loadContext !== FREE_WEIGHT_CONTEXT) && (
            <div className="set-context-row">
              <button type="button" className="text-btn" disabled={ownerMismatch} onClick={chooseContext} aria-label="器械标记（选填）">
                {contextLabel ? `${contextLabel} · 更换` : '标记器械（选填）'}
              </button>
            </div>
          )}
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
            {!timed && !distance && (
              <label className="check">
                <input type="checkbox" checked={draft.perSide} onChange={(event) => retarget({ perSide: event.target.checked })} />
                每侧分别计数
              </label>
            )}
            <label className="field">
              <span>备注</span>
              <input
                className="input"
                type="text"
                enterKeyHint="done"
                value={draft.note}
                onChange={(event) => patch({ note: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
                  event.preventDefault()
                  if (!event.repeat) event.currentTarget.blur()
                }}
                placeholder="可不填"
              />
            </label>
          </details>
        </div>
        {(ownerMismatch || error || (ctx.editId && !editing)) && <p className="error sheet-inline-error" role="alert">{ownerMismatch ? '原训练人已切换或删除，本次草稿不会记入其他档案。' : error || conflictMessage}</p>}
        <footer className={'sheet-foot set-foot' + (quickBuddyAvailable ? ' buddy-quick-foot' : '')}>
          {editing && <button type="button" className={confirm ? 'btn btn-lg btn-danger is-confirm' : 'btn btn-lg btn-danger'} disabled={ownerMismatch} onClick={remove}>{confirm ? '确认删除' : '删除'}</button>}
          <button type="button" className="btn btn-lg btn-primary set-save" disabled={ownerMismatch || Boolean(measurementError) || Boolean(ctx.editId && !editing)} onClick={() => save()} aria-label={`保存第${ref.ordinal}组`}>保存</button>
          {quickBuddyAvailable && <button type="button" className="btn btn-ghost" disabled={ownerMismatch || Boolean(measurementError)} onClick={() => save(true)}>{`保存并帮${quickBuddyName}记`}</button>}
        </footer>
      </Sheet>
      {picker.current && <PickerSheet {...picker.current} open={picker.isOpen} onClose={picker.close} />}
      {date.current && <DateSheet {...date.current} open={date.isOpen} onClose={date.close} />}
    </>
  )
}
