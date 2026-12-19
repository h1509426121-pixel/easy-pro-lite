// 交互区域独立：卡片空白处可以长按，内部真实控件只响应自己的操作。
export const canHoldHeader = (target) => !target?.closest?.('button, a, input, textarea, select, summary, [role="button"], [contenteditable="true"]')

// 触屏可能隐式捕获指针，移动出按钮并不一定触发 pointerleave。
export function stepHoldMoved(start, event, bounds) {
  const { clientX: x, clientY: y } = event
  return Math.hypot(x - start.x, y - start.y) > 10 ||
    x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom
}
