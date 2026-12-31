import { useCallback, useEffect, useRef } from 'react'
import { suppressGestureClick } from '../core/gestureClick.js'

const EDGE = 24
const LOCK = 8
const RUBBER = 0.25
const FLING_MIN = 36
const FLING_SPEED = 0.3
const TURN_RATIO = 0.3

export const swipeTransitionMs = (speed) => Math.round(Math.max(180, Math.min(340, 340 - Math.max(0, speed - 0.15) * 180)))

// 控件、弹层编辑态与「已放大的地图」不参与切页。
const blocked = (target) =>
  Boolean(target?.closest?.('.chips, .cal, .chart, .map-buttons, input, textarea, button.step-btn, [data-editing="true"], .map-viewport[data-zoomed="true"]'))

/**
 * 横向轨道手势：跟手拖动、轻甩翻页、首末屏橡皮筋阻尼。
 * 前 8px 做轴向锁定（明确横向才切页）；屏幕左右 24px 内放行给系统侧滑返回。
 * 只有真实抬起（pointerup / touchend）才允许翻页：pointercancel 与冒泡的 lostpointercapture 只复位，
 * 绝不用取消事件的 clientX（常为 0）算方向，否则「右滑回退」会被误判成「左滑前进」。
 */
export function useSwipeTrack({ count, index, onIndex, locked, onProgress }) {
  const ref = useRef(null)
  const drag = useRef(null)
  // 只拦截上一轮横滑补发的 click；新的主指针按下立即解除，键盘激活也不拦。
  const suppressClick = useRef(Number.NEGATIVE_INFINITY)
  const frame = useRef(0)
  const settleTimer = useRef(0)
  const pending = useRef('')
  const latest = useRef({ index, onIndex, locked, onProgress })
  latest.current = { index, onIndex, locked, onProgress }

  const clearSettleTimer = useCallback(() => {
    if (settleTimer.current) {
      clearTimeout(settleTimer.current)
      settleTimer.current = 0
    }
  }, [])

  const reset = useCallback((targetIndex = latest.current.index) => {
    const node = ref.current
    drag.current = null
    if (frame.current) {
      cancelAnimationFrame(frame.current)
      frame.current = 0
    }
    if (!node) return
    node.classList.remove('is-dragging')
    node.style.transform = ''
    latest.current.onProgress?.(targetIndex, false)
  }, [])

  const onPointerDown = useCallback((event) => {
    clearSettleTimer()
    ref.current?.style.removeProperty?.('--track-ms')
    // 新的一次真实按压（即使落在控件或边缘）已经不是上一轮横滑的补发 click。
    if (event.isPrimary !== false && (event.pointerType !== 'mouse' || event.button === 0)) {
      suppressClick.current = Number.NEGATIVE_INFINITY
    }
    if (!ref.current || latest.current.locked) return
    // 第二根手指落下（捏合缩放）时立刻放弃切页，把手势让给地图。
    if (event.pointerType === 'touch' && event.isPrimary === false) {
      reset()
      return
    }
    // 上一次手势若没收到抬起（被系统抢断），先清掉，别让轨道永久失去响应。
    if (drag.current) reset()
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (event.clientX < EDGE || event.clientX > window.innerWidth - EDGE) return
    if (blocked(event.target)) return
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, t: performance.now(), axis: null }
  }, [clearSettleTimer, reset])

  const onPointerMove = useCallback((event) => {
    const state = drag.current
    const node = ref.current
    if (!state || !node || event.pointerId !== state.id) return
    if (event.pointerType === 'touch' && event.isPrimary === false) return
    const dx = event.clientX - state.x
    const dy = event.clientY - state.y
    state.lastX = event.clientX
    if (state.axis === null) {
      if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) return
      const verticalFirst = Math.abs(dy) >= LOCK && Math.abs(dy) >= Math.abs(dx) * 0.8
      const clearlyHorizontal = Math.abs(dx) > Math.abs(dy) * 1.1
      state.axis = clearlyHorizontal && !verticalFirst ? 'x' : 'y'
      if (state.axis !== 'x') {
        drag.current = null
        return
      }
      node.classList.add('is-dragging')
    }
    const base = latest.current.index
    const atEdge = (base === 0 && dx > 0) || (base === count - 1 && dx < 0)
    // 跟手只写轨道自己的合成层（rAF 合帧、translate3d），页面其余部分不跟着重绘。
    const offset = atEdge ? dx * RUBBER : dx
    pending.current = { transform: `translate3d(calc(${base * -25}% + ${offset}px), 0, 0)`, progress: base - offset / Math.max(1, node.clientWidth / count) }
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const current = ref.current
      if (current) {
        current.style.transform = pending.current.transform
        latest.current.onProgress?.(pending.current.progress, true)
      }
    })
  }, [count])

  // 真实抬起：用最后记录的真实坐标判断翻页。
  const onPointerUp = useCallback((event) => {
    const state = drag.current
    const node = ref.current
    if (!state || !node || event.pointerId !== state.id) return
    const dx = state.lastX - state.x
    const speed = Math.abs(dx) / Math.max(1, performance.now() - state.t)
    const horizontal = state.axis === 'x'
    // 轨道跟手移动，抬手时手指仍停在起手那个按钮上，浏览器会补发 click；横滑后一律吞掉，别把按钮点开。
    if (horizontal) {
      suppressClick.current = performance.now()
      suppressGestureClick(event)
      const ms = swipeTransitionMs(speed)
      node.style.setProperty?.('--track-ms', `${ms}ms`)
      clearSettleTimer()
      settleTimer.current = setTimeout(() => {
        settleTimer.current = 0
        ref.current?.style.removeProperty?.('--track-ms')
      }, ms + 40)
    }
    const turn = horizontal && (Math.abs(dx) >= (node.clientWidth / count) * TURN_RATIO || (Math.abs(dx) >= FLING_MIN && speed >= FLING_SPEED))
    const next = turn ? latest.current.index + (dx < 0 ? 1 : -1) : -1
    const page = next >= 0 && next < count ? next : -1
    // 翻页时先把目标页写进 --screen，再清掉跟手的内联 transform：轨道直接从松手位置滑到下一页，没有反向回抽的一帧。
    // 可选链兼容单测里的 mock style: {}；取消 / 捕获丢失路径不写 --screen，只复位。
    if (page >= 0) node.style.setProperty?.('--screen', String(page))
    reset(page >= 0 ? page : latest.current.index)
    if (page >= 0) latest.current.onIndex(page)
  }, [clearSettleTimer, count, reset])

  // 取消一律复位，不翻页。
  const onPointerCancel = useCallback((event) => {
    if (drag.current && event.pointerId === drag.current.id) {
      clearSettleTimer()
      ref.current?.style.removeProperty?.('--track-ms')
      reset()
    }
  }, [clearSettleTimer, reset])

  // 子元素（如地图画布）冒泡上来的捕获丢失不算数，只复位不翻页。
  const onLostPointerCapture = useCallback((event) => {
    if (event.target !== event.currentTarget) return
    if (drag.current && event.pointerId === drag.current.id) {
      clearSettleTimer()
      ref.current?.style.removeProperty?.('--track-ms')
      reset()
    }
  }, [clearSettleTimer, reset])

  // 横向锁定后用非被动 touchmove 稳住跟手拖动，避免 WebView 抢断成滚动。
  useEffect(() => {
    const node = ref.current
    if (!node) return undefined
    const onTouchMove = (event) => {
      if (drag.current?.axis === 'x' && event.cancelable) event.preventDefault()
    }
    node.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      clearSettleTimer()
      node.removeEventListener('touchmove', onTouchMove)
    }
  }, [clearSettleTimer])

  const onClickCapture = useCallback((event) => {
    if (event.detail !== 0 && performance.now() - suppressClick.current < 400) {
      event.preventDefault()
      event.stopPropagation()
      suppressClick.current = Number.NEGATIVE_INFINITY
    }
  }, [])

  return { ref, handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture, onClickCapture } }
}
