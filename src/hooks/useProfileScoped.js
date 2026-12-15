import { useState } from 'react'

/** 状态里记着是谁留下的：换了训练人，旧值作废，回到 initial。纯函数，方便单测。 */
export const scopedValue = (state, profileId, initial) => (state.profileId === profileId ? state.value : initial)

/** 下一帧的状态：从 prev 读当前值再算，连续函数式调用不会读到旧闭包里的值。纯函数，方便单测。 */
export const scopedNext = (prev, profileId, initial, next) => ({
  profileId,
  value: typeof next === 'function' ? next(scopedValue(prev, profileId, initial)) : next,
})

/**
 * 跟着训练人走的状态：筛选、搜索词、选中项这类「上一个人留下的」东西，换人后自动回到初始值。
 * setter 和 useState 一样接受值或函数。
 */
export default function useProfileScoped(profileId, initial) {
  const [state, setState] = useState({ profileId, value: initial })
  const value = scopedValue(state, profileId, initial)
  const setValue = (next) => setState((prev) => scopedNext(prev, profileId, initial, next))
  return [value, setValue]
}
