import { useEffect, useRef } from 'react'
import { stepHoldMoved } from '../core/interaction.js'
import { suppressGestureClick } from '../core/gestureClick.js'

export const skipClickAfterHold = (endedAt, now) => endedAt > 0 && now - endedAt < 400
/** 连发仍每次只走一步，速度逐渐提升而不是突然放大步长。 */
export const stepRepeatDelay = (elapsed) => elapsed < 550 ? 150 : elapsed < 1400 ? 105 : 90

export function useStepHold(enabled = true, scope = '') {
  const hold = useRef(null)
  const holdEnd = useRef(0)
  const stop = (cancelTap = false, id = undefined, event = null) => {
    const state = hold.current
    if (!state || (id !== undefined && state.id !== id)) return
    clearTimeout(state.timer)
    hold.current = null
    if (state.repeated || cancelTap) {
      holdEnd.current = performance.now()
      if (event) suppressGestureClick(event)
    }
  }
  const start = (event, tick) => {
    if (event.isPrimary === false) { stop(true, undefined, event); return }
    if (!enabled || (event.pointerType === 'mouse' && event.button !== 0)) return
    stop()
    holdEnd.current = 0
    const state = { target: event.currentTarget, id: event.pointerId, x: event.clientX, y: event.clientY, timer: 0, repeated: false, started: 0 }
    const repeat = () => {
      if (hold.current !== state) return
      if (state.target?.disabled || state.target?.isConnected === false) { stop(true); return }
      state.repeated = true
      tick()
      state.timer = setTimeout(repeat, stepRepeatDelay(performance.now() - state.started))
    }
    hold.current = state
    state.timer = setTimeout(() => { state.started = performance.now(); repeat() }, 450)
  }
  useEffect(() => {
    const cancel = () => stop(true)
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', cancel)
    return () => { window.removeEventListener('blur', cancel); document.removeEventListener('visibilitychange', cancel); stop(true) }
  }, [enabled, scope])
  return (tick) => ({
    onPointerDown: event => start(event, tick),
    onPointerMove: event => {
      const state = hold.current
      if (state?.id === event.pointerId && stepHoldMoved(state, event, event.currentTarget.getBoundingClientRect())) stop(true, event.pointerId, event)
    },
    onPointerUp: event => stop(false, event.pointerId, event),
    onPointerLeave: event => stop(true, event.pointerId, event),
    onPointerCancel: event => stop(true, event.pointerId, event),
    onLostPointerCapture: event => stop(true, event.pointerId, event),
    onContextMenu: event => event.preventDefault(),
    onClick: event => {
      if (!enabled) return
      if (event.detail !== 0 && skipClickAfterHold(holdEnd.current, performance.now())) { holdEnd.current = 0; return }
      tick()
    },
  })
}
