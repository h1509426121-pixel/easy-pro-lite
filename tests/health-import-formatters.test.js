import { expect, it, vi } from 'vitest'
import { importHealthFileChunked, parseMiFitnessCsvText } from '../src/core/miFitnessImporter.js'

const text = [
  'Uid,Sid,Key,Time,Value,UpdateTime',
  ...Array.from({ length: 30 }, (_, i) => {
    const stamp = Date.parse('2026-12-31T15:59:45Z') / 1000 + i
    return `u1,band1,steps,${stamp},"{""steps"":1}",${stamp}`
  }),
].join('\r\n')

it('reuses the calendar formatter for imports while retaining timezone-correct days', async () => {
  const original = Intl.DateTimeFormat
  const spy = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (...args) {
    return new original(...args)
  })
  try {
    const opts = { profileId: 'synthetic', timezone: 'Asia/Shanghai' }
    const parsed = parseMiFitnessCsvText(text, opts)
    expect(parsed.records).toHaveLength(30)
    expect(new Set(parsed.records.map(x => x.day))).toEqual(new Set(['2026-12-31', '2027-01-01']))
    expect(spy.mock.calls.length).toBe(1)
    spy.mockClear()
    const file = new Blob([text])
    file.name = 'synthetic.csv'
    const streamed = await importHealthFileChunked(file, opts)
    expect(streamed.records.map(x => x.day)).toEqual(parsed.records.map(x => x.day))
    expect(spy.mock.calls.length).toBe(1)
    const utc = parseMiFitnessCsvText(text, { ...opts, timezone: 'UTC' })
    expect(utc.records.every(x => x.day === '2026-12-31')).toBe(true)
  } finally { spy.mockRestore() }
})
