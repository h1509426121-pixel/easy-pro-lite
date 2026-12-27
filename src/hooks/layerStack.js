// 弹层栈与系统返回键的纯逻辑（不依赖 React，history / 壳桥接由调用方注入，方便单测）。
//
// 浏览器 / PWA：栈里有弹层时，history 里恰好只有一条「守卫记录」。
// - 从没有弹层到有弹层：pushState 占一条；
// - 系统返回键（popstate）：关掉最上层，栈里还有弹层就再补一条；
// - 界面把栈关空：用 history.back() 消费掉这一条。
//
// 安卓壳（检测到 shell.setCanCloseLayer）：不碰 history —— 快速连按时 history.back() 会和
// 浏览器自己的前进后退队列打架，Chromium 还会跳过脚本 pushState 的记录，返回键时灵时不灵。
// 改为栈每次变化都同步告诉原生「现在有没有弹层可关」，原生把返回键直接交给 window.__easyProBack。

/** 退场动画时长（ms）：弹层关掉后多留这么久，让下滑 / 滑出动画播完再卸载。 */
export const EXIT_MS = 190

export function createLayerStack(history, shell = null) {
  const native = typeof shell?.setCanCloseLayer === 'function'
  let stack = []
  let pending = 0
  let queued = false
  const listeners = new Set()
  const backGuards = new Map()
  const canGoBack = () => backGuards.get(stack.at(-1))?.() !== false
  const push = () => history.pushState({ easyProLayer: stack[stack.length - 1] || '' }, '')
  // 栈每次变化都同步通知原生：有弹层才拦返回键，栈空了就放行（否则会卡死在壳里退不出去）。
  const emit = () => {
    if (native) shell.setCanCloseLayer(stack.length > 0)
    listeners.forEach((listener) => listener([...stack]))
  }

  return {
    get stack() {
      return [...stack]
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    registerBackGuard(id, guard) {
      backGuards.set(id, guard)
      return () => { if (backGuards.get(id) === guard) backGuards.delete(id) }
    },
    open(id, {reuseGuard=false}={}) {
      if (stack.includes(id)) return
      // 只有「从空到有」才占记录；主动返回还没落地时排队，等 popstate 落地再补。
      if (!native && stack.length === 0) {
        if (pending > 0) queued = true
        else if(reuseGuard&&history.state?.easyProLayer)history.replaceState({easyProLayer:id},'')
        else push()
      }
      stack = [...stack, id]
      emit()
    },
    /** Move from one nonempty stack tail to another without a transient empty
     * stack or a browser history.back(). Useful for view transitions with a
     * draft that is replacing, not dismissing, its current modal stack. */
    replaceTail(id, replacement) {
      const index = stack.lastIndexOf(id)
      if (index < 0 || !replacement.length) return false
      const next = [...stack.slice(0, index), ...replacement]
      if (new Set(next).size !== next.length) return false
      stack = next
      emit()
      return true
    },
    close(id) {
      const index = stack.lastIndexOf(id)
      if (index < 0) return
      stack = stack.slice(0, index)
      emit()
      if (native || stack.length) return
      queued = false
      if (pending > 0) return
      pending = 1
      history.back()
    },
    /** popstate：系统返回键，或界面 close 触发的 history.back() 落地。只在浏览器 / PWA 下用。 */
    pop() {
      if (pending > 0) {
        pending -= 1
      } else {
        // 浏览器已退出守卫记录：尚未保存时保留当前编辑层，并补回那一条记录。
        if (stack.length && canGoBack()) {
          stack = stack.slice(0, -1)
          emit()
        }
        if (stack.length) push()
      }
      if (queued && pending === 0) {
        queued = false
        push()
      }
    },
    /** 安卓壳的系统返回键（window.__easyProBack）：同步关掉最上层并返回 true（这次按压被消费）；栈已经空了就把拦截关掉并返回 false。 */
    back() {
      if (!stack.length) {
        shell?.setCanCloseLayer?.(false)
        return false
      }
      // 拒绝关闭也是消费本次返回键，不能让原生退回桌面。
      if (!canGoBack()) return true
      stack = stack.slice(0, -1)
      emit()
      return true
    },
  }
}
