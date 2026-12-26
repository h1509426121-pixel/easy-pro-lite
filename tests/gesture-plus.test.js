import { describe, expect, it, vi } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { nearestChip2D, chipPlacement2D } from '../src/components/chipRail.js'
import { monthSwipeTarget } from '../src/components/MonthCalendar.jsx'
import { chartCoordinates, nearestChartPoint } from '../src/components/LineChart.jsx'
import { sheetShade } from '../src/components/Sheet.jsx'
import { useStepHold, stepRepeatDelay } from '../src/hooks/useStepHold.js'

const grid = Array.from({ length: 8 }, (_, index) => ({ index, x: index % 4 * 80, y: index < 4 ? 0 : 44, width: 80, height: 44 }))

describe('自由跟手 Plus', () => {
  it('从任意单元起滑可沿纵向或斜向跨行选择', () => {
    expect(nearestChip2D(grid, 120, 22)).toBe(1)
    expect(nearestChip2D(grid, 120, 66)).toBe(5)
    expect(nearestChip2D(grid, 280, 22)).toBe(3)
    expect(nearestChip2D(grid, 40, 66)).toBe(4)
    expect(nearestChip2D([], 1, 1)).toBe(-1)
  })
  it('行间抗抖；松手不受抗抖区限制', () => {
    expect(nearestChip2D(grid, 120, 45, 1, 3)).toBe(1)
    expect(nearestChip2D(grid, 120, 45, 1, 0)).toBe(5)
  })
  it('浮片连续跨行且总在轨道范围；松手精确落到中心', () => {
    expect(chipPlacement2D(grid[5], grid, 100, 43)).toEqual({ x: 62, y: 26, width: 76, height: 34 })
    expect(chipPlacement2D(grid[5], grid, -100, 900)).toEqual({ x: 2, y: 49, width: 76, height: 34 })
    expect(chipPlacement2D(grid[5], grid)).toEqual({ x: 82, y: 49, width: 76, height: 34 })
  })
})

describe('日历、图表、遮罩边界', () => {
  it('换月尊重时间范围，快甩翻页，短拖回弹，跨年正确', () => {
    const m = '2026-12'
    expect(monthSwipeTarget(m, -100, 200)).toBe('2027-01')
    expect(monthSwipeTarget(m, 28, 40)).toBe('2026-11')
    expect(monthSwipeTarget(m, 20, 40)).toBe(m)
    expect(monthSwipeTarget(m, -36, 300)).toBe(m)
    expect(monthSwipeTarget(m, -100, 200, '2026-01', m)).toBe(m)
    expect(monthSwipeTarget(m, 100, 200, m, '2027-01')).toBe(m)
  })
  it('图表按真实日期间距和同日点位置选择记录，边界与空数据安全', () => {
    const xs = chartCoordinates([{day:'2026-12-01'}, {day:'2026-12-02'}, {day:'2026-12-02'}, {day:'2026-12-20'}])
    const ys = [42, 30, 80, 60]
    expect(xs[1]).toBeCloseTo(xs[0] + (xs[3] - xs[0]) / 19)
    expect(xs[2]).toBe(xs[1])
    expect(nearestChartPoint(-50, xs, 0, ys)).toBe(0)
    expect(nearestChartPoint(xs[1], xs, 30, ys)).toBe(1)
    expect(nearestChartPoint(xs[2], xs, 80, ys)).toBe(2)
    expect(nearestChartPoint(900, xs, 60, ys)).toBe(3)
    expect(nearestChartPoint(172, chartCoordinates([{day:'2026-12-01'}]))).toBe(0)
    expect(nearestChartPoint(172, chartCoordinates([]))).toBe(-1)
  })
  it('遮罩平滑减淡，不改变抽屉本身透明度', () => {
    expect(sheetShade(0, 400)).toBe(1)
    expect(sheetShade(130, 400)).toBe(.5)
    expect(sheetShade(400, 400)).toBe(0)
  })
})

describe('共用长按步进器', () => {
  const setup = () => {
    let props
    const tick = vi.fn()
    function Harness() { props = useStepHold()(tick); return null }
    renderToStaticMarkup(h(Harness))
    const button = { disabled: false, isConnected: true, getBoundingClientRect: () => ({ left: 0, top: 0, right: 44, bottom: 44 }) }
    const event = { pointerId: 1, pointerType: 'touch', clientX: 20, clientY: 20, currentTarget: button, detail: 1 }
    return { props, tick, button, event }
  }
  it('轻按仅一步；长按渐快，松手停止、吞补发点击', () => {
    vi.useFakeTimers()
    try {
      const { props, tick, event } = setup()
      props.onPointerDown(event); props.onPointerUp(event); props.onClick(event)
      expect(tick).toHaveBeenCalledTimes(1)
      props.onPointerDown(event); vi.advanceTimersByTime(449)
      expect(tick).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(1); expect(tick).toHaveBeenCalledTimes(2)
      vi.advanceTimersByTime(150); expect(tick).toHaveBeenCalledTimes(3)
      props.onPointerUp(event); props.onClick(event); vi.advanceTimersByTime(2000)
      expect(tick).toHaveBeenCalledTimes(3)
      props.onClick({ ...event, detail: 0 }); expect(tick).toHaveBeenCalledTimes(4)
      expect(stepRepeatDelay(0)).toBeGreaterThan(stepRepeatDelay(1000))
      expect(stepRepeatDelay(1000)).toBeGreaterThan(stepRepeatDelay(2000))
    } finally { vi.useRealTimers() }
  })
  it('指针取消、划出热区、按钮触达上下限时停止重复', () => {
    vi.useFakeTimers()
    try {
      for (const action of ['cancel', 'move', 'limit']) {
        const { props, tick, button, event } = setup()
        props.onPointerDown(event); vi.advanceTimersByTime(450)
        expect(tick).toHaveBeenCalledTimes(1)
        if (action === 'cancel') props.onPointerCancel(event)
        if (action === 'move') props.onPointerMove({ ...event, clientY: 80 })
        if (action === 'limit') button.disabled = true
        vi.advanceTimersByTime(2000)
        expect(tick).toHaveBeenCalledTimes(1)
      }
    } finally { vi.useRealTimers() }
  })
})
