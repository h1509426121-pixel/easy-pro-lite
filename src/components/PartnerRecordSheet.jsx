import './set-sheet.css'
import { completeMeasurementError } from '../core/dataProgress.js'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { listDate, localDate } from '../core/date.js'
import { displayedInput, inputDraftValue, parseEntryNumber } from '../core/entryDraft.js'
import { equipmentLabel, equipmentSupports } from '../core/equipment.js'
import {
  EQUIPMENT, EQUIPMENT_BY_ID, PRESET_BY_ID, MODE_ORDER, defaultMode, trainingDefaultMode, trainingMovementOptions, equipmentAlias, isDistance, isPerSide, isTimed, isWeightedMode,
  modeLabel, movementOptions, weightFieldLabel, weightIncrement,
} from '../core/movements.js'
import { newId, validCalendarDay } from '../core/schema.js'
import { FREE_WEIGHT_CONTEXT, machineContext, loadContextOf, standardFreeWeight, weightModeUnit } from '../core/loadContext.js'
import { assertLitePartnerSet, validateLitePartnerAck } from '../core/partnerNativeCodec.js'
import { assertBuddyTrainingSet, validBuddyPlanSlot, hasBuddyTrainingIntent } from '../core/buddyTrainingV2.js'
import { hasUncertainLoadNote } from '../core/setReference.js'
import { useStepHold } from '../hooks/useStepHold.js'
import Icon from './Icon.jsx'
import MonthCalendar from './MonthCalendar.jsx'
import { movementPickerOptions } from './movementPicker.js'
import PickerSheet from './PickerSheet.jsx'
import { Sheet } from './Sheet.jsx'

const RECORD_LAYER = 'partner-record'
const PICKER_LAYER = 'partner-record-picker'
// Catalogue uses the current document-bound release scope, never a stale
// module-level list or another athlete's custom/private movement library.
const partnerOptions = () => movementOptions([])
const standaloneOptions = () => movementOptions([], {gymMode:'generic'})
/** A newly selected remote action never implies a specific gym or station.
 * The full catalog remains available to validate explicitly passed context and
 * exact prior pending records. */
export function standalonePartnerMovement(movementId) {
  const move = standaloneOptions().find(move => move.id === movementId)
  if (!move) return null
  return { movementId:move.id, movementName:move.name, equipmentId:'', mode:defaultMode(move.id),
    perSide:!isTimed(move.id) && !isDistance(move.id) && isPerSide(move.id), weight:'', reps:'', note:'' }
}
const text = (value) => typeof value === 'string' ? value.trim() : ''
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const isRecordBuddy = buddy => typeof buddy?.id === 'string' && UUID.test(buddy.id) && buddy.allow === true
const v2Options=()=>trainingMovementOptions([],{document:{profiles:[{id:'portable',gymMode:'generic'}]}})
const resolveDraftMove = draft => (draft.planIntentVersion===1
  ? v2Options().find(move=>move.id===draft.movementId)||((Object.hasOwn(PRESET_BY_ID,draft.movementId)||draft.movementId?.startsWith('equipment:')&&Object.hasOwn(EQUIPMENT_BY_ID,draft.movementId.slice(10)))&&{id:draft.movementId,name:text(draft.movementName)})
  : partnerOptions().find(move => move.id === draft.movementId)) ||
  (typeof draft.movementId === 'string' && draft.movementId.startsWith('custom:') && draft.movementId.length>7 && text(draft.movementName)
    ? {id:draft.movementId,name:text(draft.movementName)} : null)

/** Explicit transport whitelist. Never add local profile/room IDs, athlete history, or credentials. */
export function partnerRecordPayload(draft, today = localDate()) {
  const move = resolveDraftMove(draft)
  if (!move) throw new Error('请先选择动作')
  if (!validCalendarDay(draft.day) || draft.day > today) throw new Error('请选择有效的训练日期')
  if (!MODE_ORDER.includes(draft.mode)) throw new Error('请选择计重方式')
  if (draft.equipmentId && !equipmentSupports(draft.equipmentId, move.id)) throw new Error('请选择支持该动作的器械')
  const weight = isWeightedMode(draft.mode) ? parseEntryNumber(draft.weight) : null
  const reps = parseEntryNumber(draft.reps, true)
  if (Number.isNaN(weight) || (weight !== null && weight < 0)) throw new Error('请输入有效的非负重量')
  if (reps !== null && (!Number.isSafeInteger(reps) || reps < 0)) throw new Error('请输入有效的次数、时长或距离')
  const incomplete = completeMeasurementError({mode:draft.mode, weight, reps})
  if (incomplete) throw new Error(incomplete)
  const note = text(draft.note)
  const base = { day: draft.day, movementId: move.id, movementName: move.name, equipmentId: draft.equipmentId || '',
    mode: draft.mode, weight, reps, perSide: !isTimed(move.id) && !isDistance(move.id) && Boolean(draft.perSide), note }
  return draft.planIntentVersion===1 ? assertBuddyTrainingSet({...base,planIntentVersion:1,planSlotId:draft.planSlotId,
    ...(draft.loadContext?{loadContext:draft.loadContext}:{})}) : assertLitePartnerSet(base)
}

const terminalError = error => {
  const code = String(error?.code || '').toUpperCase(), status = Number(error?.httpStatus || error?.status || error?.statusCode)
  // The authenticated client can detect a lease/account change even when the
  // same UUID is visible again. Do not let a stale form retry against that
  // new session without an explicit reopen; keep the exact pending original.
  return status === 401 || status === 403 || ['SESSION_CHANGED', 'SESSION_REQUIRED', 'ACCOUNT_REQUIRED', 'IDENTITY_MISMATCH',
    'UNAUTHORIZED', 'FORBIDDEN', 'AUTH_REQUIRED', 'REVOKED', 'REQUEST_REVOKED', 'NOT_ACCEPTED', 'PARTNER_NOT_AUTHORIZED', '42501'].includes(code)
    || /撤销|已拒绝|未授权|无权限|没有权限|授权.*失效|未接受|撤回|revoked|not accepted|not authorized|not_authorized|forbidden|permission denied|inactive request/i.test(String(error?.message || ''))
}

const DRAFT_METHODS = ['getDraftScope', 'loadDraft', 'saveDraft', 'clearDraft']
function draftPersistence(client) {
  const methods = DRAFT_METHODS.filter(name => typeof client?.[name] === 'function')
  if (methods.length !== DRAFT_METHODS.length) return { durable: true, scope: '', invalid: true }
  try {
    const scope = client.getDraftScope()
    return { durable: true, scope: text(scope), invalid: typeof scope !== 'string' || !UUID.test(scope) }
  } catch {
    return { durable: true, scope: '', invalid: true }
  }
}
function restoredPending(raw) {
  if (raw === null) return null
  if (!raw || !text(raw.clientId) || !raw.payload || Object.keys(raw).length !== 2) throw new Error('invalid pending draft')
  // Preserve the exact previously-sent native payload, including a future
  // catalogue ID unknown to this build. A retry does not recalculate the draft.
  const payload = hasBuddyTrainingIntent(raw.payload) ? assertBuddyTrainingSet(raw.payload) : assertLitePartnerSet(raw.payload)
  return { clientId: raw.clientId, payload: Object.freeze(payload) }
}

/** Idempotency session. An uncertain ACK pins one exact payload and ID.
 * In the real authenticated client the pending item is saved and read back in
 * a separate helper-only store before network, and only cleared on valid ACK.
 * Formal account scope and durable API are mandatory; no anonymous fallback. */
export function createPartnerRecordSession(client, ownerId, { makeId = newId, cooldownMs = 450, persistence = draftPersistence(client) } = {}) {
  const persistent = persistence.durable
  const scope = persistence.scope
  const scopeMatches = () => {
    if (!persistent || !UUID.test(ownerId) || scope===ownerId) return false
    try { return !persistence.invalid && client.getDraftScope() === scope } catch { return false }
  }
  let state = { busy: false, blocked: false, error: '', pending: null, saved: 0, lastConfirmed: null, lastDuplicate: false, cooldown: false }
  if (persistent) {
    try {
      if (!scopeMatches()) throw new Error('scope not available')
      state.pending = restoredPending(client.loadDraft(ownerId, scope))
    } catch {
      state = { ...state, blocked: true, error: '无法核对本机未确认的搭子记录，请重新登录或检查本机存储，暂不提交。' }
    }
  }
  const listeners = new Set()
  const update = fields => { state = { ...state, ...fields }; listeners.forEach(fn => fn()) }
  return {
    getSnapshot: () => state,
    getTrainingVersion: () => client?.getTrainingVersion?.()===2?2:1,
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
    async save(buddy, draft, eventDetail = 0) {
      if (!isRecordBuddy(buddy) || buddy.id !== ownerId || typeof client?.submit !== 'function' || state.busy || state.blocked || state.cooldown || eventDetail > 1) return false
      if (!scopeMatches()) {
        update({ blocked: true, error: '登录身份已变更，请重新核对训练搭子。暂不提交。' })
        return false
      }
      let pending = state.pending
      if (!pending) {
        try {
          const payload = partnerRecordPayload(draft)
          const clientId = makeId()
          if (!text(clientId)) throw new Error('未能生成记组编号，请重试')
          pending = { clientId, payload: Object.freeze(payload) }
        } catch (error) {
          update({ error: error.message || '请填写完整训练数据' })
          return false
        }
      }
      update({ pending, busy: true, error: '' })
      if (persistent) {
        try {
          if (!scopeMatches() || client.saveDraft(ownerId, pending, scope) !== true) throw new Error('draft not persisted')
        } catch {
          update({ busy: false, error: '未能保存本机待确认草稿，本组尚未发出。请检查存储后重试。' })
          return false
        }
      }
      let acknowledged = false
      try {
        const ack = validateLitePartnerAck(await client.submit(ownerId, pending.clientId, pending.payload, scope), ownerId)
        acknowledged = true
        if (!scopeMatches()) {
          update({ busy: false, blocked: true, error: '登录身份已变更，不能代为确认，请返回重新核对。' })
          return false
        }
        if (persistent && client.clearDraft(ownerId, pending.clientId, scope) !== true) throw new Error('draft confirmation not persisted')
        update({ pending: null, busy: false, saved: state.saved + 1, lastConfirmed: pending.payload, lastDuplicate: ack.duplicate, cooldown: Boolean(cooldownMs) })
        if (cooldownMs) setTimeout(() => update({ cooldown: false }), cooldownMs)
        return true
      } catch (error) {
        // These versioned transactional RPC errors prove this exact request
        // did not create a row (receipt replay is checked first). Retain the
        // user's entered form values, allow correction under a new client ID.
        // Network errors, unknown ACKs, auth loss and failed disk clears must
        // retain the original pending bytes and never generate another ID.
        if(!acknowledged&&pending.payload.planIntentVersion===1&&scopeMatches()&&
          ['STAGE2_PLAN_CHANGED','STAGE2_TODAY_ONLY','INVALID_LITE_LOAD_CONTEXT','INVALID_LITE_EQUIPMENT'].includes(error?.code)){
          try{
            if(client.clearDraft(ownerId,pending.clientId,scope)===true){
              update({pending:null,busy:false,error:error.message==='对方的今日计划已变化，本组尚未保存。'
                ? '对方的今日计划已变化。本组未保存，可返回刷新计划或选择自由加练。' : error.message})
              return false
            }
          }catch{/* keep the durable original on storage failure */}
        }
        const blocked = terminalError(error) || !scopeMatches()
        update({ busy: false, blocked, error: blocked ? '搭子授权或登录身份已失效，请返回核对；不再提交。' : acknowledged
          ? '本组已收到，但本机未能完成确认清理。请重试确认，仍使用原编号。'
          : '暂未确认是否收到。本组原值和编号已保留，请重试，不要另记一组。' })
        return false
      }
    },
  }
}

// Weakly scoped to the authenticated client instance. Reopening the same modal
// can retry the exact unacknowledged submission, without persisting a partner's
// training payload in the normal local profile or leaking it to another client.
const sessionsByClient = new WeakMap()
let nextSessionKey = 0
export function partnerRecordSession(client, ownerId, { explicitOpen = false } = {}) {
  let requests = sessionsByClient.get(client)
  if (!requests) { requests = new Map(); sessionsByClient.set(client, requests) }
  const persistence = draftPersistence(client)
  const cacheKey = JSON.stringify([persistence.scope, ownerId])
  const old = requests.get(cacheKey)
  // A definitive denial stays stopped for ordinary renders. Only a deliberate
  // new form open after the caller checks the current grant may re-read the
  // durable exact pending item. Reopening never sends or clears anything.
  if (!old || (explicitOpen && old.getSnapshot().blocked && !old.getSnapshot().busy)) requests.set(cacheKey, { ...createPartnerRecordSession(client, ownerId, { persistence }), key: ++nextSessionKey })
  return requests.get(cacheKey)
}

const freshDraft = () => ({ day: localDate(), movementId: '', movementName: '', equipmentId: '', mode: 'total', weight: '', reps: '', perSide: false, note: '' })
const fromPending = payload => ({ ...freshDraft(), ...payload, weight: payload.weight ?? '', reps: payload.reps ?? '' })
// Daily shortcut requires a uniquely determined, explicitly allowed partner;
// account identity and transport are still independently checked by the client.
export function singleRecordBuddy(service) {
  if (!service?.enabled || service.blocked || service.bindingRequired || !service.recordClient || !UUID.test(service.account?.userId || '')) return null
  const allowed = (Array.isArray(service.partners) ? service.partners : []).filter(p => isRecordBuddy(p) && (!service.stage2Buddy||p.allowForMe===true&&service.stage2Cap) && p.id !== service.account.userId)
  return allowed.length === 1 ? allowed[0] : null
}
// The target and local return are separate. The helper's fixed station and
// its default counting mode say nothing about a different gym or athlete.
const hintMove = source => resolveDraftMove({ ...source, movementId: equipmentAlias(source?.movementId) || source?.movementId })
export function partnerMovementContext(source, today = localDate()) {
  if (!source || source.day !== today) return null
  const move = hintMove(source)
  if (!move || move.id.startsWith('equipment:')) return null
  return { day: today, movementId: move.id, movementName: move.name, equipmentId: '' }
}
export function partnerAlternationContext(source, today = localDate()) {
  const move = source && hintMove(source)
  if (!move || source.day !== today) return null
  const equipmentId = source.equipmentId || ''
  if (equipmentId && !equipmentSupports(equipmentId, source.movementId)) return null
  const planSlotId = typeof source.planSlotId === 'string' && source.planSlotId.trim() && source.planSlotId.length <= 1024 ? source.planSlotId : ''
  const load = source.loadContext
  const loadContext = load === FREE_WEIGHT_CONTEXT || (typeof load === 'string' && load.startsWith('machine:') && machineContext(load.slice(8)) === load) ? load : ''
  return {
    // An unmapped station-only move requires explicit target action selection.
    target: partnerMovementContext(source, today) || { day: today, movementId: '' },
    own: { day: today, movementId: source.movementId, equipmentId, ...(planSlotId ? { planSlotId } : {}), ...(loadContext ? { loadContext } : {}) },
  }
}
const neutralPartnerDraft = (source, day) => {
  const context = partnerMovementContext({ ...source, day }, day)
  if (!context) return { ...freshDraft(), day }
  return { ...freshDraft(), ...context, mode: defaultMode(context.movementId),
    perSide: !isTimed(context.movementId) && !isDistance(context.movementId) && isPerSide(context.movementId) }
}
export function partnerInitialDraft(state, initialContext, today = localDate(), trainingVersion = 1) {
  if (state.pending) return fromPending(state.pending.payload)
  const context = initialContext ? partnerMovementContext(initialContext, today) : null
  const previous = state.lastConfirmed
  if(trainingVersion===2) {
    const exact=initialContext?.day===today&&initialContext.planIntentVersion===1&&validBuddyPlanSlot(initialContext.planSlotId)
      ? resolveDraftMove(initialContext):null
    const slot=exact?initialContext.planSlotId:null
    const chosen=exact||context&&resolveDraftMove({...context,planIntentVersion:1})
    // The only history automatically reused is this same recipient's just
    // confirmed action and explicit slot. Helper's own context is never copied.
    if(previous?.day===today&&previous.planIntentVersion===1&&previous.planSlotId===slot&&
       chosen?.id===previous.movementId&&!hasUncertainLoadNote(previous)&&!previous.equipmentId&&
       (previous.mode==='body'||previous.loadContext===FREE_WEIGHT_CONTEXT&&standardFreeWeight(chosen.id,previous.mode)&&loadContextOf(previous)===previous.loadContext)&&
       Number.isSafeInteger(previous.reps)&&previous.reps>0&&(!isWeightedMode(previous.mode)||Number.isFinite(previous.weight)))
      return {...fromPending(previous),note:''}
    const mode=chosen?trainingDefaultMode(chosen.id):'total'
    return {...freshDraft(),day:today,...(chosen?{movementId:chosen.id,movementName:chosen.name,mode,perSide:!isTimed(chosen.id)&&!isDistance(chosen.id)&&isPerSide(chosen.id)}:{}),
      planIntentVersion:1,planSlotId:slot,loadContext:standardFreeWeight(chosen?.id,mode)?FREE_WEIGHT_CONTEXT:''}
  }
  const recent = previous?.day === today && resolveDraftMove(previous) ? previous : null
  // Reuse only the exact target's already ACKed generic action. Historical
  // station-bound receipts remain intact but aren't assumptions for a new group.
  if (recent && !recent.equipmentId && !recent.movementId.startsWith('equipment:') &&
      (!initialContext || context?.movementId === recent.movementId)) return { ...fromPending(recent), note: '' }
  if (!initialContext && recent) return neutralPartnerDraft(recent, today)
  return context ? neutralPartnerDraft(context, today) : { ...freshDraft(), day: today }
}
const stepped = (value, delta) => String(Math.max(0, Math.round(((Number(value) || 0) + delta) * 100) / 100))

function Metric({ label, value, unit, decimal, step, onChange, onStep, disabled, controls, inputRef, next }) {
  return (
    <div className="metric-row">
      <span className="metric-label">{label}</span>
      <div className="metric-stepper">
        <button type="button" className="step-btn" disabled={disabled || value === ''} aria-label={`减少${label}`} {...controls(() => onStep(-step))}><Icon name="minus" /></button>
        <label className="metric-value">
          <input className="metric-input" style={{ width: `${Math.max(2, Math.min(7, String(value).length + .3))}ch` }}
            type="number" min="0" inputMode={decimal ? 'decimal' : 'numeric'} step={step} ref={inputRef}
            enterKeyHint={next ? 'next' : 'done'} aria-label={label} value={displayedInput(value)} disabled={disabled}
            onFocus={event => event.target.select()} onInput={event => onChange(inputDraftValue(event.currentTarget))}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
              event.preventDefault()
              if (event.repeat) return
              if (next?.current) next.current.focus()
              else event.currentTarget.blur()
            }} />
          <span className="metric-unit">{unit}</span>
        </label>
        <button type="button" className="step-btn" disabled={disabled} aria-label={`增加${label}`} {...controls(() => onStep(step))}><Icon name="plus" /></button>
      </div>
    </div>
  )
}

/** Same calendar UI as normal recording, but deliberately without private history dots. */
function PartnerDatePicker({ value, onPick, onClose, open }) {
  const today = localDate()
  const [month, setMonth] = useState(() => (value || today).slice(0, 7))
  const [error, setError] = useState('')
  const choose = day => {
    if (day > today) { setError('不能代记未来日期'); return }
    onClose()
    onPick(day)
  }
  return <Sheet open={open} onClose={onClose} label="选择代记日期">
    <header className="sheet-head"><h2 className="t-head">选择代记日期</h2><button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button></header>
    <div className="sheet-body">
      <MonthCalendar month={month} onMonth={value => { setMonth(value); setError('') }} value={value} onPick={choose}
        today={today} maxMonth={today.slice(0, 7)} label="选择代记日期" />
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="btn btn-ghost block" disabled={value === today && month === today.slice(0, 7)} onClick={() => choose(today)}>回到今天</button>
    </div>
  </Sheet>
}

export default function PartnerRecordSheet({ buddy, client, open, onClose, layers, initialContext, onNextOwnSet, todayOnly=false }) {
  if (!isRecordBuddy(buddy) || typeof client?.submit !== 'function') {
    return <Sheet open={open} onClose={onClose} label="训练搭子"><header className="sheet-head"><h2 className="t-head">训练搭子</h2><button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button></header><div className="sheet-body"><p role="alert">只有已明确同意的训练搭子才能代记。</p></div></Sheet>
  }
  const session = partnerRecordSession(client, buddy.id)
  return <PartnerRecordForm key={session.key} buddy={buddy} session={session} open={open} onClose={onClose} layers={layers} initialContext={initialContext} onNextOwnSet={onNextOwnSet} todayOnly={todayOnly} />
}

function PartnerRecordForm({ buddy, session, open, onClose, layers, initialContext, onNextOwnSet, todayOnly=false }) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot)
  const trainingVersion=todayOnly?session.getTrainingVersion():1
  const [draft, setDraft] = useState(() => partnerInitialDraft(state, initialContext,localDate(),trainingVersion))
  const openedSaved = useRef(state.saved)
  const savedInThisForm = state.saved > openedSaved.current
  const [picker, setPicker] = useState(null)
  const [pickerVisible, setPickerVisible] = useState(false)
  const [message, setMessage] = useState('')
  const repsField = useRef(null)
  const latest = useRef({ buddy, open })
  latest.current = { buddy, open }
  const locked = Boolean(state.pending || state.busy || state.blocked)
  const controls = useStepHold(open !== false && !locked, buddy.id)
  const weighted = isWeightedMode(draft.mode)
  const distance = isDistance(draft.movementId), timed = isTimed(draft.movementId)
  const move = resolveDraftMove(draft) || (state.pending ? {id:draft.movementId,name:draft.movementName || '原动作'} : null)
  const equipment = EQUIPMENT.find(item => item.id === draft.equipmentId)
  const name = text(buddy.displayName) || text(buddy.name) || '已授权的搭子'
  const canDismiss = () => {
    if (session.getSnapshot().busy) { setMessage('正在提交，请等待确认。'); return false }
    return true
  }
  useEffect(() => layers?.registerBackGuard?.(RECORD_LAYER, canDismiss), [session, layers?.registerBackGuard])
  useEffect(() => { if (open === false) { setPickerVisible(false); setPicker(null) } }, [open])

  const close = () => { if (canDismiss()) onClose?.() }
  const closePicker = () => {
    if (layers?.close) layers.close(PICKER_LAYER)
    setPickerVisible(false)
  }
  const showPicker = config => {
    if (locked) return
    setPicker(config)
    setPickerVisible(true)
    layers?.open?.(PICKER_LAYER)
  }
  const patch = fields => {
    if (session.getSnapshot().pending || session.getSnapshot().blocked) return
    setMessage('')
    setDraft(current => ({ ...current, ...fields }))
  }
  const stepField = (field, delta) => {
    if (session.getSnapshot().pending || session.getSnapshot().blocked) return
    setMessage('')
    setDraft(current => ({ ...current, [field]: stepped(current[field], delta) }))
  }
  const chooseMove = () => {
    const catalogue = movementPickerOptions(trainingVersion===2?v2Options():standaloneOptions(), {gymMode:'generic'})
    return showPicker({
    title: '选择动作', value: draft.movementId, options: todayOnly&&trainingVersion!==2 ? catalogue.items.filter(item=>String(item.value??item.id).startsWith('preset:')) : catalogue.items, filters: catalogue.filters,
    movementList: true, searchPlaceholder: '搜索动作',
    onCreate: todayOnly ? undefined : name => {
      if ([...text(name)].length > 100) { setMessage('动作名称最多100字'); return }
      patch({ movementId: 'custom:'+newId(), movementName: text(name), equipmentId:'', mode:'total', perSide:false, weight:'',reps:'',note:'' })
    },
    onPick: movementId => {
      if (movementId === draft.movementId) return
      if(trainingVersion===2){
        const selected=v2Options().find(move=>move.id===movementId)
        if(!selected)return
        const mode=trainingDefaultMode(movementId)
        patch({...freshDraft(),day:draft.day,movementId,movementName:selected.name,mode,perSide:!isTimed(movementId)&&!isDistance(movementId)&&isPerSide(movementId),
          planIntentVersion:1,planSlotId:null,loadContext:standardFreeWeight(movementId,mode)?FREE_WEIGHT_CONTEXT:''})
      }else{
        const selected = standalonePartnerMovement(movementId)
        if(selected)patch(selected)
      }
    },
  })
  }
  // Only an exact pending historical receipt may still show a mapped station.
  // Once its retry is confirmed, a new group must start with neutral target data.
  useEffect(() => {
    if (!savedInThisForm || state.pending) return
    if(trainingVersion===2){
      // Repeat in the still-open form is a deliberate same station/action
      // operation. Uncertain or incomplete values never become defaults.
      const confirmed=state.lastConfirmed
      if(!confirmed)return
      const trusted=!hasUncertainLoadNote(confirmed)&&Number.isSafeInteger(confirmed.reps)&&confirmed.reps>0&&
        (!isWeightedMode(confirmed.mode)||Number.isFinite(confirmed.weight)&&Boolean(confirmed.equipmentId||loadContextOf(confirmed)))
      setDraft(current=>({...current,note:'',...(!trusted?{weight:'',reps:''}:{})}))
    }else setDraft(current => current.equipmentId || current.movementId.startsWith('equipment:')
      ? neutralPartnerDraft(current, current.day) : current)
  }, [state.saved, state.pending, savedInThisForm])
  const clearEquipment = () => patch({...neutralPartnerDraft(draft, draft.day),...(trainingVersion===2?{loadContext:'',planSlotId:draft.planSlotId}:{})})
  const chooseDate = () => showPicker({ kind: 'date', value: draft.day, onPick: day => patch({ day }) })
  const chooseMode = () => showPicker({ title: '计重方式', value: draft.mode, options: MODE_ORDER.map(mode => ({ value: mode, label: modeLabel(mode) })),
    onPick: mode => { if (mode !== draft.mode) patch({ mode, weight: '', ...(trainingVersion===2?{loadContext:standardFreeWeight(draft.movementId,mode)?FREE_WEIGHT_CONTEXT:''}:{}) }) },
  })
  const save = event => {
    if (latest.current.open === false) return
    setMessage('')
    void session.save(latest.current.buddy, draft, event.detail)
  }
  const incomplete = completeMeasurementError({mode:draft.mode,weight:weighted ? parseEntryNumber(draft.weight) : null,reps:parseEntryNumber(draft.reps,true)})
  const repLabel = distance ? '距离' : timed ? '时长' : draft.perSide ? '每侧次数' : '次数'
  const repUnit = distance ? '米' : timed ? '秒' : draft.perSide ? '次/侧' : '次'
  const kg = todayOnly && draft.mode !== 'assisted' ? weightModeUnit(draft.mode) : draft.mode === 'plates' ? 'kg/侧' : draft.mode === 'dumbbell' ? 'kg/只' : 'kg'
  const pickerOpen = Boolean(picker && (layers?.isOpen ? layers.isOpen(PICKER_LAYER) : pickerVisible))
  return <>
    <Sheet open={open} onClose={onClose} beforeDismiss={canDismiss} label="训练搭子代记" className="record-set-sheet partner-set-sheet">
      <header className="sheet-head set-sheet-head">
        <div className="set-title"><h2 className="set-title-main">帮 {name} 记一组</h2></div>
        <button type="button" className="icon-btn" disabled={state.busy} onClick={close} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      <div className="sheet-body set-body" onFocusCapture={event => { if (event.target.matches?.('input')) event.target.scrollIntoView?.({ block: 'center' }) }}>
        <button type="button" className="picker-btn block" disabled={locked} aria-label="选择动作" onClick={chooseMove}><span className="picker-label">{move?.name || '选择动作'}</span><Icon name="chevronDown" size={16} /></button>
        {move && <>
          {weighted && <Metric label={todayOnly && draft.mode !== 'assisted' ? '重量' : weightFieldLabel(draft.mode).replace(/（[^）]*）/g, '')} unit={kg} decimal value={draft.weight}
            step={weightIncrement(draft.mode)} disabled={locked} controls={controls} next={repsField} onChange={weight => patch({ weight })} onStep={delta => stepField('weight', delta)} />}
          <Metric label={repLabel} unit={repUnit} value={draft.reps} step={1} disabled={locked} controls={controls} inputRef={repsField} onChange={reps => patch({ reps })} onStep={delta => stepField('reps', delta)} />
          {draft.equipmentId && <div className="set-equipment-row"><div className="set-equipment-info"><span className="set-equipment-name">{equipment ? equipmentLabel(equipment) : '原器械'}</span></div>
            <button type="button" className="text-btn set-equipment-change" disabled={locked} onClick={clearEquipment}>取消器械</button></div>}
          {trainingVersion===2&&draft.planSlotId&&<button type="button" className="text-btn" disabled={locked} onClick={()=>patch({planSlotId:null})}>作为自由加练记录</button>}
          <details className="more more-options"><summary><span>更多选项</span><Icon name="chevronDown" size={16} /></summary>
            <div className="field"><span>日期</span><button type="button" className="picker-btn" aria-label="日期" disabled={locked||todayOnly} onClick={chooseDate}><span className="picker-label"><Icon name="calendar" size={16} /> {listDate(draft.day)}</span><Icon name="chevronDown" size={16} /></button></div>
            <div className="field"><span>计重方式</span><button type="button" className="picker-btn" aria-label="计重方式" disabled={locked} onClick={chooseMode}><span className="picker-label">{modeLabel(draft.mode)}</span><Icon name="chevronDown" size={16} /></button></div>
            {trainingVersion===2&&draft.mode!=='body'&&!draft.equipmentId&&
              (standardFreeWeight(draft.movementId,draft.mode)
                ? <label className="check"><input type="checkbox" checked={draft.loadContext===FREE_WEIGHT_CONTEXT} disabled={locked} onChange={event=>patch({loadContext:event.target.checked?FREE_WEIGHT_CONTEXT:'',weight:''})}/>自由重量</label>
                : <label className="field"><span>器械名称（可不填）</span><input className="input" maxLength={40} disabled={locked}
                   value={typeof draft.loadContext==='string'&&draft.loadContext.startsWith('machine:')?draft.loadContext.slice(8):''}
                   placeholder="例如 A 区推肩机" onChange={event=>patch({loadContext:machineContext(event.target.value),weight:''})}/></label>)}
            {!timed && !distance && <label className="check"><input type="checkbox" checked={draft.perSide} disabled={locked} onChange={event => { if (event.target.checked !== draft.perSide) patch({ perSide: event.target.checked, reps: '' }) }} />每侧分别计数</label>}
            <label className="field"><span>备注</span><input className="input" placeholder="可不填" disabled={locked} maxLength={1000} value={draft.note} onChange={event => patch({ note: event.target.value })} /></label>
          </details>
        </>}
        {savedInThisForm && !state.pending && <p role="status" className="t-sub">{state.lastDuplicate ? '原记录已确认，未重复提交。' : '本组已提交。'}</p>}
        {state.pending && !state.busy && !state.blocked && <p className="t-sub">待确认的同一组不可修改；重试会沿用原编号。</p>}
      </div>
      {(message || state.error) && <p role="alert" className="error sheet-inline-error">{message || state.error}</p>}
      <footer className={'sheet-foot set-foot' + (onNextOwnSet && savedInThisForm && !state.pending && !state.blocked ? ' buddy-quick-foot' : '')}>
        <button type="button" className="btn btn-lg btn-primary set-save" disabled={state.busy || state.blocked || state.cooldown || !move || (!state.pending && Boolean(incomplete)) || open === false} onClick={save}>
          {state.busy ? '正在提交…' : state.blocked ? '授权已失效' : state.pending ? '重试确认本组' : savedInThisForm ? '再记一组' : '提交一组'}
        </button>
        {onNextOwnSet && savedInThisForm && !state.pending && !state.blocked && <button type="button" className="btn btn-ghost" disabled={state.busy || open === false} onClick={onNextOwnSet}>记我的下一组</button>}
      </footer>
    </Sheet>
    {pickerOpen && (picker.kind === 'date' ? <PartnerDatePicker {...picker} open={pickerOpen} onClose={closePicker} /> : <PickerSheet {...picker} open={pickerOpen} onClose={closePicker} />)}
  </>
}
