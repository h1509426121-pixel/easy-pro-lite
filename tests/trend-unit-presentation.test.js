import {it,expect} from 'vitest'
import * as presentation from '../src/components/recordPresentation.js'
import {weightUnit} from '../src/components/DataSheets.jsx'

const row=(id,weightUnit,day='2026-12-31')=>({id,profileId:'p',day,movementId:'preset:bench-press',movementName:'平板杠铃卧推',equipmentId:'eq-29',mode:'plates',weight:20,reps:12,weightUnit,createdAt:day+'T07:00:00.000Z'})
it('legacy unspecified unit matches kg while lb/斤 representatives remain reachable',()=>{
  const rows=[row('legacy',undefined,'2026-12-29'),row('kg','kg','2026-12-30'),row('lb','lb'),row('jin','jin','2026-12-28')]
  const before=JSON.stringify(rows)
  const streams=presentation.trendHistoryGroups(rows,'p','2027-01-01')
  expect(streams.map(r=>r.id)).toEqual(['lb','kg','jin'])
  const labels=presentation.movementListLabels(streams,[],{distinguishUnit:true})
  expect(labels.map(r=>r.context)).toEqual(['lb','kg','斤'])
  expect(presentation.movementListLabels([rows[0]],[],{distinguishUnit:true})[0].context).toBe('')
  expect(JSON.stringify(rows)).toBe(before)
})
it('filters chart rows by selected raw unit before calling existing series calculator',()=>{
  const rows=[row('legacy',undefined),row('kg','kg'),row('lb','lb'),row('jin','jin')]
  expect(presentation.trendRowsForUnit(rows,rows[0]).map(r=>r.id)).toEqual(['legacy','kg'])
  expect(presentation.trendRowsForUnit(rows,rows[2]).map(r=>r.id)).toEqual(['lb'])
  expect(weightUnit('plates','lb')).toBe(' lb/侧')
  expect(weightUnit('dumbbell','jin')).toBe(' 斤/只')
})
