// A generic profile's *current day* decisions are business data, not map/UI
// settings. Put them inside the existing profile row so schema-1 file/remote
// snapshots and older readers preserve the fields without a new format/table.
// Only an explicit edit writes this optional field; never bulk-migrate old
// shared/mapped profiles or reassign any historical set.
import { dayPlan, dayOfWeek, planSlotId, dayAlternative, uniqueDayMoves } from './plans.js'
import { validCalendarDay } from './schema.js'
import { canonicalMovementId } from './movements.js'

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const weekday = value => Number.isInteger(value) && value >= 1 && value <= 7
const text = value => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 250 && !/[\u0000-\u001f\u007f]/.test(value) && !['__proto__','constructor','prototype'].includes(value)
const slotBelongs = (slot, schemeId) => {
  if (typeof slot !== 'string' || slot.length > 1024) return false
  let tuple
  try { tuple=JSON.parse(slot) } catch {return false}
  return Array.isArray(tuple) && tuple.length === 3 && tuple[0] === schemeId && weekday(tuple[1]) && text(tuple[2]) && JSON.stringify(tuple)===slot
}

const shapeKeys=(value,keys)=>object(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key))
export function isDayPlanState(value) {
  if (!shapeKeys(value,['day','choices']) || !validCalendarDay(value.day) || !Array.isArray(value.choices)) return false
  const ids = new Set()
  for (const choice of value.choices) {
    if (!shapeKeys(choice,['schemeId','overrideWeekday','slots']) || !text(choice.schemeId) || ids.has(choice.schemeId) ||
      !(choice.overrideWeekday===null||weekday(choice.overrideWeekday)) || !Array.isArray(choice.slots)) return false
    ids.add(choice.schemeId)
    const used=new Set()
    for (const row of choice.slots) {
      if (!shapeKeys(row,['planSlotId','skipped','alternativeId']) || !slotBelongs(row.planSlotId,choice.schemeId) ||
        used.has(row.planSlotId) || typeof row.skipped !== 'boolean' || !(row.alternativeId===''||text(row.alternativeId))) return false
      used.add(row.planSlotId)
    }
  }
  return true
}

export const usesDurableDayDecisions = profile => profile?.gymMode==='generic'
const ownerOf=(document,id)=>document.profiles.find(p=>p.id===id)
const baseChoice=schemeId=>({schemeId,overrideWeekday:null,slots:[]})
const slotValue=(choice,slot)=>choice.slots.find(entry=>entry.planSlotId===slot)
const legacyOverride=(device,id,day)=>device?.dayOverrides?.[id]?.[day]
const legacySkipped=(device,id,day)=>device?.skipped?.[id]?.[day]||{}

function legacyChoice(device, profileId, day, plan) {
  const scheme=plan.scheme
  const choice=baseChoice(scheme.id)
  const override=legacyOverride(device,profileId,day)
  if(weekday(override))choice.overrideWeekday=override
  if(!Object.keys(legacySkipped(device,profileId,day)).length&&!Object.keys(device?.planAlternatives?.[profileId]?.[day]||{}).length)return choice
  for(let w=1;w<=7;w++) for(const move of uniqueDayMoves(dayOfWeek(scheme,w).moves)) {
    const slot=planSlotId(scheme,w,move)
    const skipped=w===plan.weekday&&legacySkipped(device,profileId,day)[move.id]===true
    const raw=dayAlternative(device||{},profileId,day,slot)
    const alternativeId=text(raw)?raw:''
    if(skipped||alternativeId)choice.slots.push({planSlotId:slot,skipped,alternativeId})
  }
  return choice
}

/** One projection used by today's page, progress feedback and other plan
 * consumers. Legacy device-only choices are honored until first genuine edit.
 * Once authoritative metadata exists, stale device maps cannot restore a
 * cleared choice or carry it across scheme/day. */
export function dayDecisionProjection(document, device, profileId, day) {
  const owner=ownerOf(document,profileId)
  if(!usesDurableDayDecisions(owner)) {
    const overrideWeekday=legacyOverride(device,profileId,day)
    return {plan:dayPlan(document,profileId,day,overrideWeekday),overrideWeekday,
      skippedForDay:legacySkipped(device,profileId,day),alternativeFor:id=>dayAlternative(device||{},profileId,day,id)}
  }
  const natural=dayPlan(document,profileId,day)
  const state=owner.dayPlanState
  // Unknown/malformed versions do not get interpreted or silently overwritten.
  const hadState=Object.hasOwn(owner,'dayPlanState')
  const valid=isDayPlanState(state)
  const schemeId=natural.scheme?.id
  let choice=valid&&state.day===day?state.choices.find(c=>c.schemeId===schemeId):undefined
  let plan=natural
  if(!hadState&&schemeId) {
    const legacy=legacyOverride(device,profileId,day)
    if(weekday(legacy)&&legacy!==natural.weekday)plan=dayPlan(document,profileId,day,legacy)
    choice=legacyChoice(device,profileId,day,plan)
  }
  choice ||= baseChoice(schemeId)
  const overrideWeekday=choice.overrideWeekday??undefined
  if(overrideWeekday&&overrideWeekday!==plan.weekday)plan=dayPlan(document,profileId,day,overrideWeekday)
  const visibleSlots=new Set(plan.moves.map(({move})=>planSlotId(plan.scheme,plan.weekday,move)))
  const skippedForDay=Object.fromEntries(plan.moves.filter(({move})=>slotValue(choice,planSlotId(plan.scheme,plan.weekday,move))?.skipped===true).map(({move})=>[move.id,true]))
  return {plan,overrideWeekday,skippedForDay,choice,alternativeFor:id=>visibleSlots.has(id)?slotValue(choice,id)?.alternativeId||'':''}
}

/** Apply one explicit user choice to exactly the currently selected plan slot.
 * Only current-date state is retained, including explicitly empty choices
 * (otherwise pre-upgrade device settings could resurface after reset). */
export function updateGenericDayDecision(document,device,profileId,day,command) {
  const profile=ownerOf(document,profileId)
  if (!usesDurableDayDecisions(profile)||!validCalendarDay(day)||!object(command)||
      (Object.hasOwn(profile,'dayPlanState')&&!isDayPlanState(profile.dayPlanState))) return null
  const {plan,choice}=dayDecisionProjection(document,device,profileId,day)
  if(!plan.scheme||!text(plan.scheme.id)||plan.scheme.profileId!==profileId) return null
  let next
  if(command.type==='override'&&(command.value===null||weekday(command.value))) {
    next={...choice,overrideWeekday:command.value}
  } else if(command.type==='skip'||command.type==='alternative') {
    const move=plan.moves.find(entry=>entry.move.id===command.moveId)?.move
    if(!move||(command.type==='skip'?typeof command.value!=='boolean':!(command.value===''||text(command.value))))return null
    const slot=planSlotId(plan.scheme,plan.weekday,move)
    if(!slotBelongs(slot,plan.scheme.id))return null
    const previous=slotValue(choice,slot)||{planSlotId:slot,skipped:false,alternativeId:''}
    const updated={...previous,...(command.type==='skip'?{skipped:command.value}:{alternativeId:command.value})}
    next={...choice,slots:[...choice.slots.filter(entry=>entry.planSlotId!==slot),...(updated.skipped||updated.alternativeId?[updated]:[])]}
  } else return null
  const choices=profile.dayPlanState?.day===day?profile.dayPlanState.choices:[]
  const state={day,choices:[...choices.filter(c=>c.schemeId!==next.schemeId),next]}
  if(!isDayPlanState(state))return null
  // No plan template or actual group is modified.
  return {...document,profiles:document.profiles.map(p=>p.id===profileId?{...p,dayPlanState:state}:p)}
}

/** Map focus is not plan authority unless it still names a real task on the
 * current generic profile's effective day. Legacy mapped UX remains unchanged. */
export function mapPlanReplacementAllowed(document, device, profile, focus, day) {
  // Only an older focus with no captured intent retains mapped legacy
  // behavior. Explicit free cannot update a planned station; both profiles
  // must still validate a captured task/date before applying replacement.
  if (!usesDurableDayDecisions(profile) && !Object.hasOwn(focus || {}, 'planSlotId')) return true
  if (focus?.profileId !== profile.id || focus.day !== day || typeof focus.planSlotId !== 'string' || !focus.planSlotId) return false
  const {plan} = dayDecisionProjection(document, device, profile.id, day)
  return plan.moves.some(({move}) => planSlotId(plan.scheme, plan.weekday, move) === focus.planSlotId
    && canonicalMovementId(move.id) === canonicalMovementId(focus.moveId))
}
