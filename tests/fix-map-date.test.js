import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import EquipmentCard from '../src/components/EquipmentCard.jsx'
import ReplaceSheet from '../src/components/ReplaceSheet.jsx'
import { alternatives } from '../src/core/equipment.js'
import { EQUIPMENT_BY_ID } from '../src/core/movements.js'
import { handleMapWheel } from '../src/pages/MapPage.jsx'

const date = '2026-12-20', station = 'eq-31', press = 'preset:dumbbell-shoulder-press', curl = 'preset:dumbbell-curl'
const records = [
  { id: '1', equipmentId: station, movementId: press, day: '2026-12-18', weight: 20 },
  { id: '2', equipmentId: station, movementId: press, day: '2026-12-25', weight: 30 },
  { id: '3', equipmentId: station, movementId: curl, day: '2026-12-26', weight: 35 },
].map(s => ({ ...s, profileId: 'p1', mode: 'dumbbell', reps: 8 }))
vi.mock('../src/state/StoreContext.jsx', () => ({
  useStore: () => ({ document: { sets: records, plans: [], movements: [] }, profile: { id: 'p1' } }),
}))

it('filters and ranks alternate equipment using only the requested training day or earlier', () => {
  const query = { profileId: 'p1', movementId: press }
  const last = day => alternatives(records, { ...query, day }).find(c => c.item.id === station).last
  expect(last(date)?.weight).toBe(20)
  expect(last('2026-12-17')).toBeNull()
  expect(last('2026-12-25')?.weight).toBe(30)
  expect(last()?.weight).toBe(30)
})

it('displays historical data in the actual replacement sheet', () => {
  const markup = renderToStaticMarkup(createElement(ReplaceSheet, { open: true, ctx: { movementId: press, day: date } }))
  expect(markup).toContain('12月18日')
  expect(markup).not.toContain('12月25日')
})

it('defaults the equipment card to the relevant movement and shows its historical weight', () => {
  const render = day => renderToStaticMarkup(createElement(EquipmentCard, { item: EQUIPMENT_BY_ID[station], day }))
  expect(render(date)).toContain('20 kg/只')
  expect(render('2026-12-17')).not.toContain('上次 ·')
  expect(render()).toContain('35 kg/只')
})

it('ignores pure horizontal scroll but preserves vertical zoom and pointer anchor', () => {
  const event = { deltaX: 90, deltaY: 0, clientX: 30, clientY: 45, preventDefault: vi.fn() }
  const node = { getBoundingClientRect: () => ({ left: 3, top: 7 }) }
  const apply = vi.fn()
  handleMapWheel(event, node, apply)
  expect(apply).not.toHaveBeenCalled()
  expect(event.preventDefault).not.toHaveBeenCalled()
  handleMapWheel({ ...event, deltaY: -10 }, node, apply)
  handleMapWheel({ ...event, deltaY: 10 }, node, apply)
  expect(apply.mock.calls).toEqual([[1.15,0,0,27,38],[1/1.15,0,0,27,38]])
  expect(event.preventDefault).toHaveBeenCalledTimes(2)
})
