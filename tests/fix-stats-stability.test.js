import { describe, expect, it } from 'vitest'
import { emptyDocument } from '../src/core/schema.js'
import { historyDays, totalStats, weekStats } from '../src/core/stats.js'
import { growthEligible, growthSummary, movementSeries } from '../src/core/growth.js'
const record = (id, day, extra = {}) => ({id,day,profileId:'p',movementId:'preset:bench-press',equipmentId:'eq-29',mode:'total',weight:20,reps:10,...extra})
describe('statistics audit regression', () => {
  it('excludes future sets and sports only from completed stats, not history', () => {
    const doc=emptyDocument();doc.sets=[record('past','2026-12-24'),record('future','2026-12-26')];doc.sports=[{id:'future-sport',profileId:'p',day:'2026-12-26'}]
    expect(weekStats(doc,'p','2026-12-25')).toEqual({days:1,sets:1,sports:0})
    expect(totalStats(doc,'p','2026-12-25')).toEqual({weeks:1,days:1,sets:1,sports:0})
    expect(historyDays(doc,'p').map(x=>x.day)).toContain('2026-12-26')
  })
  it('sorts same-day sets by creation order while retaining legacy order', () => {
    const doc=emptyDocument();doc.sets=[record('late','2026-12-25',{createdAt:'2026-12-25T09:02:00Z'}),record('legacy','2026-12-25'),record('early','2026-12-25',{createdAt:'2026-12-25T09:00:00Z'})]
    expect(historyDays(doc,'p')[0].sets.map(s=>s.id)).toEqual(['legacy','early','late'])
  })
  it('does not flag equipmentless body movement as unmarked', () => {
    const rows=[record('a','2026-12-24',{mode:'body',weight:null,equipmentId:'',reps:10})]
    expect(movementSeries(rows,{profileId:'p',movementId:rows[0].movementId,mode:'body',metric:'reps'}).map(p=>p.unmarked)).toEqual([false])
  })
  it('uses fixed-weight comparison basis for progress trend', () => {
    const rows=[record('a','2026-12-24',{reps:8}), record('b','2026-12-25',{reps:10}),record('c','2026-12-24',{weight:5,reps:22}),record('d','2026-12-25',{weight:5,reps:15})]
    expect(movementSeries(rows,{profileId:'p',movementId:rows[0].movementId,metric:'reps',basis:20}).map(p=>p.value)).toEqual([8,10])
  })
  it('handles long valid timed sets without using the repetition limit', () => {
    const a=record('a','2026-12-24',{movementId:'preset:plank',mode:'body',weight:null,equipmentId:'',reps:990})
    const b={...a,id:'b',day:'2026-12-25',reps:1000}
    expect(growthEligible(b,{timed:true})).toBe(true)
    expect(growthEligible({...b,mode:'total',weight:null,equipmentId:'eq-29'},{timed:true})).toBe(false)
    expect(growthSummary([a,b],{start:'2026-12-25',end:'2026-12-25',isTimed:()=>true})[0].delta).toBe(10)
    expect(growthEligible({...b,mode:'total',weight:20,equipmentId:'eq-29'},{timed:false})).toBe(false)
  })
})
