import { useLayoutEffect, useRef, useState } from 'react'

import { suppressGestureClick } from '../core/gestureClick.js'
import { chipCenter, chipPlacement, chipPlacement2D, chipRow, nearestChip, nearestChip2D, singlePartRow } from './chipRail.js'

// 多行胶囊位于确实能纵向滚动的正文时，滚动优先；正文没有溢出时保留二维拖选。
export const needsVerticalScroll = (multiline, scrollHeight, clientHeight) => multiline && scrollHeight > clientHeight + 1

const buttonsOf = (node) => Array.from(node?.querySelectorAll('button.chip') || [])
const boxesOf = (node) => buttonsOf(node).map((button, index) => ({
  index, x: button.offsetLeft, y: button.offsetTop, width: button.offsetWidth, height: button.offsetHeight,
}))

/** 全部选项都是可键盘操作的真实按钮。多行全区域二维跟手；单行保留纵向滚动；松手才提交选择。 */
export default function ChipGroup({ label, items, value, onPick, variant = 'wrap', scrollFirst = false }) {
  const track = useRef(null)
  const [autoOverflow, setAutoOverflow] = useState(false)
  const nativeScroll = scrollFirst === true || (scrollFirst === 'auto' && autoOverflow)
  const thumb = useRef(null)
  const gesture = useRef(null)
  const frame = useRef(0)
  const ignoreClick = useRef(false)
  // A parent render often constructs an equivalent items array. Only actual
  // geometry changes should trigger forced layout. ResizeObserver still
  // handles viewport/font changes.
  const geometryKey=JSON.stringify(items.map(item=>[item.value,item.label,item.shortLabel,Boolean(item.variantMenu)]))
  const latest = useRef({ items, value, onPick })
  latest.current = { items, value, onPick }

  const paint = (placement) => {
    const node = thumb.current
    if (!node) return
    node.style.opacity = placement ? '1' : '0'
    if (!placement) return
    // 独立动作块的浮片填满实际按钮；旧胶囊留白尺寸保持不变。
    const xPad = variant === 'tiles' ? 2 : 0
    const yPad = variant === 'tiles' ? 5 : 0
    node.style.width = `${placement.width + xPad * 2}px`
    node.style.height = `${placement.height + yPad * 2}px`
    node.style.transform = `translate3d(${placement.x - xPad}px, ${placement.y - yPad}px, 0)`
  }

  const clearPreview = () => {
    for (const button of buttonsOf(track.current)) delete button.dataset.preview
  }

  const sync = () => {
    const node = track.current
    if (!node?.clientWidth || gesture.current?.moving) return
    const rects = boxesOf(node)
    node.dataset.multiline = String(rects.some((rect) => Math.abs(rect.y - rects[0].y) >= 3))
    const index = latest.current.items.findIndex((item) => item.value === latest.current.value)
    paint(chipPlacement(rects[index]))
    node.dataset.sliderReady = 'true'
  }

  // 首帧、选项变更、展开长列表及旋转屏幕都按真实按钮尺寸落位；不由 JS 猜字体宽度。
  useLayoutEffect(sync, [geometryKey, value, variant])
  useLayoutEffect(() => {
    const node = track.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(sync)
    observer.observe(node)
    return () => observer.disconnect()
  }, [items.length, variant])
  useLayoutEffect(() => () => {
    if (frame.current) cancelAnimationFrame(frame.current)
  }, [])

  // 仅在显式开启 auto 的可滚动正文中动态判断（键盘、内容变长、小屏幕）。
  // 普通单行胶囊与不需要滚动的多行胶囊仍保持原来的手感。
  useLayoutEffect(() => {
    if (scrollFirst !== 'auto') return undefined
    const node = track.current
    const body = node?.closest('.sheet-body, .drawer-body, .eq-card-body, .panel')
    if (!node || !body) return undefined
    const measure = () => {
      const rects = boxesOf(node)
      const multiline = rects.some(rect => Math.abs(rect.y - rects[0].y) >= 3)
      setAutoOverflow(needsVerticalScroll(multiline, body.scrollHeight, body.clientHeight))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(body)
    observer.observe(node)
    for (const child of body.children) observer.observe(child)
    return () => observer.disconnect()
  }, [scrollFirst, items])

  const count = items.length
  if (!count) return null
  const columns = variant === 'parts'
    ? { '--chip-cols': singlePartRow(items) ? count : Math.min(count, 4), '--chip-wide-cols': count }
    : variant === 'metrics'
      ? { '--chip-cols': Math.min(count, 3), '--chip-wide-cols': count }
      : variant === 'segmented'
        ? { '--chip-cols': count }
        : undefined

  const onPointerDown = (event) => {
    if (event.isPrimary === false || (event.pointerType === 'mouse' && event.button !== 0)) return
    const node = track.current
    if (!node) return
    ignoreClick.current = false
    // 长列表让浏览器处理惯性滚动，禁用拖选，按钮仍支持点击和键盘。
    if (nativeScroll) return
    const rects = boxesOf(node)
    const bounds = node.getBoundingClientRect()
    const x = event.clientX - bounds.left
    const y = event.clientY - bounds.top
    const buttons = buttonsOf(node)
    const hit = buttons.indexOf(event.target?.closest?.('button.chip'))
    const startIndex = hit >= 0 ? hit : rects.reduce((best, rect) => {
      const distance = (box) => Math.hypot(chipCenter(box) - x, box.y + box.height / 2 - y)
      return distance(rect) < distance(best) ? rect : best
    }, rects[0])?.index
    const activeIndex = latest.current.items.findIndex((item) => item.value === latest.current.value)
    const row = chipRow(rects, startIndex)
    if (!row.length) return
    const grabbed = startIndex === activeIndex && activeIndex >= 0
    const multiline = rects.some((rect) => Math.abs(rect.y - rects[0].y) >= 3)
    gesture.current = {
      values: latest.current.items.map(item => item.value), id: event.pointerId, sx: event.clientX, sy: event.clientY, left: bounds.left, top: bounds.top, row, rects, multiline,
      offset: grabbed ? chipCenter(rects[activeIndex]) - x : 0,
      offsetY: grabbed ? rects[activeIndex].y + rects[activeIndex].height / 2 - y : 0,
      moving: false, preview: -1, x, y,
    }
    if (grabbed) node.dataset.pressed = 'true'
  }

  const follow = (state, x, y, settling = false) => {
    const center = x + state.offset
    const vertical = y + state.offsetY
    const index = state.multiline ? nearestChip2D(state.rects, center, vertical, state.preview, settling ? 0 : 3) : nearestChip(state.row, center, state.preview, settling ? 0 : 3)
    if (index < 0) return -1
    if (!settling && index !== state.preview) {
      clearPreview()
      const button = buttonsOf(track.current)[index]
      if (button) button.dataset.preview = 'true'
    }
    state.preview = index
    paint(state.multiline
      ? chipPlacement2D(state.rects[index], state.rects, settling ? undefined : center, settling ? undefined : vertical)
      : chipPlacement(state.rects[index], state.row, settling ? undefined : center))
    return index
  }

  const onPointerMove = (event) => {
    const state = gesture.current
    const node = track.current
    if (!state || !node || state.id !== event.pointerId) return
    const dx = event.clientX - state.sx
    const dy = event.clientY - state.sy
    if (!state.moving) {
      // 纵向手势不被筛选栏抢走，也不误触切换。
      if (!state.multiline && Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) {
        gesture.current = null
        delete node.dataset.pressed
        ignoreClick.current = true
        suppressGestureClick(event)
        return
      }
      if (state.multiline ? Math.hypot(dx, dy) < 6 : Math.abs(dx) < 6 || Math.abs(dx) <= Math.abs(dy)) return
      state.moving = true
      node.dataset.dragging = 'true'
      delete node.dataset.pressed
      try { node.setPointerCapture(event.pointerId) } catch { /* 已被系统取消的指针不抢回。 */ }
    }
    if (event.cancelable) event.preventDefault()
    event.stopPropagation()
    state.x = event.clientX - state.left
    state.y = event.clientY - state.top
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0
      if (gesture.current === state) follow(state, state.x, state.y)
    })
  }

  const finish = (event, cancelled = false) => {
    const state = gesture.current
    const node = track.current
    if (!state || !node || state.id !== event.pointerId) return
    gesture.current = null
    delete node.dataset.pressed
    if (frame.current) cancelAnimationFrame(frame.current)
    frame.current = 0
    if (!state.moving) {
      if (cancelled) ignoreClick.current = true
      return
    }
    ignoreClick.current = true
    suppressGestureClick(event)
    delete node.dataset.dragging
    clearPreview()
    event.stopPropagation()
    if (cancelled || nativeScroll || state.values.length !== latest.current.items.length || state.values.some((value, i) => value !== latest.current.items[i].value)) {
      sync()
      return
    }
    // 相邻项吸附到最近中心；滑回原选项不触发它的「再次点按清除」逻辑。
    const index = follow(state, event.clientX - state.left, event.clientY - state.top, true)
    const item = latest.current.items[index]
    if (item && item.value !== latest.current.value) latest.current.onPick(item.value)
    else sync()
  }

  return (
    <div className={`chips chips--${variant}`} role="group" aria-label={label} style={nativeScroll ? { ...columns, touchAction: 'pan-y' } : columns} ref={track}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={(event) => finish(event)} onPointerCancel={(event) => finish(event, true)}
      onLostPointerCapture={(event) => { if (event.target === event.currentTarget) finish(event, true) }}
      onPointerLeave={(event) => { if (!gesture.current?.moving) finish(event, true) }}
      onClickCapture={(event) => {
        if (ignoreClick.current && event.detail !== 0) {
          ignoreClick.current = false
          event.preventDefault()
          event.stopPropagation()
        }
      }}>
      {variant === 'tiles' && <div className="tile-backdrop" aria-hidden="true">{items.map(item => <span key={item.value} />)}</div>}
      <span className="choice-thumb" aria-hidden="true" ref={thumb} />
      {items.map((item) => {
        const active = item.value === value
        return (
          <button
            key={item.value}
            type="button"
            className={active ? 'chip is-active' : 'chip'}
            aria-label={item.label}
            aria-pressed={active}
            aria-description={active && item.variantMenu ? "再次点按选择动作变式" : undefined}
            style={nativeScroll ? { touchAction: 'pan-y' } : undefined}
            onClick={() => onPick(item.value)}
          >{item.shortLabel || item.label}{active && item.variantMenu && <span className="chip-variant-arrow" aria-hidden="true" />}</button>
        )
      })}
    </div>
  )
}
