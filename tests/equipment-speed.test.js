import { describe, expect, it, vi } from 'vitest'
import { defaultEquipmentForDay, equipmentSupports, lastEquipmentForMove, lastRecordOn, resolveEquipmentForMove } from '../src/core/equipment.js'
import { bindLegacyMovements, canonicalMovementId } from '../src/core/movements.js'
import { orderedSets } from '../src/core/setReference.js'

const PRESS = 'preset:bench-press'
const ROW = { profileId: 'p', day: '2026-12-12', movementId: PRESS, equipmentId: 'eq-29', mode: 'total' }
const row = (id, extra = {}) => ({ ...ROW, id, ...extra })

// Exact previous selection semantics: sort every row, then take the last
// matching record in the greatest day, including noncanonical legacy dates.
const oldPick = (sets, predicate) => {
  let best = null
  for (const set of orderedSets(sets)) if (predicate(set) && (!best || set.day >= best.day)) best = set
  return best
}
const oldEquipment = (sets, profileId, movementId) => {
  const target = canonicalMovementId(movementId)
  return oldPick(sets, set => set.profileId === profileId && equipmentSupports(set.equipmentId, target) && canonicalMovementId(set.movementId) === target)?.equipmentId || ''
}
const oldRecord = (sets, { profileId, equipmentId, movementId = '', mode = '', day = '' }) => {
  if (!equipmentId) return null
  const target = movementId ? canonicalMovementId(movementId) : ''
  return oldPick(sets, set => set.profileId === profileId && set.equipmentId === equipmentId &&
    (!day || set.day <= day) && (!target || canonicalMovementId(set.movementId) === target) && (!mode || set.mode === mode))
}
const now = n => new Date(Date.UTC(2026, 11, 12, 10, 0, n)).toISOString()

describe('fast equipment history lookup', () => {
  it('does not re-sort or parse timestamps for unrelated history rows', () => {
    const rows = Array.from({ length: 900 }, (_, i) => row(String(i), {
      profileId: i % 30 === 0 ? 'p' : 'other',
      createdAt: now(900 - i),
    }))
    const target = { profileId: 'p', equipmentId: 'eq-29', movementId: PRESS }
    const expected = oldRecord(rows, target)
    const matchingCount = rows.filter(record => record.profileId === 'p').length
    const spy = vi.spyOn(Date, 'parse')
    try {
      expect(lastRecordOn(rows, target)).toBe(expected)
      expect(spy.mock.calls.length).toBeLessThanOrEqual(matchingCount)
    } finally {
      spy.mockRestore()
    }
  })

  it('chooses by day, then legacy/new creation order, then ID and last duplicate', () => {
    const rows = [
      row('latest-created-earlier-day', { day: '2026-12-10', createdAt: now(99) }),
      row('z', { createdAt: now(8), weight: 11 }),
      row('a', { createdAt: now(8), weight: 22 }),
      row('legacy-late-input', { createdAt: 'invalid', weight: 33 }),
      row('z', { createdAt: now(8), weight: 44 }),
      row('legacy-no-time'),
    ]
    const target = { profileId: 'p', equipmentId: 'eq-29', movementId: PRESS }
    expect(lastRecordOn(rows, target)).toBe(rows[4])
    expect(lastRecordOn(rows, target)).toBe(oldRecord(rows, target))
    const oldOnly = [rows[3], rows[5]]
    expect(lastRecordOn(oldOnly, target)).toBe(rows[5])
  })

  it('agrees with the legacy oracle even for malformed day or row ID in any position', () => {
    const inputs = [
      [row('a', { day: undefined, createdAt: now(4) }), row('b', { createdAt: now(5) })],
      [row('a', { day: 12, createdAt: now(1) }), row('b', { day: null }), row('c', { day: '2026-12-13' })],
      [row('z', { createdAt: now(3) }), row(undefined, { profileId: 'other', createdAt: now(3) }), row('a', { createdAt: now(3) })],
      [row(123, { createdAt: now(3) }), row('x', { createdAt: now(3) }), row('a', { createdAt: now(3) })],
      [row('not-canonical', { day: 'tomorrow', createdAt: now(0) }), row('normal', { day: '2026-12-25', createdAt: now(6) })],
    ]
    const target = { profileId: 'p', equipmentId: 'eq-29', movementId: PRESS }
    for (const rows of inputs) {
      expect(lastRecordOn(rows, target)).toBe(oldRecord(rows, target))
      expect(lastEquipmentForMove(rows, { profileId: 'p', movementId: PRESS })).toBe(oldEquipment(rows, 'p', PRESS))
      expect(lastRecordOn([...rows].reverse(), target)).toBe(oldRecord([...rows].reverse(), target))
    }
  })

  it('preserves alias, multi-profile, mode, equipment validity, and day filtering', () => {
    // A legacy custom alias is rebound by the active document.
    const alias = 'custom:historic-hanging'
    bindLegacyMovements([{ id: alias, name: '悬垂举腿' }])
    try {
      const rows = [
        row('first', { movementId: 'equipment:eq-29', equipmentId: 'eq-29', day: '2026-12-10', createdAt: now(1) }),
        row('another', { movementId: PRESS, equipmentId: 'eq-28', day: '2026-12-11', mode: 'plates', createdAt: now(3) }),
        row('future', { equipmentId: 'eq-29', day: '2026-12-20', createdAt: now(5) }),
        row('wrong-equipment', { equipmentId: 'eq-03', day: '2026-12-19', createdAt: now(6) }),
        row('wrong-profile', { profileId: 'other', equipmentId: 'eq-28', day: '2026-12-25', createdAt: now(7) }),
        row('legacy-leg', { movementId: alias, equipmentId: 'eq-03d', createdAt: now(8) }),
      ]
      expect(lastRecordOn(rows, { profileId: 'p', equipmentId: 'eq-29', movementId: PRESS, day: '2026-12-12' })).toBe(rows[0])
      expect(lastRecordOn(rows, { profileId: 'p', equipmentId: 'eq-28', movementId: PRESS, mode: 'total' })).toBeNull()
      expect(lastEquipmentForMove(rows, { profileId: 'p', movementId: PRESS })).toBe('eq-29')
      expect(lastRecordOn(rows, { profileId: 'p', equipmentId: 'eq-03d', movementId: 'preset:hanging-leg-raise' })).toBe(rows[5])
      expect(defaultEquipmentForDay(rows, { profileId: 'p', move: { id: PRESS }, day: '2026-12-12' })).toBe('eq-28')
      expect(resolveEquipmentForMove([], { profileId: 'p', move: { id: PRESS, pointId: 'eq-28' } })).toBe('eq-28')
    } finally {
      bindLegacyMovements([])
    }
  })

  it('agrees with old sorting on seeded shuffled rows with same-time duplicates and legacy aliases', () => {
    let seed = 761333
    const random = n => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) * n)
    const moves = [PRESS, 'equipment:eq-29', 'preset:lat-pulldown', 'equipment:eq-22']
    const equipment = ['eq-28', 'eq-29', 'eq-22', 'eq-03']
    const days = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-20']
    const stamp = [undefined, '', 'missing', now(1), now(2), now(3)]
    const modes = ['total', 'plates', 'body']
    for (let iteration = 0; iteration < 60; iteration++) {
      const sets = Array.from({ length: 100 }, (_, i) => row('s' + random(9), {
        profileId: ['p', 'other'][random(2)],
        movementId: moves[random(moves.length)],
        equipmentId: equipment[random(equipment.length)],
        day: days[random(days.length)],
        createdAt: stamp[random(stamp.length)],
        mode: modes[random(modes.length)], weight: i,
      }))
      for (const profileId of ['p', 'other']) for (const movementId of moves) {
        expect(lastEquipmentForMove(sets, { profileId, movementId })).toBe(oldEquipment(sets, profileId, movementId))
        const target = { profileId, movementId, equipmentId: equipment[random(equipment.length)], mode: modes[random(modes.length)], day: days[random(days.length)] }
        expect(lastRecordOn(sets, target)).toBe(oldRecord(sets, target))
      }
    }
  })
})
