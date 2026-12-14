// 弹层栈与系统返回键的纯逻辑（不依赖 React，history 由调用方注入，方便单测）。
//
// 规则：栈里有弹层时，history 里恰好只有一条「守卫记录」。
// - 从没有弹层到有弹层：pushState 占一条；
// - 系统返回键（popstate）：关掉最上层，栈里还有弹层就再补一条；
// - 界面把栈关空：用 history.back() 消费掉这一条。
// 这样无论连开几层、怎么开关，历史里都不会留下「按了没反应」的死记录。
export function createLayerStack(history) {
  let stack = []
  let pending = 0
  let queued = false
  const listeners = new Set()
  const emit = () => listeners.forEach((listener) => listener([...stack]))
  const push = () => history.pushState({ easyProLayer: stack[stack.length - 1] || '' }, '')

  return {
    get stack() {
      return [...stack]
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    open(id) {
      if (stack.includes(id)) return
      // 只有「从空到有」才占记录；主动返回还没落地时排队，等 popstate 落地再补。
      if (stack.length === 0) {
        if (pending > 0) queued = true
        else push()
      }
      stack = [...stack, id]
      emit()
    },
    close(id) {
      const index = stack.lastIndexOf(id)
      if (index < 0) return
      stack = stack.slice(0, index)
      emit()
      if (stack.length) return
      queued = false
      if (pending > 0) return
      pending = 1
      history.back()
    },
    /** popstate：系统返回键，或界面 close 触发的 history.back() 落地。 */
    pop() {
      if (pending > 0) {
        pending -= 1
      } else {
        stack = stack.slice(0, -1)
        emit()
        if (stack.length) push()
      }
      if (queued && pending === 0) {
        queued = false
        push()
      }
    },
  }
}
