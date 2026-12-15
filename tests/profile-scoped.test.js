import { describe, expect, it } from 'vitest'

import { scopedNext, scopedValue } from '../src/hooks/useProfileScoped.js'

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

describe('函数式更新', () => {
  it('连续函数式调用从上一帧的 state 读值，不会读到旧闭包里的旧值', () => {
    let state = { profileId: 'p1', value: 1 }
    state = scopedNext(state, 'p1', 0, (value) => value + 1)
    state = scopedNext(state, 'p1', 0, (value) => value + 1)
    state = scopedNext(state, 'p1', 0, (value) => value + 1)
    expect(state).toEqual({ profileId: 'p1', value: 4 })
  })

  it('换了训练人：函数式更新拿到的是初始值，上一个人的列表不会接着往下加', () => {
    const next = scopedNext({ profileId: 'p1', value: ['胸部'] }, 'p2', [], (value) => [...value, '腿部'])
    expect(next).toEqual({ profileId: 'p2', value: ['腿部'] })
  })

  it('直接给值时照原样写入，并记下是谁留下的', () => {
    expect(scopedNext({ profileId: 'p1', value: '胸部' }, 'p2', '', '背部')).toEqual({ profileId: 'p2', value: '背部' })
    expect(scopedNext({ profileId: 'p1', value: true }, 'p1', false, false)).toEqual({ profileId: 'p1', value: false })
  })
})
