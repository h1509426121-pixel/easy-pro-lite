import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { swipeTransitionMs, useSwipeTrack } from '../src/hooks/useSwipeTrack.js'

globalThis.window = { innerWidth: 390 }

// 跟手写 DOM 走 requestAnimationFrame：单测里自己排队、自己 flush，才能断言「这一帧还没写、下一帧才写」。
let nextFrame = 0
const frames = new Map()
globalThis.requestAnimationFrame = (fn) => {
  nextFrame += 1
  frames.set(nextFrame, fn)
  return nextFrame
}
globalThis.cancelAnimationFrame = (id) => frames.delete(id)
const flushFrames = () => {
  const queued = [...frames.values()]
  frames.clear()
  queued.forEach((fn) => fn())
}
beforeEach(() => frames.clear())

const fakeNode = () => {
  const classes = []
  return {
    classes,
    classList: { add: (name) => classes.push(name), remove: () => {} },
    style: {},
    clientWidth: 1560,
    addEventListener() {},
    removeEventListener() {},
    setPointerCapture() {},
  }
}
const target = { closest: () => null }

const mount = (index) => {
  const onIndex = vi.fn()
  const onProgress = vi.fn()
  let api = null
  function Harness() {
    api = useSwipeTrack({ count: 4, index, onIndex, onProgress, locked: false })
    return null
  }
  renderToStaticMarkup(h(Harness))
  const node = fakeNode()
  api.ref.current = node
  return { ...api, node, onIndex, onProgress }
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

  it('轴向锁定的死区收到 8px：横着蹭 9px 就开始跟手，不再等 10px', () => {
    const api = mount(1)
    const base = { pointerId: 1, pointerType: 'touch', button: 0, target, currentTarget: api.ref.current }
    api.handlers.onPointerDown({ ...base, clientX: 300, clientY: 400 })
    api.handlers.onPointerMove({ ...base, clientX: 291, clientY: 400 })
    expect(api.node.classes).toContain('is-dragging')
    // 7px 还落在死区里：既不跟手也不锁轴
    const idle = mount(1)
    idle.handlers.onPointerDown({ ...base, clientX: 300, clientY: 400 })
    idle.handlers.onPointerMove({ ...base, clientX: 293, clientY: 400 })
    expect(idle.node.classes).not.toContain('is-dragging')
  })

  it('略斜的横滑也算横向（判定比从 1.3 放宽到 1.1），明确偏竖的仍然让给滚动', () => {
    const slanted = (dx, dy) => {
      const api = mount(1)
      const base = { pointerId: 1, pointerType: 'touch', button: 0, target, currentTarget: api.ref.current }
      api.handlers.onPointerDown({ ...base, clientX: 300, clientY: 400 })
      api.handlers.onPointerMove({ ...base, clientX: 300 - dx, clientY: 400 + dy })
      api.handlers.onPointerUp({ ...base, clientX: 300 - dx, clientY: 400 + dy })
      return api
    }
    // 横竖比约 1.3：按老规则会被判成竖向，现在算横向并翻页
    expect(slanted(130, 100).onIndex).toHaveBeenCalledWith(2)
    // 横竖比不到 1.1、或者竖向先到：仍然让给页面滚动
    expect(slanted(100, 95).onIndex).not.toHaveBeenCalled()
    expect(slanted(60, 120).onIndex).not.toHaveBeenCalled()
  })

  it('跟手只写轨道自己的 transform，且等到下一帧才写（rAF + translate3d）', () => {
    const api = mount(1)
    const base = { pointerId: 1, pointerType: 'touch', button: 0, target, currentTarget: api.ref.current }
    api.handlers.onPointerDown({ ...base, clientX: 300, clientY: 400 })
    api.handlers.onPointerMove({ ...base, clientX: 200, clientY: 400 })
    // 同一帧里连续移动也只排一帧，不会把主线程塞满
    api.handlers.onPointerMove({ ...base, clientX: 180, clientY: 400 })
    expect(frames.size).toBe(1)
    expect(api.node.style.transform).toBeUndefined()
    flushFrames()
    expect(api.node.style.transform).toBe('translate3d(calc(-25% + -120px), 0, 0)')
    // 抬手复位：transform 清空，排队的那一帧也一起作废
    api.handlers.onPointerMove({ ...base, clientX: 150, clientY: 400 })
    api.handlers.onPointerUp({ ...base, clientX: 150, clientY: 400 })
    flushFrames()
    expect(api.node.style.transform).toBe('')
  })

  it('刚加载的头 400ms 内的点击不会被误吞；横滑后补发的那次 click 才吞', () => {
    const api = mount(0)
    const now = vi.spyOn(performance, 'now').mockReturnValue(120)
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() }
    // 页面刚加载（performance.now() 还不到 400）：普通点击必须照常放行
    api.handlers.onClickCapture(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    // 真实横滑一次：抬手那一刻记下时刻，紧跟着补发的 click 要吞掉，别把按钮点开
    now.mockReturnValue(1000)
    gesture(api, 300, 100)
    api.handlers.onClickCapture(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(event.stopPropagation).toHaveBeenCalled()
    now.mockRestore()
  })

  it('滑动没有补发 click 时，下一次真实点按与键盘激活不被误吞', () => {
    const api = mount(0)
    gesture(api, 300, 100)
    const key = { detail: 0, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    api.handlers.onClickCapture(key)
    expect(key.preventDefault).not.toHaveBeenCalled()
    // 新点击起手恰好落在控件内，仍然要解除上一轮横滑的标记。
    const next = { ...target, closest: (selector) => selector.includes('.chips') ? {} : null }
    api.handlers.onPointerDown({ pointerId: 2, pointerType: 'touch', isPrimary: true, button: 0, target: next, clientX: 100, clientY: 400 })
    const tap = { detail: 1, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    api.handlers.onClickCapture(tap)
    expect(tap.preventDefault).not.toHaveBeenCalled()
  })

  it('翻页时先把 --track-ms 与目标页写进 --screen，再清空跟手 transform（松手没有反向回抽的一帧）', () => {
    const api = mount(0)
    const written = []
    api.node.style.setProperty = (name, value) => written.push([name, value])
    gesture(api, 300, 100)
    expect(written).toHaveLength(2)
    expect(written[0][0]).toBe('--track-ms')
    expect(written[0][1]).toMatch(/^\d+ms$/)
    const ms = Number.parseInt(written[0][1], 10)
    expect(ms).toBeGreaterThanOrEqual(180)
    expect(ms).toBeLessThanOrEqual(340)
    expect(written[1]).toEqual(['--screen', '1'])
    expect(api.onIndex).toHaveBeenCalledWith(1)
    expect(api.node.style.transform).toBe('')
  })

  it('跟手落位时长随松手速度收敛在 180–340ms，定时到期或取消时清理 --track-ms', () => {
    expect(swipeTransitionMs(0)).toBe(340)
    expect(swipeTransitionMs(0.15)).toBe(340)
    expect(swipeTransitionMs(0.65)).toBe(250)
    expect(swipeTransitionMs(1.2)).toBe(180)

    vi.useFakeTimers()
    const now = vi.spyOn(performance, 'now')
    try {
      const api = mount(0)
      const written = []
      const removed = []
      api.node.style.setProperty = (name, value) => written.push([name, value])
      api.node.style.removeProperty = (name) => removed.push(name)
      const base = { pointerId: 1, pointerType: 'touch', button: 0, target, currentTarget: api.ref.current }

      // 慢速拖动：speed = 0.1 → 340ms
      now.mockReturnValue(1000)
      api.handlers.onPointerDown({ ...base, clientX: 300, clientY: 400 })
      now.mockReturnValue(2000)
      api.handlers.onPointerMove({ ...base, clientX: 250, clientY: 400 })
      now.mockReturnValue(3000)
      api.handlers.onPointerMove({ ...base, clientX: 100, clientY: 400 })
      api.handlers.onPointerUp({ ...base, clientX: 100, clientY: 400 })
      expect(written[0]).toEqual(['--track-ms', '340ms'])
      vi.advanceTimersByTime(380)
      expect(removed).toContain('--track-ms')

      // 取消手势：立即清理 --track-ms
      removed.length = 0
      now.mockReturnValue(4000)
      api.handlers.onPointerDown({ ...base, clientX: 300, clientY: 400 })
      api.handlers.onPointerMove({ ...base, clientX: 200, clientY: 400 })
      api.handlers.onPointerCancel({ ...base, clientX: 0, clientY: 0 })
      expect(removed).toContain('--track-ms')
    } finally {
      now.mockRestore()
      vi.useRealTimers()
    }
  })

  it('不翻页时绝不写 --screen：取消、捕获丢失与没拖够阈值都只复位', () => {
    for (const end of ['cancel', 'bubble', 'self']) {
      const api = mount(1)
      const written = []
      api.node.style.setProperty = (name, value) => written.push([name, value])
      gesture(api, 100, 300, end)
      expect(written).toEqual([])
      expect(api.onIndex).not.toHaveBeenCalled()
    }
    const api = mount(1)
    const written = []
    api.node.style.setProperty = (name, value) => written.push([name, value])
    gesture(api, 200, 190)
    expect(written.map(([name]) => name)).toEqual(['--track-ms'])
    expect(api.onIndex).not.toHaveBeenCalled()
    // 真的抬手复位过：跟手 transform 被清空
    expect(api.node.style.transform).toBe('')
  })
})

 it('导航指示线与轨道同帧跟手，取消回到原页，成功后归到目标页', () => {
    const api = mount(0)
    const base = { pointerId: 1, pointerType: 'touch', button: 0, target, currentTarget: api.ref.current }
    api.handlers.onPointerDown({ ...base, clientX: 300, clientY: 400 })
    api.handlers.onPointerMove({ ...base, clientX: 105, clientY: 400 })
    flushFrames()
    expect(api.onProgress).toHaveBeenLastCalledWith(.5, true)
    api.handlers.onPointerCancel({ ...base })
    expect(api.onProgress).toHaveBeenLastCalledWith(0, false)
    gesture(api, 300, 80)
    expect(api.onProgress).toHaveBeenLastCalledWith(1, false)
  })
