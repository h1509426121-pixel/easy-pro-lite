import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { useSwipeTrack } from '../src/hooks/useSwipeTrack.js'

globalThis.window = { innerWidth: 390 }

const fakeNode = () => ({
  classList: { add() {}, remove() {} },
  style: {},
  clientWidth: 1560,
  addEventListener() {},
  removeEventListener() {},
  setPointerCapture() {},
})
const target = { closest: () => null }

const mount = (index) => {
  const onIndex = vi.fn()
  let api = null
  function Harness() {
    api = useSwipeTrack({ count: 4, index, onIndex, locked: false })
    return null
  }
  renderToStaticMarkup(h(Harness))
  api.ref.current = fakeNode()
  return { ...api, onIndex }
}

const gesture = (api, from, to, end = 'up') => {
  const base = { pointerId: 1, pointerType: 'touch', button: 0, target, currentTarget: api.ref.current }
  api.handlers.onPointerDown({ ...base, clientX: from, clientY: 400 })
  for (const x of [from + (to - from) / 2, to]) api.handlers.onPointerMove({ ...base, clientX: x, clientY: 400 })
  if (end === 'up') api.handlers.onPointerUp({ ...base, clientX: to, clientY: 400 })
  else if (end === 'cancel') api.handlers.onPointerCancel({ ...base, clientX: 0, clientY: 0 })
  else api.handlers.onLostPointerCapture({ ...base, clientX: 0, clientY: 0, target: end === 'bubble' ? {} : api.ref.current })
}

describe('横向轨道手势', () => {
  it('左右两个方向都能翻页', () => {
    const forward = mount(0)
    gesture(forward, 300, 100)
    expect(forward.onIndex).toHaveBeenCalledWith(1)

    const back = mount(2)
    gesture(back, 100, 300)
    expect(back.onIndex).toHaveBeenCalledWith(1)
  })

  it('pointercancel 与冒泡的 lostpointercapture（clientX 为 0）绝不翻页', () => {
    for (const end of ['cancel', 'bubble', 'self']) {
      const api = mount(1)
      gesture(api, 100, 300, end)
      expect(api.onIndex).not.toHaveBeenCalled()
    }
  })

  it('慢拖未过阈值时回弹，不翻页', () => {
    const api = mount(1)
    gesture(api, 200, 180)
    expect(api.onIndex).not.toHaveBeenCalled()
  })

  it('从筛选胶囊或地图缩放按钮起手不切页', () => {
    for (const cls of ['.chips', '.map-buttons']) {
      const api = mount(1)
      const inside = { closest: (selector) => (selector.includes(cls) ? {} : null) }
      const base = { pointerId: 1, pointerType: 'touch', button: 0, target: inside, currentTarget: api.ref.current }
      api.handlers.onPointerDown({ ...base, clientX: 300, clientY: 400 })
      api.handlers.onPointerMove({ ...base, clientX: 100, clientY: 400 })
      api.handlers.onPointerUp({ ...base, clientX: 100, clientY: 400 })
      expect(api.onIndex).not.toHaveBeenCalled()
    }
  })

  it('第二根手指落下时放弃切页，把手势让给捏合缩放', () => {
    const api = mount(0)
    const base = { pointerId: 1, pointerType: 'touch', button: 0, target, currentTarget: api.ref.current }
    api.handlers.onPointerDown({ ...base, clientX: 300, clientY: 400, isPrimary: true })
    api.handlers.onPointerMove({ ...base, clientX: 200, clientY: 400, isPrimary: true })
    api.handlers.onPointerDown({ ...base, pointerId: 2, clientX: 100, clientY: 300, isPrimary: false })
    api.handlers.onPointerUp({ ...base, clientX: 200, clientY: 400, isPrimary: true })
    expect(api.onIndex).not.toHaveBeenCalled()
  })
})
