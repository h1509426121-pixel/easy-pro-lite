import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { EXIT_MS } from '../hooks/layerStack.js'
import { suppressGestureClick } from '../core/gestureClick.js'
import { useKeyboardInset } from '../hooks/useKeyboardInset.js'
import Icon from './Icon.jsx'

/** 拖过这么远就收；没拖够但甩得快（px/ms）也收。 */
const CLOSE_DISTANCE = 72
const FLING_MIN = 24
const FLING_SPEED = 0.5
const SPRING_MS = 280

/** 松手时收不收：拖过阈值，或者没拖够但甩得快。 */
export const sheetShade = (dy, height) => Math.max(0, 1 - dy / Math.max(1, height * 0.65))
export const shouldDismiss = (dy, ms) => dy >= CLOSE_DISTANCE || (dy >= FLING_MIN && dy / Math.max(1, ms) >= FLING_SPEED)

/**
 * 下拉手势能不能从这次按下起手：小横条与整条标题栏都可以（单手更好够）；
 * 标题栏里的按钮（关闭叉号、返回键）照常点，弹层正文照常上下滚。
 */
export const canGrabFrom = (target) =>
  Boolean(target?.closest?.('.sheet-grabber, .sheet-head')) && !target?.closest?.('button, a, input, textarea, select, [role="button"]')

// 弹层挂到 body：`.app` 是 overflow: hidden，带 transform 的轨道也会把 position: fixed 甩出视口。
// 服务端渲染（单测）没有 document，直接内联渲染。
const portal = (content) => (typeof document === 'undefined' ? content : createPortal(content, document.body))

// Portals sit beside (not inside) the app. Only the visually topmost active
// portal owns input; lower portals and the app are inert until it leaves.
const stacks = new WeakMap()
const focusables = (node) => [...node.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex], [contenteditable="true"]')]
  .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert], [hidden]') && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
const focus = (el) => el?.focus({ preventScroll: true })

function useModalFocus(ref, active, dismiss) {
  const latest = useRef(dismiss)
  useLayoutEffect(() => { latest.current = dismiss }, [dismiss])
  useLayoutEffect(() => {
    const el = ref.current
    if (!active || !el) return
    const doc = el.ownerDocument
    let state = stacks.get(doc)
    if (!state) {
      const root = doc.getElementById('root')
      state = { layers: [], root, wasInert: root?.hasAttribute('inert') }
      stacks.set(doc, state)
    }
    const trigger = doc.activeElement
    const backdrop = el.parentElement
    const frame = { el, backdrop, wasInert: backdrop.hasAttribute('inert'), hidden: backdrop.getAttribute('aria-hidden'), trigger }
    const conceal = (layer, covered) => {
      layer.backdrop.toggleAttribute('inert', covered || layer.wasInert)
      if (covered || layer.hidden !== null) layer.backdrop.setAttribute('aria-hidden', covered ? 'true' : layer.hidden)
      else layer.backdrop.removeAttribute('aria-hidden')
    }
    state.layers.push(frame)
    const top = () => state.layers.at(-1)
    const apply = () => {
      state.root?.toggleAttribute('inert', Boolean(top()) || state.wasInert)
      // Match CSS stacking (sibling document order), including a layer reopened
      // during its exit animation rather than newly appended to the body.
      state.layers.sort((a, b) => a.el.compareDocumentPosition(b.el) & 4 ? -1 : 1)
      state.layers.forEach(layer => conceal(layer, layer !== top()))
    }
    apply()
    if (frame === top()) focus(el) // don't summon a mobile keyboard on entry
    const key = e => {
      if (top() !== frame || e.defaultPrevented || e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        latest.current()
      } else if (e.key === 'Tab') {
        const choices = focusables(el)
        const target = doc.activeElement
        const index = choices.indexOf(target)
        if (!choices.length || index < 0 || (e.shiftKey ? index === 0 : index === choices.length - 1)) {
          e.preventDefault()
          focus(choices[e.shiftKey ? choices.length - 1 : 0] || el)
        }
      }
    }
    const contain = e => { if (top() === frame && !el.contains(e.target)) focus(el) }
    doc.addEventListener('keydown', key)
    doc.addEventListener('focusin', contain)
    return () => {
      const owned = frame === top()
      doc.removeEventListener('keydown', key)
      doc.removeEventListener('focusin', contain)
      // If a parent closes before its child, let that child restore the original trigger.
      for (const item of state.layers) if (el.contains(item.trigger)) item.trigger = frame.trigger
      state.layers = state.layers.filter(item => item !== frame)
      conceal(frame, false)
      apply()
      if (!top()) stacks.delete(doc)
      if (owned) {
        const target = frame.trigger
        if (target?.isConnected && !target.closest('[inert]') && (!top() || top().el.contains(target))) focus(target)
        else if (top()) focus(top().el)
      }
    }
  }, [ref, active])
}

/**
 * 退场：传了 open（受控）就跟着 open 走——关掉的那一帧先播动画，父层留够 EXIT_MS 再卸载；
 * 没传 open（不受控）就自己播完退场动画再 onClose。
 */
function useLeaving(open, onClose, beforeDismiss) {
  const controlled = open !== undefined
  const [leaving, setLeaving] = useState(false)
  const wasOpen = useRef(controlled ? open : true)
  const closing = useRef(false)
  const timer = useRef(0)

  // 渲染期派生：open 变 false 的这一帧就带上退场类——等 effect 的话会先渲染成 null 再挂回来，白闪一下。
  if (controlled && wasOpen.current !== open) {
    wasOpen.current = open
    closing.current = !open
    setLeaving(!open)
  }

  useEffect(() => () => clearTimeout(timer.current), [])

  const dismiss = useCallback(() => {
    if (closing.current) return false
    if (beforeDismiss?.() === false) return false
    closing.current = true
    if (controlled) {
      onClose?.()
      return true
    }
    setLeaving(true)
    timer.current = setTimeout(() => {
      closing.current = false
      setLeaving(false)
      onClose?.()
    }, EXIT_MS)
    return true
  }, [controlled, onClose, beforeDismiss])

  return [leaving, dismiss]
}

/** 点空白关闭：按下和抬起都落在遮罩自己身上才算数——在弹层里按住拖到遮罩上再松手不关。 */
function useBackdrop(dismiss) {
  const started = useRef(false)
  return {
    onPointerDown: (event) => {
      started.current = event.target === event.currentTarget
    },
    onPointerCancel: () => { started.current = false },
    onClick: (event) => {
      const hit = started.current && event.target === event.currentTarget
      started.current = false
      if (hit) dismiss()
    },
  }
}

/**
 * 统一底部弹层：挂到 body、点遮罩关闭、顶部小横条下拉跟手收起、关闭先播退场动画。
 * open 不传就是「一直开着」，关闭时自己播完动画再 onClose。
 */
export function Sheet({ open, onClose, beforeDismiss, label, className, children, onClickCapture }) {
  const inset = useKeyboardInset()
  const [leaving, dismiss] = useLeaving(open, onClose, beforeDismiss)
  // 进场动画只播一次：拖动或退场之后不再重新触发，否则会从屏幕外再滑进来一次。
  const [entering, setEntering] = useState(true)
  const [dragging, setDragging] = useState(false)
  const node = useRef(null)
  useModalFocus(node, open !== false && !leaving, dismiss)
  const drag = useRef(null)
  const frame = useRef(0)
  const backdrop = useBackdrop(dismiss)

  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  // 退场结束（不受控时父层未必卸载）把跟手位移归零，别把弹层停在松手的位置。
  useEffect(() => {
    if (!leaving) {
      node.current?.style.setProperty('--drag', '0px')
      node.current?.parentElement?.style.removeProperty('--drag-opacity')
    }
  }, [leaving])

  const grab = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (drag.current || (event.pointerType === 'touch' && event.isPrimary === false)) return
    if (!canGrabFrom(event.target)) return
    const element = node.current
    if (!element) return
    drag.current = { id: event.pointerId, y: event.clientY, t: performance.now(), dy: 0, moved: false }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    element.style.transition = ''
    element.parentElement?.classList.add('has-gesture', 'is-following')
    setDragging(true)
    setEntering(false)
  }

  // 跟手只写 CSS 变量（rAF 合帧），整个弹层不重渲染。
  const move = (event) => {
    const state = drag.current
    if (!state || event.pointerId !== state.id) return
    state.dy = Math.max(0, event.clientY - state.y)
    if (Math.abs(event.clientY - state.y) >= 8) state.moved = true
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const current = drag.current
      if (current && node.current) {
        node.current.style.setProperty('--drag', `${current.dy}px`)
        node.current.parentElement?.style.setProperty('--drag-opacity', `${sheetShade(current.dy, node.current.offsetHeight) * 100}%`)
      }
    })
  }

  const release = (event, cancelled = false) => {
    const state = drag.current
    if (!state || event.pointerId !== state.id) return
    drag.current = null
    cancelAnimationFrame(frame.current)
    frame.current = 0
    const element = node.current
    setDragging(false)
    if (!element) return
    if (state.moved) suppressGestureClick(event)
    element.parentElement?.classList.remove('is-following')
    // 收：位移留在 --drag 上，退场动画从松手的位置接着往下滑。
    if (!cancelled && shouldDismiss(state.dy, performance.now() - state.t)) {
      element.style.setProperty('--drag', `${state.dy}px`)
      element.parentElement?.style.setProperty('--drag-opacity', `${sheetShade(state.dy, element.offsetHeight) * 100}%`)
      if (dismiss()) return
      // 未保存草稿拒绝收起时，跟手回弹到原位，让确认操作可达。
    }
    element.style.transition = `transform ${SPRING_MS}ms cubic-bezier(0.32, 0.72, 0, 1)`
    element.style.setProperty('--drag', '0px')
    element.parentElement?.style.setProperty('--drag-opacity', '100%')
    setTimeout(() => {
      if (node.current === element) element.style.transition = ''
    }, SPRING_MS + 40)
  }

  const classes = ['sheet', entering ? 'is-entering' : '', dragging ? 'is-dragging' : '', leaving ? 'is-leaving' : '', className || ''].filter(Boolean).join(' ')
  const content = (
    <div className={leaving ? 'sheet-backdrop is-leaving' : 'sheet-backdrop'} {...backdrop}>
      <section
        ref={node}
        className={classes}
        style={{ '--kb': `${inset}px` }}
        role="dialog"
        tabIndex={-1}
        inert={leaving}
        aria-hidden={leaving || undefined}
        aria-modal="true"
        aria-label={label}
        onClickCapture={onClickCapture}
        onAnimationEnd={(event) => event.target === event.currentTarget && setEntering(false)}
        onPointerDown={grab}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={(event) => release(event, true)}
        onLostPointerCapture={(event) => release(event, true)}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        {children}
      </section>
    </div>
  )
  if (open === false && !leaving) return null
  return portal(content)
}

/** 统一右侧抽屉：挂到 body、点遮罩关闭、关闭先播退场动画；open 的用法与 Sheet 一致。 */
export function Drawer({ open, onClose, label, children, beforeDismiss }) {
  const [leaving, dismiss] = useLeaving(open, onClose, beforeDismiss)
  const node = useRef(null)
  useModalFocus(node, open !== false && !leaving, dismiss)
  const [entering, setEntering] = useState(true)
  const backdrop = useBackdrop(dismiss)

  const className = ['drawer', entering ? 'is-entering' : '', leaving ? 'is-leaving' : ''].filter(Boolean).join(' ')
  const content = (
    <div className={leaving ? 'drawer-backdrop is-leaving' : 'drawer-backdrop'} {...backdrop}>
      <aside
        ref={node}
        className={className}
        role="dialog"
        tabIndex={-1}
        inert={leaving}
        aria-hidden={leaving || undefined}
        aria-modal="true"
        aria-label={label}
        onAnimationEnd={(event) => event.target === event.currentTarget && setEntering(false)}
      >
        {children}
      </aside>
    </div>
  )
  if (open === false && !leaving) return null
  return portal(content)
}

/** 编辑目标已被删除或不属于当前训练人：保留弹层关闭能力，但不再呈现可提交的表单。 */
export function UnavailableRecordSheet({ open, onClose }) {
  return (
    <Sheet open={open} onClose={onClose} label="记录不可用">
      <header className="sheet-head"><h2 className="t-head">记录不可用</h2><button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button></header>
      <div className="sheet-body"><p className="t-sub" role="status">该记录已删除或不属于当前训练人，请关闭后重新选择。</p></div>
      <footer className="sheet-foot"><button type="button" className="btn btn-primary" onClick={onClose}>关闭</button></footer>
    </Sheet>
  )
}
