import { useCallback, useEffect, useRef, useState } from 'react'

import { EXIT_MS, createLayerStack } from './layerStack.js'

/**
 * 弹层栈：系统返回键先关最上层；界面关空时消费掉守卫记录，历史里不留死记录。
 * 栈本身只创建一次（ref），界面只订阅它的快照。
 * 安卓壳下改由原生直接驱动：栈一变就 setCanCloseLayer，返回键交给 window.__easyProBack。
 */
export function useLayerStack() {
  const ref = useRef(null)
  const [openIds, setOpenIds] = useState([])
  // 刚关掉、还在播退场动画的层：多留 EXIT_MS 再卸载，弹层不再瞬间闪没。
  const [leaving, setLeaving] = useState([])
  const timers = useRef(new Map())
  const previous = useRef(openIds)
  const stack = () => {
    if (!ref.current) ref.current = createLayerStack(window.history, window.EasyProShell)
    return ref.current
  }

  // 渲染期派生：关掉的那一层在这一帧就进退场名单，父组件不会抢先把它卸载掉。
  if (previous.current !== openIds) {
    const before = previous.current
    previous.current = openIds
    const closed = before.filter((id) => !openIds.includes(id) && !leaving.includes(id))
    const reopened = leaving.filter((id) => openIds.includes(id))
    if (closed.length || reopened.length) setLeaving((current) => [...current.filter((id) => !reopened.includes(id)), ...closed])
  }

  useEffect(() => {
    for (const [id, timer] of timers.current) {
      if (leaving.includes(id)) continue
      clearTimeout(timer)
      timers.current.delete(id)
    }
    for (const id of leaving) {
      if (timers.current.has(id)) continue
      timers.current.set(
        id,
        setTimeout(() => {
          timers.current.delete(id)
          setLeaving((current) => current.filter((entry) => entry !== id))
        }, EXIT_MS),
      )
    }
  }, [leaving])

  useEffect(
    () => () => {
      timers.current.forEach((timer) => clearTimeout(timer))
      timers.current.clear()
    },
    [],
  )

  useEffect(() => {
    const controller = stack()
    const off = controller.subscribe(setOpenIds)
    // 壳环境：原生返回键直接调 window.__easyProBack，不听 popstate（没有守卫记录可退）。
    // 返回值告诉原生这次按压有没有被消费（关掉了最上层 = true），没消费原生就放行给系统。
    if (typeof window.EasyProShell?.setCanCloseLayer === 'function') {
      window.__easyProBack = () => controller.back()
      return () => {
        off()
        delete window.__easyProBack
      }
    }
    const onPop = () => controller.pop()
    window.addEventListener('popstate', onPop)
    return () => {
      off()
      window.removeEventListener('popstate', onPop)
    }
  }, [])

  // 订阅要等挂载后的 effect 才生效：首帧刚画完就点按钮时，栈已经变了但界面还没收到通知，
  // 所以这里顺手把快照同步进 state，弹层不会「点了没反应」。
  const open = useCallback((id,options) => {
    const controller = stack()
    controller.open(id,options)
    setOpenIds(controller.stack)
  }, [])
  const close = useCallback((id) => {
    const controller = stack()
    controller.close(id)
    setOpenIds(controller.stack)
  }, [])
  const replaceTail = useCallback((id, replacement) => {
    const controller = stack()
    const replaced = controller.replaceTail(id, replacement)
    if (replaced) setOpenIds(controller.stack)
    return replaced
  }, [])
  const registerBackGuard = useCallback((id, guard) => stack().registerBackGuard(id, guard), [])
  const isOpen = useCallback((id) => openIds.includes(id), [openIds])
  /** 渲染用的开关：关掉后还会多留一小会儿（退场动画），逻辑判断仍然只看 isOpen。 */
  const isMounted = useCallback((id) => openIds.includes(id) || leaving.includes(id), [openIds, leaving])

  return { open, close, replaceTail, isOpen, isMounted, registerBackGuard, anyOpen: openIds.length > 0, topId: openIds.at(-1) }
}
