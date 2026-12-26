// 触屏可能隐式捕获指针，移动出按钮并不一定触发 pointerleave。
export function stepHoldMoved(start, event, bounds) {
  const { clientX: x, clientY: y } = event
  return Math.hypot(x - start.x, y - start.y) > 10 ||
    x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom
}
