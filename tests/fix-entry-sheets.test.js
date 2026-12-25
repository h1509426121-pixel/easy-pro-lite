import { describe, expect, it } from 'vitest'
import { draftError, restoreMapDraft } from '../src/components/SetSheet.jsx'
import { bodyError, bodyDraftRecord } from '../src/components/BodySheet.jsx'
import { sportError } from '../src/components/SportSheet.jsx'
import { inputDraftValue, parseEntryNumber, sameEntry } from '../src/core/entryDraft.js'
import { setReference, ordinalOnDay } from '../src/core/setReference.js'

describe('entry edits', () => {
  it.each(['9.9', '1e2', '-0.5', '-2', '9007199254740992'])('rejects invalid reps %s even when there is a valid weight', raw => {
    expect(draftError(40, parseEntryNumber(raw, true))).not.toBe('')
  })
  it('distinguishes an empty field from an incomplete number that a browser exposes as empty', () => {
    const bad = inputDraftValue({ value: '', validity: { badInput: true } })
    const empty = inputDraftValue({ value: '', validity: { badInput: false } })
    expect(parseEntryNumber(empty)).toBe(null)
    expect(draftError(parseEntryNumber(bad), 12)).not.toBe('')
    expect(sportError('跑步', parseEntryNumber(bad))).not.toBe('')
    expect(bodyError({ weight: '70', waist: bad })).not.toBe('')
    expect(bodyError({ weight: '70', waist: empty })).toBe('')
    expect(parseEntryNumber('0', true)).toBe(0)
    expect(parseEntryNumber('2.5')).toBe(2.5)
  })
  it('compares the open record, not the newest rendered document; identical rehydrates do not block', () => {
    const open = { id: 'a', note: '本地', updatedAt: 'same' }
    expect(sameEntry(open, { updatedAt: 'same', note: '本地', id: 'a' })).toBe(true)
    expect(sameEntry(open, { ...open, note: '远端' })).toBe(false)
    expect(sameEntry(open, null)).toBe(false)
    expect(sameEntry(null, open)).toBe(false)
    expect(sameEntry(null, null)).toBe(true)
  })
  it('updates the selected body record in place even when using an imported historical ID', () => {
    const old = { id: 'legacy:123', profileId: 'p', day: '2026-11-10', weight: 70, waist: 80 }
    const row = bodyDraftRecord('p', old.day, { weight: '71', waist: '' }, old)
    expect(row).toMatchObject({ id: old.id, day: old.day, weight: 71, waist: null })
  })
  it('restores map drafts without interpreting a weight in the wrong unit', () => {
    const before = { day: '2026-11-10', equipmentId: 'a', mode: 'plates', perSide: true, note: '暂停', reps: '7', weight: '35' }
    const fresh = { ...before, note: '', reps: '12', weight: '', mode: 'total', perSide: false }
    expect(restoreMapDraft(fresh, before)).toMatchObject(before)
    expect(restoreMapDraft({ ...fresh, equipmentId: 'b' }, before)).toMatchObject({ note: '暂停', reps: '7', weight: '', mode: 'total', perSide: true })
    expect(restoreMapDraft({ ...fresh, equipmentId: 'b', mode: 'plates' }, before)).toMatchObject({ weight: '35', reps: '7' })
  })
  it.each([false, true])('previews the real ordinal when moving a set, including legacy order (%s)', legacy => {
    const row = (id, day, createdAt) => ({ id, day, createdAt: legacy ? undefined : createdAt, profileId: 'p', movementId: 'm', equipmentId: '', mode: 'total', perSide: false })
    const own = row('a', '2026-01-01', '2026-01-01T12:00:00Z')
    const peer = row('b', '2026-01-02', '2026-01-02T12:00:00Z')
    const ctx = { ...own, day: peer.day, excludeId: own.id }
    const moved = { ...own, day: peer.day }
    expect(setReference([own, peer], ctx).ordinal).toBe(ordinalOnDay([moved, peer], moved))
  })
})
