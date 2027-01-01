import { describe, expect, it } from 'vitest'
import { effectiveTrainingSummary, pendingTrainingRows, pendingTrainingRecords } from '../src/core/dataProgress.js'
import { ordinalOnDay } from '../src/core/setReference.js'
import { weekStats, totalStats, historyDays } from '../src/core/stats.js'
const day = '2026-12-27'
const own = 'profile-a'
const row = (id, fields={}) => ({ id, profileId:own, day, movementId:'preset:bench-press', mode:'total', reps:12, weight:null, ...fields })
describe('generic saved versus effective training data', () => {
  it('keeps original row and counts the same ID exactly once after completion', () => {
    const first=row('same-id')
    const document={sets:[first],sports:[]}
    expect(effectiveTrainingSummary(document,own,day)).toMatchObject({total:{days:0,sets:0},week:{days:0,sets:0},saved:1,pending:1})
    expect(totalStats(document,own,day)).toMatchObject({days:1,sets:1})
    expect(pendingTrainingRows(document.sets,own,day)).toEqual([first])
    const filled={...first,weight:40}
    const next={...document,sets:[filled]}
    expect(effectiveTrainingSummary(next,own,day)).toMatchObject({total:{days:1,sets:1},week:{days:1,sets:1},saved:1,pending:0})
    expect(historyDays(next,own)[0].sets).toEqual([filled])
    expect(first.weight).toBeNull()
  })
  it('zero weight, empty bar, bodyweight and timed are valid, zero reps are not; warmup remains saved', () => {
    const rows=[row('zero',{weight:0}),row('bar',{mode:'bar'}),row('body',{mode:'body'}),row('timed',{movementId:'preset:plank',mode:'body',reps:45}),row('bad',{weight:10,reps:0}),row('warm',{setType:'warmup',weight:10}),row('warm-incomplete',{setType:'warmup'})]
    expect(effectiveTrainingSummary({sets:rows,sports:[]},own,day)).toMatchObject({total:{sets:5,days:1},saved:7,pending:2,warmups:2})
    expect(pendingTrainingRows(rows,own,day).map(x=>x.id)).toEqual(['bad','warm-incomplete'])
    expect(pendingTrainingRecords(rows,own,day).map(x=>x.ordinal)).toEqual([2,4])
  })
  it('pending ordinals agree with the set form for movement, machine, mode, side, owner and day', () => {
    const rows = [
      row('bench-warmup',{setType:'warmup',weight:10,createdAt:'2026-12-27T10:00:00Z'}),
      row('squat',{movementId:'preset:barbell-squat'}),
      row('bench-machine-a',{loadContext:'machine:A'}),
      row('bench-other-user',{profileId:'other'}),
      row('bench-other-day',{day:'2026-12-26'}),
      row('bench-per-side',{perSide:true}),
      row('bench-dumbbell',{mode:'dumbbell'}),
      row('bench-plate',{mode:'plates'}),
      row('bench-equipment',{equipmentId:'eq-1'}),
      row('bench-machine-b',{loadContext:'machine:B'}),
      row('bench-machine-a2',{loadContext:'machine:A'}),
      row('bench-regular',{createdAt:'2026-12-27T11:00:00Z'}),
    ]
    const pending=pendingTrainingRecords(rows,own,day)
    expect(pending.map(({set,ordinal})=>[set.id,ordinal])).toEqual([
      ['squat',1],['bench-machine-a',1],['bench-per-side',1],
      ['bench-dumbbell',1],['bench-plate',1],['bench-equipment',1],['bench-machine-b',1],
      ['bench-machine-a2',2],['bench-regular',2],['bench-other-day',1],
    ])
    for (const {set,ordinal} of pending) expect(ordinal).toBe(ordinalOnDay(rows,set))
  })
  it('sports count days independently; future and invalid dates kept in history but not current summary',()=>{
    const rows=[row('one',{day:'2026-12-25'}),row('future',{day:'2026-12-28'}),row('invalid',{day:'2026-02-30'}),row('other',{profileId:'other'})]
    const sports=[{profileId:own,id:'sport',day:'2026-12-26'}]
    expect(effectiveTrainingSummary({sets:rows,sports},own,day)).toMatchObject({total:{days:1,sets:0,sports:1},week:{days:1,sets:0,sports:1},saved:1,pending:1})
    expect(pendingTrainingRows(rows,own,day).map(x=>x.id)).toEqual(['one'])
    expect(historyDays({sets:rows,sports},own).map(x=>x.day)).toContain('2026-12-28')
  })
  it('returns every pending row in stable date/within-day order across 10k records',()=>{
    const records=Array.from({length:10000},(_,index)=>row('r'+index,{day:index%2?'2026-12-26':'2026-12-25',weight:index%3?25:null}))
    const frozen=Object.freeze(records.map(Object.freeze))
    const summary=effectiveTrainingSummary({sets:frozen,sports:[]},own,day)
    expect(summary.saved).toBe(10000)
    expect(summary.pending).toBe(3334)
    expect(summary.total.sets).toBe(6666)
    const entries=pendingTrainingRecords(frozen,own,day)
    expect(entries[0].ordinal).toBe(2)
    const pending=entries.map(entry=>entry.set)
    expect(new Set(pending.map(x=>x.id)).size).toBe(3334)
    expect(pending[0].day).toBe('2026-12-26')
    expect(pending.at(-1).day).toBe('2026-12-25')
    expect(weekStats({sets:frozen,sports:[]},own,day).sets).toBe(10000)
  })
})

describe('same dashboard without or with a map', () => {
  it('counts every saved day/group in the established totals, reports completed separately and never changes old rows', () => {
    const sets = Object.freeze([
      row('pending'), row('warm',{weight:10,setType:'warmup',day:'2026-12-26'}),
      row('work',{weight:20,day:'2026-12-18'}), row('other',{profileId:'b',weight:20}),
      row('future',{day:'2026-12-28'}), row('invalid',{day:'2026-02-31'}),
    ].map(Object.freeze))
    const sports = [{id:'sport',profileId:own,day:'2026-12-25'}]
    const original = JSON.stringify(sets)
    for (const gymMode of [undefined, 'generic', 'mapped']) {
      const d = {profiles:[{id:own,gymMode}], sets, sports}
      const summary = effectiveTrainingSummary(d,own,day)
      expect(summary.recorded.total).toEqual({days:4,sets:3,sports:1,weeks:2})
      expect(summary.recorded.week).toEqual({days:3,sets:2,sports:1})
      expect(summary.total).toEqual({days:3,sets:2,sports:1,weeks:2})
      expect(summary.activity.total).toEqual({days:3,sets:2,sports:1,weeks:2})
      expect(summary.activity.week).toEqual({days:2,sets:1,sports:1})
      expect(summary.week).toEqual({days:2,sets:1,sports:1})
      expect(summary).toMatchObject({pending:1,warmups:1,saved:3})
    }
    expect(JSON.stringify(sets)).toBe(original)
  })
})
