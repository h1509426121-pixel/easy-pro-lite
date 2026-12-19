import { describe, expect, it } from 'vitest'
import { movementOptions } from '../src/core/movements.js'
import { movementPickerOptions } from '../src/components/movementPicker.js'

describe('统一的部位筛选', () => {
  it('只显示真正训练部位，核心预设完整归入腹部，所有动作 ID 保留', () => {
    const options = movementOptions([])
    const { items, filters } = movementPickerOptions(options)
    expect(filters).toEqual(['胸部', '背部', '肩部', '手臂', '腹部', '臀部', '腿部'])
    expect(items.map(({ value }) => value)).toEqual(options.map(({ id }) => id))
    const abs = items.filter(({ category }) => category === '腹部').map(({ value }) => value)
    for (const id of ['preset:dead-bug','preset:plank','preset:bird-dog','preset:core-training']) expect(abs).toContain(id)
  })

  it('无法安全归类的自定义动作仍留在全部选项里', () => {
    const result = movementPickerOptions([{ id: 'custom:test', name: '新动作' }])
    expect(result.items).toEqual([{ value: 'custom:test', label: '新动作', category: '' }])
    expect(result.filters).toEqual([])
  })
})
