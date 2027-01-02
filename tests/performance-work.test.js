import { describe, expect, it, vi } from 'vitest'
import { orderedSets } from '../src/core/setReference.js'
import { summarizeTrainingTime } from '../src/core/trainingSessionTiming.js'
import { isTrialGuest } from '../src/core/trialGuest.js'

describe('avoid repeated synchronous work on populated histories', () => {
  it('sorts timestamps once per record, preserving legacy order and equal-time ID order', ()=>{
    const rows=Array.from({length:400},(_,i)=>({id:String(400-i).padStart(4,'0'),createdAt:new Date(1700000000000+(i%33)*1000).toISOString()}))
    const legacy=[{id:'late-legacy',createdAt:'invalid'},{id:'early-legacy'}]
    const expected=[...legacy,...rows.slice().sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)||a.id.localeCompare(b.id))]
    const parse=vi.spyOn(Date,'parse')
    try {
      expect(orderedSets([...rows,...legacy])).toEqual(expected)
      expect(parse.mock.calls.length).toBeLessThanOrEqual(rows.length+legacy.length)
    } finally {parse.mockRestore()}
  })
  it('constructs at most one timezone formatter per timezone and preserves local hour buckets',()=>{
    const sessions=Array.from({length:24},(_,i)=>({day:'2026-12-29',days:['2026-12-29'],firstAt:'2026-12-29T11:00:00Z',lastAt:'2026-12-29T12:00:00Z',spanMinutes:60,timeQuality:'exact',timezone:i%2?'America/New_York':'Asia/Shanghai'}))
    const format=vi.spyOn(Intl,'DateTimeFormat')
    try {
      const stats=summarizeTrainingTime(sessions,{today:'2026-12-29'})
      expect(stats.timeOfDayDistribution).toEqual({morning:12,afternoon:0,evening:12,night:0,unknown:0})
      expect(format.mock.calls.length).toBeLessThanOrEqual(2)
    } finally{format.mockRestore()}
  })
  it('does not read or parse the whole training archive if no guest marker exists',()=>{
    const storage={getItem:vi.fn(()=>null)}
    expect(isTrialGuest(storage)).toBe(false)
    expect(storage.getItem.mock.calls).toEqual([['easy-pro-stage1-guest']])
  })
})
