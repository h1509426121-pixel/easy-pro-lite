import { useCallback, useRef } from 'react'

const EDGE = 24
const LOCK = 10
const RUBBER = 0.25
const FLING_MIN = 36
const FLING_SPEED = 0.3
const TURN_RATIO = 0.3

// 控件、弹层编辑态与「已放大的地图」不参与切页。
const blocked = (target) =>
  Boolean(target?.closest?.('.chips, input, textarea, button.step-btn, [data-editing="true"], .map-viewport[data-zoomed="true"]'))

/**
 * 横向轨道手势：跟手拖动、轻甩翻页、首末屏橡皮筋阻尼。
 * 前 10px 做轴向锁定（明确横向才切页）；屏幕左右 24px 内放行给系统侧滑返回。
 */
export function useSwipeTrack({ count, index, onIndex, locked }) {
  const ref = useRef(null)
  const drag = useRef(null)
  const latest = useRef({ index, onIndex, locked })
  latest.current = { index, onIndex, locked }

  const onPointerDown = useCallback((event) => {
    if (!ref.current || latest.current.locked || drag.current) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (event.clientX < EDGE || event.clientX > window.innerWidth - EDGE) return
    if (blocked(event.target)) return
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, t: performance.now(), axis: null }
  }, [])

  const onPointerMove = useCallback((event) => {
    const state = drag.current
    const node = ref.current
    if (!state || !node || event.pointerId !== state.id) return
    const dx = event.clientX - state.x
    const dy = event.clientY - state.y
    if (state.axis === null) {
      if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) return
      const verticalFirst = Math.abs(dy) >= LOCK && Math.abs(dy) >= Math.abs(dx) * 0.8
      const clearlyHorizontal = Math.abs(dx) > Math.abs(dy) * 1.3
      state.axis = clearlyHorizontal && !verticalFirst ? 'x' : 'y'
      if (state.axis !== 'x') {
        drag.current = null
        return
      }
      node.classList.add('is-dragging')
      node.setPointerCapture?.(event.pointerId)
    }
    const base = latest.current.index
    const atEdge = (base === 0 && dx > 0) || (base === count - 1 && dx < 0)
    node.style.transform = `translateX(calc(${base * -25}% + ${atEdge ? dx * RUBBER : dx}px))`
  }, [count])

  const finish = useCallback((event) => {
    const state = drag.current
    const node = ref.current
    drag.current = null
    if (!state || !node || event.pointerId !== state.id) return
    node.classList.remove('is-dragging')
    node.style.transform = ''
    if (state.axis !== 'x') return
    const dx = event.clientX - state.x
    const speed = Math.abs(dx) / Math.max(1, performance.now() - state.t)
    const turn = Math.abs(dx) >= (node.clientWidth / count) * TURN_RATIO || (Math.abs(dx) >= FLING_MIN && speed >= FLING_SPEED)
    if (!turn) return
    const next = latest.current.index + (dx < 0 ? 1 : -1)
    if (next >= 0 && next < count) latest.current.onIndex(next)
  }, [count])

  return { ref, handlers: { onPointerDown, onPointerMove, onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish } }
}
