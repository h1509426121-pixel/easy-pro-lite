import { describe, expect, it, vi } from 'vitest'
import { setReference, readOnlyLoadReference, activeTrialRepeatDraft } from '../src/core/setReference.js'
import { comparableLoad, FREE_WEIGHT_CONTEXT, loadContextOf, standardFreeWeight } from '../src/core/loadContext.js'
import { prefillFor, shortSet } from '../src/components/SetSheet.jsx'
import { growthDelta } from '../src/core/growth.js'
import { markTrialSaved, touchTrialSession, trialSessionFor } from '../src/core/friendTrialSession.js'

const base = { profileId: 'p', movementId: 'preset:machine-chest-press', equipmentId: '', mode: 'total', perSide: false, day: '2026-12-27', generic: true }
const row = (id, extra = {}) => ({ ...base, id, day: '2026-12-26', weight: 30, reps: 8, ...extra })
const rows = [row('unknown'), row('other-owner',{profileId:'other',day:'2026-12-27',weight:90}), row('other-mode',{mode:'plates',weight:80}), row('other-side',{perSide:true,weight:70}), row('future',{day:'2026-12-28',weight:60})]

describe('no-map history is useful without assuming the resistance scale', () => {
  it('keeps unlabelled history read-only, never supplying an automatic draft or gain', () => {
    expect(readOnlyLoadReference(rows,base)?.id).toBe('unknown')
    expect(readOnlyLoadReference([row('current',{day:base.day}),...rows],{...base,activeIds:['current']})?.id).toBe('unknown')
    const ref = setReference(rows,base)
    expect(ref.aligned).toBeNull()
    expect(prefillFor(ref,false)).toEqual({weight:'',reps:'12'})
    expect(growthDelta(row('new',{day:base.day,weight:40}),rows)).toBeNull()
  })
  it('returns latest same-unit record from another explicitly named station, without claiming comparability', () => {
    const ctx = {...base, loadContext:'machine:红色推胸'}
    const history=[...rows,row('old-same-station',{loadContext:'machine:红色推胸',day:'2026-12-25'}),row('new-different-station',{loadContext:'machine:蓝色推胸',weight:40})]
    expect(readOnlyLoadReference(history,ctx)?.id).toBe('new-different-station')
    expect(setReference(history,ctx).aligned?.id).toBe('old-same-station')
    expect(readOnlyLoadReference([row('same',{loadContext:'machine:红色推胸'})],ctx)).toBeNull()
  })
  it('excludes own edited record and does not invent reference for another activity',()=>{
    expect(readOnlyLoadReference([row('edit')],{...base,excludeId:'edit'})).toBeNull()
    expect(readOnlyLoadReference([row('other',{movementId:'preset:leg-press'})],base)).toBeNull()
  })
})

describe('continuation remains scoped to an explicitly active workout',()=>{
  it('starts a separate session on the next ordinary save after a stale marker unless Continue was tapped',()=>{
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-27T09:00:00Z'))
      const a=row('a',{day:base.day})
      const b=row('b',{day:base.day,weight:55,movementId:'preset:leg-press'})
      const event=(set)=>({setId:set.id,profileId:'p',day:base.day})
      const first=markTrialSaved({},'p',event(a),base.day)
      const doc={profiles:[{id:'p'}],sets:[a,b]}
      vi.advanceTimersByTime(4*3600_000)
      expect(activeTrialRepeatDraft(doc,base,trialSessionFor(first,'p').active)).toMatchObject({weight:30})
      vi.advanceTimersByTime(1)
      expect(activeTrialRepeatDraft(doc,base,trialSessionFor(first,'p').active)).toBeNull()
      const second=markTrialSaved(first,'p',event(b),base.day)
      expect(trialSessionFor(second,'p').active.ids).toEqual(['b'])
      expect(activeTrialRepeatDraft(doc,base,trialSessionFor(second,'p').active)).toBeNull()
      const continued=touchTrialSession(first,'p')
      expect(activeTrialRepeatDraft(doc,base,trialSessionFor(continued,'p').active)).toMatchObject({weight:30})
      expect(trialSessionFor(markTrialSaved(continued,'p',event(b),base.day),'p').active.ids).toEqual(['a','b'])
    } finally {vi.useRealTimers()}
  })

  it('does not transfer when explicit physical or load context changes',()=>{
    const a=row('a',{day:base.day,loadContext:'machine:A'})
    const doc={profiles:[{id:'p'}],sets:[a]}
    expect(activeTrialRepeatDraft(doc,{...base,loadContext:'machine:B'},{day:base.day,ids:[a.id],startedAt:Date.now()})).toBeNull()
    expect(activeTrialRepeatDraft(doc,{...base,loadContext:'machine:A'},{day:base.day,ids:[a.id],startedAt:Date.now()})).toMatchObject({weight:30,reps:8})
  })
})

it('new ordinary free weights are comparable only with correct modes and explicit marker',()=>{
  for(const slug of ['barbell-decline-press','barbell-close-grip-press','barbell-skull-crusher','sumo-deadlift']) {
    expect(standardFreeWeight('preset:'+slug,'total')).toBe(true)
    expect(standardFreeWeight('preset:'+slug,'plates')).toBe(true)
    expect(standardFreeWeight('preset:'+slug,'assisted')).toBe(false)
  }
  for(const slug of ['dumbbell-front-raise','dumbbell-squat']) {
    const movementId='preset:'+slug
    expect(standardFreeWeight(movementId,'dumbbell')).toBe(true)
    expect(standardFreeWeight(movementId,'total')).toBe(false)
    expect(loadContextOf({movementId,mode:'dumbbell',loadContext:FREE_WEIGHT_CONTEXT})).toBe(FREE_WEIGHT_CONTEXT)
    expect(comparableLoad({movementId,mode:'dumbbell'})).toBe(false)
  }
  for(const slug of ['smith-hip-thrust','seated-calf-raise'])expect(standardFreeWeight('preset:'+slug,'total')).toBe(false)
})

it('time and distance are explicitly labelled in the compact previous-session summary',()=>{
 expect(shortSet({movementId:'preset:plank',mode:'body',reps:45})).toBe('自重×45秒')
 expect(shortSet({movementId:'preset:farmers-walk',mode:'dumbbell',weight:15,reps:30})).toBe('15×30米')
})

it('does not carry anonymous loads across an unprovable session timestamp or a clock rollback',()=>{
 const a=row('a',{day:base.day}),b=row('b',{day:base.day})
 const doc={profiles:[{id:'p'}],sets:[a,b]}
 const now=Date.now()
 for(const active of [{day:base.day,ids:['a']},{day:base.day,ids:['a'],startedAt:now+60_000,lastActivityAt:now+60_000}]){
  expect(activeTrialRepeatDraft(doc,base,active)).toBeNull()
  const old={friendTrialSessions:{p:{active}}}
  const saved=markTrialSaved(old,'p',{setId:b.id,profileId:'p',day:base.day},base.day)
  expect(trialSessionFor(saved,'p').active.ids).toEqual(['b'])
 }
})
