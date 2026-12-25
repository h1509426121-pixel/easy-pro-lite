import { describe, expect, it } from 'vitest'
import { applyRemote, collectItems, isIsoStamp, isNewer, outbox, push, stampKey, syncOnce } from '../src/core/cloudSync'
import { emptyDocument } from '../src/core/schema'

const T0 = '2026-01-02T00:00:00.000Z'
const T1 = '2026-01-02T00:00:00.000500Z'
const T2 = '2026-01-03T00:00:00.000Z'
const LEGACY = 'e22cacb112d7a33b0c60e9cda6ed50a1'
const FUTURE = '2035-01-01T00:00:00.000Z'
const blank = () => ({ ...emptyDocument(), profiles: [{ id: 'p', name: '合成记录' }] })
const live = (kind, payload, stamp, rev = 1) => ({ kind, item_id: payload.id, payload, updated_at: stamp, deleted: false, rev })
const gone = (kind, id, stamp) => ({ kind, item_id: id, payload: null, updated_at: stamp, deleted: true })
const synthetic = { endpoint: 'https://isolated.invalid', anonKey: 'fixture', roomKey: 'synthetic-room' }

describe('valid sync timestamps and the server microsecond ordering', () => {
  it('compares submillisecond versions without discarding a valid remote update', () => {
    expect(isNewer(T1, T0)).toBe(true)
    expect(isNewer(T0, T1)).toBe(false)
    const document = blank()
    document.sets.push({ id: 's', profileId: 'p', reps: 3, updatedAt: T0 })
    const incoming = { ...document.sets[0], reps: 8, updatedAt: T1 }
    expect(applyRemote(document, [live('set', incoming, T1)]).document.sets).toEqual([incoming])
  })

  it('same committed microsecond with a different timezone representation wins as the accepted remote row', () => {
    const document = blank()
    document.sets.push({ id: 's', profileId: 'p', reps: 3, updatedAt: T1 })
    const offset = '2026-01-02T08:00:00.000500+0800'
    expect(isNewer(offset, T1)).toBe(false)
    expect(isNewer(T1, offset)).toBe(false)
    const incoming = { ...document.sets[0], reps: 8, updatedAt: offset }
    expect(applyRemote(document, [live('set', incoming, offset)]).document.sets).toEqual([incoming])
    expect(applyRemote(document, [gone('set', 's', offset)]).document.sets).toEqual([])
    expect(outbox(document, {}, offset).some(item => item.id === 's')).toBe(true)
  })

  it('works across leap day, a negative epoch and second carry', () => {
    expect(isNewer('2000-02-29T00:00:00.000001Z', '2000-02-28T23:59:59.999999Z')).toBe(true)
    expect(isNewer('1969-12-31T23:59:59.999999Z', '1970-01-01T00:00:00Z')).toBe(false)
    expect(isNewer('1969-12-31T23:59:59.999999Z', '1969-12-31T23:59:59.999998Z')).toBe(true)
    // PostgreSQL stores microseconds, including rounded carry from a fractional second.
    expect(isNewer('2026-01-02T00:00:00.0000016Z', '2026-01-02T00:00:00.000001Z')).toBe(true)
  })

  it.each([
    '2026-02-29T00:00:00Z', '2026-13-01T00:00:00Z', '2026-01-01T25:00:00Z',
    '2026-01-01T00:61:00Z', '2026-01-01T00:00:00+08:60', '2026-01-01T00:00:00+16:00',
  ])('rejects impossible date/clock %s without treating it as a newer legacy version', stamp => {
    expect(isIsoStamp(stamp)).toBe(false)
    expect(isNewer(stamp, LEGACY)).toBe(false)
  })

  it('keeps the opaque-version behavior: valid beats legacy, legacy is never a more recent version', () => {
    expect(isNewer(T0, LEGACY)).toBe(true)
    expect(isNewer(LEGACY, T0)).toBe(false)
    expect(isNewer(LEGACY, LEGACY)).toBe(false)
  })

  it('rejects an impossible remote timestamp before any push or cursor advancement', async () => {
    const calls = []
    const invalid = live('set', { id: 's', profileId: 'p', reps: 8 }, '2026-02-30T00:00:00Z', 2)
    const doc = blank()
    await expect(syncOnce({ ...synthetic, document: doc, cursor: 1, fetchImpl: async url => {
      calls.push(url)
      return { ok: true, json: async () => url.endsWith('_pull') ? [invalid] : { applied: 2, kept: 0 } }
    } })).rejects.toThrow(/时间/)
    expect(calls).toHaveLength(1)
    expect(doc.sets).toEqual([])
  })

  it('does not send impossible date-like local versions to the database', async () => {
    let calls = 0
    await expect(push({ ...synthetic, items: [{ kind: 'set', id: 's', payload: { id: 's' }, deleted: false, updatedAt: '2026-02-30T00:00:00Z' }], fetchImpl: async () => {
      calls++
      return { ok: true, json: async () => ({ applied: 1, kept: 0 }) }
    } })).rejects.toThrow(/时间/)
    expect(calls).toBe(0)
  })
})

describe('profile and custom movement authoritative versions', () => {
  for (const [kind, field, id] of [['profile', 'profiles', 'p'], ['movement', 'movements', 'custom:m']]) {
    it(`${kind}: an explicit local touch overrides an embedded legacy timestamp`, () => {
      const document = blank()
      document[field] = [{ id, name: '改名后', updatedAt: T0 }]
      const stamps = { [stampKey(kind, id)]: T2 }
      expect(outbox(document, stamps, T1).find(item => item.kind === kind)).toMatchObject({ updatedAt: T2, payload: document[field][0] })
      const remote = live(kind, { id, name: '较早的云名', updatedAt: T1 }, T1)
      expect(applyRemote(document, [remote], stamps).document[field]).toEqual(document[field])
      expect(applyRemote(document, [gone(kind, id, T1)], stamps).document[field]).toEqual(document[field])
    })

    it(`${kind}: the accepted envelope is authoritative even if embedded payload has a future stamp`, () => {
      const document = blank()
      document[field] = [{ id, name: '原名', updatedAt: T0 }]
      const first = live(kind, { id, name: '云一', updatedAt: FUTURE }, T1)
      const firstResult = applyRemote(document, [first])
      expect(firstResult.document[field]).toEqual([first.payload])
      expect(firstResult.stamps[stampKey(kind, id)]).toBe(T1)
      expect(collectItems(firstResult.document, firstResult.stamps).find(item => item.kind === kind).updatedAt).toBe(T1)
      const second = live(kind, { id, name: '云二', updatedAt: T0 }, T2)
      const secondResult = applyRemote(firstResult.document, [second], firstResult.stamps)
      expect(secondResult.document[field]).toEqual([second.payload])
      expect(secondResult.stamps[stampKey(kind, id)]).toBe(T2)
      expect(collectItems(secondResult.document, secondResult.stamps).find(item => item.kind === kind).updatedAt).toBe(T2)
    })
  }
})
