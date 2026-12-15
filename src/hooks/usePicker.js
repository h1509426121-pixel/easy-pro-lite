import { useCallback, useEffect, useRef, useState } from 'react'

import { EXIT_MS } from './layerStack.js'

/** 选择器弹窗的开关：页面拿到全局 openPicker 就走弹层栈（返回键可关）；没有就退回本地状态，单测独立渲染也能用。 */
export function usePicker(openPicker) {
  const [config, setConfig] = useState(null)
  const [shown, setShown] = useState(false)
  const timer = useRef(0)

  const openLocal = useCallback((next) => {
    clearTimeout(timer.current)
    setConfig(next)
    setShown(true)
  }, [])

  // 关掉后配置再留 EXIT_MS：让弹层把退场动画播完再卸载，不瞬间闪没。
  const close = useCallback(() => {
    setShown(false)
    timer.current = setTimeout(() => setConfig(null), EXIT_MS)
  }, [])

  useEffect(() => () => clearTimeout(timer.current), [])

  return { open: openPicker || openLocal, close, current: openPicker ? null : config, isOpen: shown }
}
