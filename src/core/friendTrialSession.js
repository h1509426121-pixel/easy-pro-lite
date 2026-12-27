import { sameEntry } from './entryDraft.js'
import { withoutRecord, validCalendarDay } from './schema.js'

// Optional recording conveniences use the same local profile rules for all
// people. A selected remote buddy has its own permission-checked workflow.
export function commonTrainingSessionEnabled(feature, profile, peerMode) {
  return Boolean(feature && !peerMode && typeof profile?.id === 'string' && profile.id.trim())
}

// Do not infer an intent for historical edits, an explicitly free action,
// or an ambiguous match. Both map and action entry pass through this gate.
export function uniqueOpenedPlanSlot(ctx, today, slots) {
  if (ctx.editId || ctx.day !== today || Object.hasOwn(ctx, 'planSlotId') || slots.length !== 1) return {}
  return typeof slots[0]?.slotId === 'string' && slots[0].slotId ? {planSlotId:slots[0].slotId} : {}
}

// Local trial UI metadata only; not a training record or an account grant.
export function trialSessionFor(device, profileId) {
  const raw = device?.friendTrialSessions?.[profileId]
  const active = raw?.active
  return {
    offered: raw?.offered === true,
    review: Array.isArray(raw?.review) ? raw.review : [],
    active: typeof active?.day === 'string' && Array.isArray(active.ids) && active.ids.length ? active : null,
  }
}
const patch = (device, profileId, value) => ({
  friendTrialSessions: { ...device?.friendTrialSessions, [profileId]: value },
})
const TRIAL_REMINDER_DELAY = 4 * 60 * 60 * 1000
const validTimestamp = value => Number.isSafeInteger(value) && value > 0

// Only trust the stored last activity (or a genuine start when no activity
// exists). A legacy/malformed marker is not proof of four hours' inactivity.
export function trialReminderDue(device, profileId, now = Date.now()) {
  const active = trialSessionFor(device, profileId).active
  if (!active || !validCalendarDay(active.day)) return false
  const last = Object.hasOwn(active, 'lastActivityAt') ? active.lastActivityAt : active.startedAt
  return validTimestamp(last) && validTimestamp(now) &&
    (!Object.hasOwn(active, 'startedAt') || (validTimestamp(active.startedAt) && active.startedAt <= last)) &&
    now - last > TRIAL_REMINDER_DELAY
}
export function touchTrialSession(device, profileId, now = Date.now()) {
  const state = trialSessionFor(device, profileId)
  if (!state.active || !validTimestamp(now)) return null
  return patch(device, profileId, { ...state, active: {
    ...state.active,
    startedAt: validTimestamp(state.active.startedAt) && state.active.startedAt <= now ? state.active.startedAt : now,
    lastActivityAt: now,
  } })
}
export function markTrialSaved(device, profileId, event, today, slots = []) {
  if (!event?.setId || event.profileId !== profileId || event.day !== today) return null
  const state = trialSessionFor(device, profileId)
  const ids = state.active?.day === today ? state.active.ids : []
  if (ids.includes(event.setId)) return null
  const review = slots.length > 1 ? [...state.review, {id:event.setId,day:today,slots}] : state.review
  const now = Date.now()
  const startedAt = state.active?.day === today && validTimestamp(state.active.startedAt) && state.active.startedAt <= now ? state.active.startedAt : now
  return patch(device, profileId, { ...state, review, active: { day: today, ids: [...ids, event.setId], startedAt, lastActivityAt: now } })
}
export function finishTrialSession(device, profileId, guest) {
  const state = trialSessionFor(device, profileId)
  if (!state.active) return null
  const offer = guest === true && !state.offered
  return { offer, patch: patch(device, profileId, { ...state, active: null, offered: state.offered || offer }) }
}
export function undoTrialSaved(device, profileId, id) {
  const state = trialSessionFor(device, profileId)
  if (!state.active?.ids.includes(id)) return null
  const ids = state.active.ids.filter(item => item !== id)
  return patch(device, profileId, { ...state, review: state.review.filter(item=>item.id!==id), active: ids.length ? {...state.active,ids,lastActivityAt:Date.now()} : null })
}
export function trialStartItems(items) {
  const defaults = ['preset:bench-press', 'preset:lat-pulldown', 'preset:goblet-squat', 'preset:seated-cable-row']
  const eligible = items.filter(item => !item.disabled)
  const candidates = [...eligible.filter(item => item.badge === '近期使用'), ...defaults.map(id => eligible.find(item => item.value === id)).filter(Boolean)]
  return [...new Map(candidates.map(item => [item.value, item])).values()].slice(0,4)
}
export function trialPlanSlot(planned,movementId,canonical) {
  const matches=planned.filter(entry=>canonical(entry.actualId)===canonical(movementId))
  return matches.length===1?matches[0].slotId:null
}
export function dismissTrialReview(device,profileId,id) {
  const state=trialSessionFor(device,profileId)
  if(!state.review.some(item=>item.id===id))return null
  return patch(device,profileId,{...state,review:state.review.filter(item=>item.id!==id)})
}
// The durable row can be stamped a newer updatedAt by commit.
export function committedTrialUndo(draft,{getCurrentDocument,currentOwner,commit}) {
  const record=getCurrentDocument().sets.find(row=>row.id===draft.id&&row.profileId===draft.profileId)
  if(!record)return null
  return {record,undo:()=>{
    const latest=getCurrentDocument()
    if(record.profileId!==currentOwner()||!sameEntry(latest.sets.find(row=>row.id===record.id&&row.profileId===record.profileId),record))return false
    return commit(withoutRecord(latest,'set',record.id),{expectedDocument:latest})
  }}
}
