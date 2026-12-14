import { useCallback, useState } from 'react'

/** 选择器弹窗的开关：页面拿到全局 openPicker 就走弹层栈（返回键可关）；没有就退回本地状态，单测独立渲染也能用。 */
export function usePicker(openPicker) {
  const [local, setLocal] = useState(null)
  const open = useCallback((config) => (openPicker ? openPicker(config) : setLocal(config)), [openPicker])
  const close = useCallback(() => setLocal(null), [])
  return { open, close, current: openPicker ? null : local }
}
