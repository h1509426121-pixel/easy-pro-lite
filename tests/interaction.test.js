import { describe, expect, it } from 'vitest'
import { stepHoldMoved } from '../src/core/interaction.js'

describe('步进器长按边界', () => {
  it('即使触屏隐式捕获指针，超出有效区域或移动大于10px也立即取消', () => {
    const bounds = { left: 0, right: 44, top: 0, bottom: 44 }
    const start = { x: 22, y: 22 }
    expect(stepHoldMoved(start, { clientX: 24, clientY: 24 }, bounds)).toBe(false)
    expect(stepHoldMoved(start, { clientX: 34, clientY: 22 }, bounds)).toBe(true)
    expect(stepHoldMoved({ x: 42, y: 20 }, { clientX: 45, clientY: 20 }, bounds)).toBe(true)
  })
})
