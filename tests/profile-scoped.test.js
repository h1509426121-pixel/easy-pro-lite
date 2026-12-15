import { describe, expect, it } from 'vitest'

import { scopedValue } from '../src/hooks/useProfileScoped.js'

describe('跟着训练人走的状态', () => {
  it('同一个人：保留选中的值', () => {
    expect(scopedValue({ profileId: 'p1', value: '胸部' }, 'p1', '')).toBe('胸部')
    expect(scopedValue({ profileId: 'p1', value: 'eq-10' }, 'p1', '')).toBe('eq-10')
  })

  it('换了训练人：回到初始值，上一个人留下的筛选、搜索词、选中项都不带过去', () => {
    expect(scopedValue({ profileId: 'p1', value: '胸部' }, 'p2', '')).toBe('')
    expect(scopedValue({ profileId: 'p1', value: '推胸' }, 'p2', '')).toBe('')
    expect(scopedValue({ profileId: 'p1', value: 'eq-10' }, 'p2', '')).toBe('')
  })

  it('数据页「展开全部进步」：换了训练人回到收起，不把上一个人摊开的列表原样带过去', () => {
    expect(scopedValue({ profileId: 'p1', value: true }, 'p1', false)).toBe(true)
    expect(scopedValue({ profileId: 'p1', value: true }, 'p2', false)).toBe(false)
  })

  it('今日页的日期选择框：换了训练人回到收起，不把上一个人翻开的输入框挂到下一个人面前', () => {
    expect(scopedValue({ profileId: 'p1', value: true }, 'p1', false)).toBe(true)
    expect(scopedValue({ profileId: 'p1', value: true }, 'p2', false)).toBe(false)
  })
})
