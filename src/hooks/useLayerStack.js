import { useCallback, useEffect, useRef, useState } from 'react'

import { createLayerStack } from './layerStack.js'

/**
 * 弹层栈：系统返回键先关最上层；界面关空时消费掉守卫记录，历史里不留死记录。
 * 栈本身只创建一次（ref），界面只订阅它的快照。
 */
export function useLayerStack() {
  const ref = useRef(null)
  const [openIds, setOpenIds] = useState([])
  const stack = () => {
    if (!ref.current) ref.current = createLayerStack(window.history)
    return ref.current
  }

  useEffect(() => {
    const controller = stack()
    const off = controller.subscribe(setOpenIds)
    const onPop = () => controller.pop()
    window.addEventListener('popstate', onPop)
    return () => {
      off()
      window.removeEventListener('popstate', onPop)
    }
  }, [])

  const open = useCallback((id) => stack().open(id), [])
  const close = useCallback((id) => stack().close(id), [])
  const isOpen = useCallback((id) => openIds.includes(id), [openIds])

  return { open, close, isOpen, anyOpen: openIds.length > 0 }
}
