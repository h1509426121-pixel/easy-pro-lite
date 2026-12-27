import { describe,it,expect,vi,afterEach } from 'vitest'
import { trialSessionFor,markTrialSaved,finishTrialSession,undoTrialSaved,trialStartItems,trialPlanSlot,dismissTrialReview,committedTrialUndo, trialReminderDue, touchTrialSession } from '../src/core/friendTrialSession.js'
describe('friend trial local session lifecycle',()=>{
  afterEach(()=>vi.useRealTimers())
  const event={profileId:'owner',day:'2026-12-27',setId:'one'}
  it('starts only on new owner records saved today',()=>{
    expect(markTrialSaved({},'other',event,event.day)).toBeNull()
    expect(markTrialSaved({},'owner',event,'2026-12-28')).toBeNull()
    const state=markTrialSaved({},'owner',event,event.day)
    expect(trialSessionFor(state,'owner').active.ids).toEqual(['one'])
    expect(markTrialSaved(state,'owner',event,event.day)).toBeNull()
    expect(trialSessionFor(state,'other').active).toBeNull()
  })
  it('only reminds strictly more than four hours after the latest activity',()=>{
    vi.useFakeTimers()
    const started=new Date('2026-12-27T10:00:00Z')
    vi.setSystemTime(started)
    const state=markTrialSaved({},'owner',event,event.day)
    expect(trialReminderDue(state,'owner')).toBe(false)
    vi.setSystemTime(started.getTime()+4*3600_000)
    expect(trialReminderDue(state,'owner')).toBe(false)
    vi.setSystemTime(started.getTime()+4*3600_000+1)
    expect(trialReminderDue(state,'owner')).toBe(true)
    expect(trialReminderDue(state,'other')).toBe(false)
    const continued=touchTrialSession(state,'owner')
    expect(trialReminderDue(continued,'owner')).toBe(false)
    vi.setSystemTime(started.getTime()+8*3600_000+1)
    expect(trialReminderDue(continued,'owner')).toBe(false)
    vi.setSystemTime(started.getTime()+8*3600_000+2)
    expect(trialReminderDue(continued,'owner')).toBe(true)
  })
  it('new records and an undo postpone reminders, including across midnight',()=>{
    vi.useFakeTimers()
    const now=new Date('2026-12-27T23:50:00+08:00').getTime()
    vi.setSystemTime(now)
    let state=markTrialSaved({},'owner',event,event.day)
    vi.setSystemTime(now+15*60_000)
    expect(trialReminderDue(state,'owner')).toBe(false)
    state=markTrialSaved(state,'owner',{...event,day:'2026-12-28',setId:'two'},'2026-12-28')
    vi.setSystemTime(now+30*60_000)
    state=markTrialSaved(state,'owner',{...event,day:'2026-12-28',setId:'three'},'2026-12-28')
    vi.setSystemTime(now+45*60_000)
    state=undoTrialSaved(state,'owner','three')
    vi.setSystemTime(now+4*3600_000+31*60_000)
    expect(trialReminderDue(state,'owner')).toBe(false)
    vi.setSystemTime(now+4*3600_000+46*60_000)
    expect(trialReminderDue(state,'owner')).toBe(true)
  })
  it('missing, malformed, or future timestamps never trigger a fabricated old reminder',()=>{
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-28T09:00:00Z'))
    const marker={day:event.day,ids:['one']}
    for(const active of [marker,{...marker,lastActivityAt:'not-a-date'},{...marker,lastActivityAt:Date.now()+100},{...marker,lastActivityAt:-1},{...marker,lastActivityAt:Date.now()-5*3600_000,startedAt:Date.now()},{...marker,day:'invalid',lastActivityAt:Date.now()-5*3600_000}]) {
      expect(trialReminderDue({friendTrialSessions:{owner:{active}}},'owner')).toBe(false)
    }
    const valid={friendTrialSessions:{owner:{active:{...marker,startedAt:Date.now()-5*3600_000}}}}
    expect(trialReminderDue(valid,'owner')).toBe(true)
    expect(trialReminderDue(finishTrialSession(valid,'owner',true).patch,'owner')).toBe(false)
  })
  it('finishes once and persists registration offer',()=>{
    let state=markTrialSaved({},'owner',event,event.day)
    const ended=finishTrialSession(state,'owner',true)
    expect(ended.offer).toBe(true)
    expect(trialSessionFor(ended.patch,'owner').active).toBeNull()
    state=markTrialSaved(ended.patch,'owner',{...event,setId:'two'},event.day)
    expect(finishTrialSession(state,'owner',true).offer).toBe(false)
    expect(finishTrialSession(ended.patch,'owner',true)).toBeNull()
  })
  it('undo disarms only the exact new group',()=>{
    let state=markTrialSaved({},'owner',event,event.day)
    state=markTrialSaved(state,'owner',{...event,setId:'two'},event.day)
    state=undoTrialSaved(state,'owner','two')
    expect(trialSessionFor(state,'owner').active.ids).toEqual(['one'])
    expect(trialSessionFor(undoTrialSaved(state,'owner','one'),'owner').active).toBeNull()
    expect(undoTrialSaved(state,'other','one')).toBeNull()
  })
  it('undo compares committed row and refuses stale/cross-owner edits',()=>{
    const draft={id:'saved',profileId:'owner',updatedAt:'before'},actual={...draft,updatedAt:'after'}
    let doc={sets:[actual,{id:'other',profileId:'owner'}]},owner='owner'
    const saved=committedTrialUndo(draft,{getCurrentDocument:()=>doc,currentOwner:()=>owner,commit:(next,{expectedDocument})=>{expect(expectedDocument).toBe(doc);doc=next;return true}})
    expect(saved.record).toEqual(actual)
    owner='other';expect(saved.undo()).toBe(false)
    owner='owner';doc={...doc,sets:[{...actual,weight:90},doc.sets[1]]}
    expect(saved.undo()).toBe(false)
    doc={...doc,sets:[actual,doc.sets[1]]}
    expect(saved.undo()).toBe(true)
    expect(doc.sets.map(row=>row.id)).toEqual(['other'])
  })
  it('ambiguity review survives finish and is explicitly dismissed',()=>{
    const state=markTrialSaved({},'owner',event,event.day,['slot-a','slot-b'])
    const finished=finishTrialSession(state,'owner',true)
    expect(trialSessionFor(finished.patch,'owner').review).toEqual([{id:'one',day:event.day,slots:['slot-a','slot-b']}])
    expect(dismissTrialReview(finished.patch,'other','one')).toBeNull()
    expect(trialSessionFor(dismissTrialReview(finished.patch,'owner','one'),'owner').review).toEqual([])
    expect(trialSessionFor(undoTrialSaved(state,'owner','one'),'owner').review).toEqual([])
  })
  it('attaches only unique recognized current slot',()=>{
    const canonical=id=>id==='alias'?'move':id
    const planned=[{actualId:'move',slotId:'one'}]
    expect(trialPlanSlot(planned,'alias',canonical)).toBe('one')
    expect(trialPlanSlot([...planned,{actualId:'alias',slotId:'two'}],'move',canonical)).toBeNull()
    expect(trialPlanSlot(planned,'unknown',canonical)).toBeNull()
  })
  it('uses only available actions with recent preferences',()=>{
    const items=[{value:'preset:lat-pulldown',label:'高位下拉'},{value:'preset:bench-press',label:'卧推',badge:'近期使用'},{value:'preset:goblet-squat',label:'深蹲'}]
    expect(trialStartItems(items).map(x=>x.value)).toEqual(['preset:bench-press','preset:lat-pulldown','preset:goblet-squat'])
  })
})
