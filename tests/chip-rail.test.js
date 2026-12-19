import { describe, expect, it } from 'vitest'
import { chipPlacement, chipRow, nearestChip, singlePartRow } from '../src/components/chipRail.js'

const rects = [
  { index: 0, x: 0, y: 0, width: 48, height: 44 },
  { index: 1, x: 48, y: 0, width: 40, height: 44 },
  { index: 2, x: 88, y: 0, width: 40, height: 44 },
  { index: 3, x: 0, y: 44, width: 48, height: 44 },
  { index: 4, x: 48, y: 44, width: 40, height: 44 },
]

describe('共用凹槽浮片：尺寸、跟手、跨界吸附', () => {
  it('较宽的全部项与短部位完整同一行；长动作和九项不硬挤', () => {
    const parts = ['全部', '胸', '背', '肩', '腿', '臀', '腹', '臂'].map(label => ({ label }))
    expect(singlePartRow(parts)).toBe(true)
    expect(singlePartRow([...parts, { label: '其它' }])).toBe(false)
    expect(singlePartRow([{ label: '自定义动作' }])).toBe(false)
    expect(singlePartRow([{ label: '胸部', shortLabel: '胸' }])).toBe(true)
  })
  it('锁定开始的那一行，不因横向拖动跳到另一行', () => {
    expect(chipRow(rects, 0).map(r => r.index)).toEqual([0, 1, 2])
    expect(chipRow(rects, 4).map(r => r.index)).toEqual([3, 4])
    expect(nearestChip(chipRow(rects, 4), 500)).toBe(4)
    expect(chipRow(rects, -1)).toEqual([])
  })
  it('接近分界线时不抖动，松手准确吸附到最近一项', () => {
    const row = chipRow(rects, 0)
    expect(nearestChip(row, 87, 1, 3)).toBe(1)
    expect(nearestChip(row, 90, 1, 3)).toBe(2)
    expect(nearestChip(row, 89, 1, 0)).toBe(2)
    expect(nearestChip([], 0)).toBe(-1)
  })
  it('按真实宽高测量浮片、拖到两端不出槽，保持点击热区', () => {
    const row = chipRow(rects, 0)
    expect(chipPlacement(rects[0])).toEqual({ x: 2, y: 5, width: 44, height: 34 })
    expect(chipPlacement(rects[1], row, -10).x).toBe(2)
    expect(chipPlacement(rects[2], row, 1000).x).toBe(90)
    expect(chipPlacement(rects[3], chipRow(rects, 3)).y).toBe(49)
    expect(chipPlacement(undefined)).toBeNull()
  })
})
