import {describe,it,expect} from 'vitest'
import * as presentation from '../src/components/recordPresentation.js'

const row=(id, minute, extra={})=>({id, profileId:'p', day:'2026-12-31', movementId:'preset:bench-press', equipmentId:'eq-29', mode:'plates', weight:20,reps:12, timezone:'UTC', createdAt:`2026-12-31T${minute}:00.000Z`, ...extra})
const group=rows=>presentation.historyRecordRuns(rows).map(run=>run.rows.map(({set,ordinal})=>[set.id,ordinal]))
describe('History grouping is purely presentational',()=>{
  it('preserves existing order and actual same-condition ordinal, never joins interrupted action runs',()=>{
    const rows=[row('a','08:00'),row('b','08:02'),row('c','08:04',{movementId:'preset:lat-pulldown'}),row('d','08:06'),row('e','08:08')]
    const before=JSON.stringify(rows)
    expect(group(rows)).toEqual([[['a',1],['b',2]],[['c',1]],[['d',3],['e',4]]])
    expect(JSON.stringify(rows)).toBe(before)
  })
  it('splits distinct inferred or explicit sessions, equipment, mode, units, owner and day',()=>{
    const rows=[
      row('a','08:00',{sessionId:'a'}),
      row('b','08:02',{sessionId:'b'}),
      row('c','13:00',{sessionId:'b'}),
      row('d','13:02',{sessionId:'b',equipmentId:'eq-17'}),
      row('e','13:04',{sessionId:'b',equipmentId:'eq-17',mode:'total'}),
      row('f','13:06',{sessionId:'b',equipmentId:'eq-17',mode:'total',weightUnit:'lb'}),
      row('g','13:08',{sessionId:'b',equipmentId:'eq-17',mode:'total',weightUnit:'lb',profileId:'q'}),
    ]
    expect(group(rows).map(g=>g.length)).toEqual([1,1,1,1,1,1,1])
  })
  it('does not group identical names with distinct movement ids, or unidentified records',()=>{
    const rows=[row('a','08:00',{movementId:'custom:a',movementName:'相同'}),row('b','08:02',{movementId:'custom:b',movementName:'相同'}),row('c','08:04',{movementId:''}),row('d','08:06',{movementId:''})]
    expect(group(rows).map(g=>g.length)).toEqual([1,1,1,1])
  })
})
it('keeps history weight, repetitions, duration and original units distinct',()=>{
  expect(presentation.historySetText(row('a','08:00',{weight:35.125,weightUnit:'lb'}))).toBe('35.125 lb/侧 × 12 次')
  expect(presentation.historySetText(row('b','08:00',{movementId:'preset:plank',mode:'body',weight:null,reps:60}))).toBe('自重 × 60 秒')
  expect(presentation.historySetText(row('c','08:00',{mode:'assisted',weight:20}))).toBe('助力 20 kg × 12 次')
})
it('honors stored session overrides and keeps unknown untimed rows separate',()=>{
  const a=row('a','08:00')
  const b=row('b','08:01')
  expect(presentation.historyRecordRuns([a,b],{sessionOverrides:{a:'first',b:'second'}}).map(run=>run.rows.length)).toEqual([1,1])
  const untimed=[{...a,createdAt:''},{...b,createdAt:''}]
  expect(presentation.historyRecordRuns(untimed).map(run=>run.rows.length)).toEqual([1,1])
  expect(presentation.historyRecordRuns(untimed.map(set=>({...set,sessionId:'shared'}))).map(run=>run.rows.length)).toEqual([2])
})
