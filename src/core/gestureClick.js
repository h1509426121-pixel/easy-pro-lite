// WebView 在 pointerup 后可能再补发 click，甚至命中已切换的页面或刚出现的弹层。
// 只有明确由指针手势消费的操作才启用；新的主指针按下立刻解除，键盘激活始终放行。
const guards = new WeakMap()

export function suppressGestureClick(event) {
  const doc = event.currentTarget?.ownerDocument
  if (!doc?.addEventListener) return
  let guard = guards.get(doc)
  if (!guard) {
    guard = { pending: false }
    guards.set(doc, guard)
    doc.addEventListener('pointerdown', (next) => {
      if (next.isPrimary !== false && (next.pointerType !== 'mouse' || next.button === 0)) guard.pending = false
    }, true)
    doc.addEventListener('click', (click) => {
      if (!guard.pending || click.detail === 0) return
      click.preventDefault()
      click.stopImmediatePropagation()
    }, true)
  }
  guard.pending = true
}
