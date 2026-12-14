import { useCallback, useEffect, useRef, useState } from 'react'

// 弹层栈与系统返回键：
// - 只要有弹层开着，就多占一条 history 记录；系统返回键（popstate）关掉最上层。
// - 界面主动关掉最后一层时用 history.back() 消费掉这条记录；只关上层时不动 history。
// - 主动返回还没落地时又开了新层，pushState 排队等 popstate 落地后再执行，避免记录错位。
export function useLayerStack() {
  const stack = useRef([])
  const pending = useRef(0)
  const queued = useRef(false)
  const [openIds, setOpenIds] = useState([])

  const push = () => window.history.pushState({ easyProLayer: stack.current[stack.current.length - 1] || '' }, '')

  useEffect(() => {
    const onPop = () => {
      if (pending.current > 0) {
        pending.current -= 1
      } else {
        stack.current.pop()
        setOpenIds([...stack.current])
        if (stack.current.length) push()
      }
      if (queued.current && pending.current === 0) {
        queued.current = false
        push()
      }
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const open = useCallback((id) => {
    if (stack.current.includes(id)) return
    stack.current.push(id)
    if (pending.current > 0) queued.current = true
    else push()
    setOpenIds([...stack.current])
  }, [])

  const close = useCallback((id) => {
    const index = stack.current.lastIndexOf(id)
    if (index < 0) return
    stack.current = stack.current.slice(0, index)
    setOpenIds([...stack.current])
    if (stack.current.length) return
    queued.current = false
    if (pending.current > 0) return
    pending.current = 1
    window.history.back()
  }, [])

  const isOpen = useCallback((id) => openIds.includes(id), [openIds])

  return { open, close, isOpen, anyOpen: openIds.length > 0 }
}
