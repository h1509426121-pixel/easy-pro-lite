import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import ReplaceSheet from '../src/components/ReplaceSheet.jsx'

vi.mock('../src/state/StoreContext.jsx', () => ({
  useStore: () => ({ document: { sets: [], plans: [], movements: [] }, profile: { id: 'p1' } }),
}))

it('groups compatible alternative equipment beneath a single action heading without hiding stations', () => {
  const html = renderToStaticMarkup(h(ReplaceSheet, { open: true, ctx: { movementId: 'preset:bench-press', equipmentId: 'eq-29', mode: 'total', day: '2026-12-20' } }))
  expect(html.match(/>坐姿器械推胸</g)).toHaveLength(1)
  expect(html).toContain('台可选')
  expect(html).toContain('地图左侧')
  expect(html).toContain('地图右上区域')
  expect(html).toContain('地图右下区域')
  expect(html).toContain('挂片上斜推胸机')
  expect(html).toContain('替代动作 · 独立记录')
})
