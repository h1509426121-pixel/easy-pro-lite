import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import PersonalGymPage from './PersonalGymPage.jsx'
import { FRIEND_TRIAL_STAGE2_ENABLED } from '../core/friendTrialPhase.js'
import { localDate } from '../core/date.js'
import { mapPlanReplacementAllowed } from '../core/dayPlanState.js'
import EquipmentCard from '../components/EquipmentCard.jsx'
import ChipGroup from '../components/ChipGroup.jsx'
import Icon from '../components/Icon.jsx'
import { categoryOf, equipmentLabel, compactEquipmentLabel, mapViewFor, mapVisibilityPatchFor, mapBodyCategories, filterEquipment } from '../core/equipment.js'
import { suppressGestureClick } from '../core/gestureClick.js'
import { exactMovementForEquipment, physicalEquipmentChoices } from '../core/movementPresentation.js'
import { EQUIPMENT, EQUIPMENT_BY_ID, isTrainingStation } from '../core/movements.js'
import { PORTRAIT_FLOOR, PORTRAIT_STAIRS, nameTypography, portraitBounds, presentationType, stationLines, symbolPath } from '../data/portraitMap.js'
import { useStore } from '../state/StoreContext.jsx'
import useProfileScoped from '../hooks/useProfileScoped.js'
import '../ux-settings.css'
import '../ux-map-handoff.css'

const DEFAULT_SIZE = { width: 390, height: 592 }
const stationClass = (id, visibleIds, selectedId) => ['station', visibleIds.has(id) ? '' : 'is-dim', id === selectedId ? 'is-selected' : ''].filter(Boolean).join(' ')

/**
 * 定位 / 搜索点选时的放大比例。
 * 竖版示意图按 260 单位窗口定位（器械块本身就大，再大就只剩一台）。
 */
export function readableScale(size, fitScale, maxScale) {
  const target = Math.min(3, Math.min(size.width, size.height) / 260)
  return Math.min(maxScale, Math.max(fitScale, target))
}

/**
 * 把一个视图按整个视口夹紧：缩放不低于全览、不超过上限，内容比视口大时贴边不露空白，比视口小时居中。
 * 器械卡关掉后用它把地图放回原位——开卡时为了给卡片让位把地图挪偏了，不夹回来的话顶部器械被工具区挡住、底部留一条空带。
 */
export function settleView(view, size, content, fitScale, maxScale) {
  const scale = Math.min(maxScale, Math.max(fitScale, view.scale))
  const w = content.width * scale
  const h = content.height * scale
  return {
    scale,
    x: w <= size.width ? (size.width - w) / 2 : Math.min(0, Math.max(size.width - w, view.x)),
    y: h <= size.height ? (size.height - h) / 2 : Math.min(0, Math.max(size.height - h, view.y)),
  }
}

// 横向触控板滚动不应缩小地图，也不抢占浏览器的默认滚动。
export function handleMapWheel(event, node, apply) {
  if (!event.deltaY) return
  event.preventDefault()
  const rect = node.getBoundingClientRect()
  apply(event.deltaY < 0 ? 1.15 : 1 / 1.15, 0, 0, event.clientX - rect.left, event.clientY - rect.top)
}

/** 普通点击只在器械被盖住时对视角做最小调整。 */
export function mapCardAdjustment(view, bounds, visible) {
  const right = view.x + (bounds.x + bounds.width) * view.scale
  const left = view.x + bounds.x * view.scale
  const bottom = view.y + (bounds.y + bounds.height) * view.scale
  const top = view.y + bounds.y * view.scale
  return { ...view,
    x: view.x + (right > visible.width - 8 ? visible.width - 8 - right : left < 8 ? 8 - left : 0),
    y: view.y + (bottom > visible.height - 8 ? visible.height - 8 - bottom : top < 8 ? 8 - top : 0) }
}

/** 停稳态的容器样式：按当前倍率直接长到真实尺寸，transform 只留位移（不带 scale），浏览器才会按 SVG 矢量轮廓重新光栅化。 */
export function settledStyle(content, view) {
  return { width: content.width * view.scale, height: content.height * view.scale, transform: settledTransform(view) }
}

/** 停稳态的 transform：只有位移，零 scale()。 */
export function settledTransform(view) {
  return `translate3d(${view.x}px, ${view.y}px, 0)`
}

/** 手势中的合成层 transform：以已落盘的尺寸为基准补一个相对 scale，容器宽高不动，缩放瞬间不跳闪。 */
export function liveTransform(view, settledScale) {
  return `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale / settledScale})`
}

// In a narrow unzoomed overview keep readable short names and the actual
// area name. Tiny names remain in the SVG and reappear on zoom, search,
// filtering or selection; physical IDs, geometry and hit targets never move.
export function overviewNameReadable(fontSize, fitScale, lineCount) {
  return fontSize * fitScale >= (lineCount > 2 ? 9.5 : 7.6)
}

export function isDoubleTap(prev, next, maxMs = 300, maxDist = 24) {
  return Boolean(prev && next && next.t - prev.t > 0 && next.t - prev.t <= maxMs && Math.hypot(next.x - prev.x, next.y - prev.y) <= maxDist)
}

/** 手机竖屏示意：390×592 的双行短名称布局；训练凳按需出现，收纳架画符号。 */
const PortraitMap = memo(function PortraitMap({ visibleIds, selectedId, filtered, fitScale }) {
  return (
    <svg className="portrait-map" width="100%" height="100%" viewBox={`0 0 ${PORTRAIT_FLOOR.width} ${PORTRAIT_FLOOR.height}`}>
      <rect className="map-floor" width={PORTRAIT_FLOOR.width} height={PORTRAIT_FLOOR.height} rx="8" />
      {PORTRAIT_STAIRS.map((b, index) => <rect key={index} className="map-stairs" x={b.x} y={b.y} width={b.width} height={b.height} rx="4" />)}
      <text className="map-stairs-text" x={PORTRAIT_STAIRS[0].x + PORTRAIT_STAIRS[0].width / 2} y={PORTRAIT_STAIRS[0].y + PORTRAIT_STAIRS[0].height / 2 + 3} textAnchor="middle">楼梯口</text>
      {EQUIPMENT.map((item) => {
        const b = portraitBounds(item.id)
        const type = presentationType(item.id)
        if (!b || type === 'hidden' || (!isTrainingStation(item.id) && categoryOf(item) !== '收纳')) return null
        const lines = stationLines(item.id)
        if (type === 'on-demand' && item.id !== selectedId && !(filtered && visibleIds.has(item.id))) return null
        const size = nameTypography(b.width, b.height, lines.map((line) => line.length), 10)
        const block = lines.length * size * 1.15
        const symbol = symbolPath(type, b)
        const smallLabel = item.id !== 'eq-31' && !overviewNameReadable(size, fitScale, lines.length)
        return (
          <g key={item.id} data-eq={categoryOf(item) === '收纳' ? undefined : item.id} data-facility={categoryOf(item) === '收纳' ? item.id : undefined}
            className={[stationClass(item.id, visibleIds, selectedId), smallLabel ? 'is-small-label' : '', filtered && visibleIds.has(item.id) ? 'is-filtered-match' : ''].filter(Boolean).join(' ')}>
            <title>{equipmentLabel(item)}</title>
            <rect x={b.x} y={b.y} width={b.width} height={b.height} rx="3" />
            {symbol ? (
              <path d={symbol} />
            ) : (
              lines.map((line, index) => (
                <text className="map-station-label" key={index} x={b.x + b.width / 2} y={b.y + b.height / 2 - block / 2 + (index + 0.85) * size * 1.15} fontSize={size} textAnchor="middle">{line}</text>
              ))
            )}
          </g>
        )
      })}
    </svg>
  )
})

/** A static preview of the actual configured layout, not an assumed gym.
 * No interactive station identifiers or preference changes before opt-in.
 */
function LayoutPreview() {
  return <figure className="map-layout-preview">
    <svg aria-hidden="true" focusable="false" viewBox={`0 0 ${PORTRAIT_FLOOR.width} ${PORTRAIT_FLOOR.height}`}>
      <rect className="map-floor" width={PORTRAIT_FLOOR.width} height={PORTRAIT_FLOOR.height} rx="8" />
      {PORTRAIT_STAIRS.map((b, i) => <rect key={i} className="map-stairs" x={b.x} y={b.y} width={b.width} height={b.height} rx="4" />)}
      {EQUIPMENT.map(item => {
        const b = portraitBounds(item.id)
        const type = presentationType(item.id)
        if (!b || type === 'hidden' || type === 'on-demand' || (!isTrainingStation(item.id) && categoryOf(item) !== '收纳')) return null
        return <rect key={item.id} className="map-preview-station" x={b.x} y={b.y} width={b.width} height={b.height} rx="3" />
      })}
    </svg>
    <figcaption className="t-cap">已有地图布局预览</figcaption>
  </figure>
}

/** 「地图」页：视口自管单指平移 + 双指缩放（touch-action: none），不与页面滚动冲突。 */
export default function MapPage(props) {
  const { profile, device, updateDevice } = useStore()
  const view = mapViewFor(device, profile, FRIEND_TRIAL_STAGE2_ENABLED)
  const changeVisible = visible => {
    if (updateDevice(mapVisibilityPatchFor(device, profile, visible, FRIEND_TRIAL_STAGE2_ENABLED)) && !visible) props.layers?.close?.('equipment')
  }
  if (view === 'personal' || view === 'personal-empty') {
    return <PersonalGymPage key={profile.id} {...props} />
  }
  if (view === 'built-in-hidden' || view === 'personal-hidden') {
    const onReturn = props.pick ? props.onCancelPick : props.onReturnToTraining
    const personal = view === 'personal-hidden'
    return (
      <div className="page-inner stack">
        <section className="card stack map-choice-card">
          <h2 className="t-head">{personal ? '我的健身房' : '健身房地图'}</h2>
          <p className="t-sub">{personal ? '地图已收起，器械和记录都还在。' : '与实际场馆布局一致时再启用。其他场馆可直接训练。'}</p>
          {!personal && <LayoutPreview />}
          {typeof onReturn === 'function' && <button type="button" className="btn btn-primary" onClick={onReturn}>返回训练</button>}
          <button type="button" className="btn btn-ghost" onClick={() => changeVisible(true)}>{personal ? '显示我的地图' : '启用这份地图'}</button>
        </section>
      </div>
    )
  }
  // Keep non-release builds and their historical layout untouched.
  const canHide = FRIEND_TRIAL_STAGE2_ENABLED || profile?.gymMode === 'generic' || Object.hasOwn(device.gymModeByProfile || {}, profile?.id)
  return <MappedGymPage {...props} onDisableMap={canHide ? () => changeVisible(false) : undefined} compactOverview={profile?.gymMode === 'generic'} />
}

export function MappedGymPage({ day, focus, layers, pick = null, onCancelPick, onStartSet, onUseAsReplacement, onDisableMap, compactOverview = false }) {
  const { profile, document, device } = useStore()
  const { open, close, isOpen } = layers
  const equipmentOpen = isOpen('equipment')
  const allowReplacement = useMemo(() => Boolean(pick) || mapPlanReplacementAllowed(document, device, profile, focus, day), [pick, document, device, profile, focus, day])
  const content = PORTRAIT_FLOOR
  // 筛选、搜索词、选中的器械跟训练人走，地图的物理视角在同一健身房共用。
  const [query, setQuery] = useProfileScoped(profile.id, '')
  const [listOpen,setListOpen] = useProfileScoped(profile.id,false)
  const [category, setCategory] = useProfileScoped(profile.id, '')
  const [selectedId, setSelectedId] = useProfileScoped(profile.id, '')
  const chosenListLabel = useRef('')
  const [searchMove, setSearchMove] = useProfileScoped(profile.id, '')
  const [selectionNonce, setSelectionNonce] = useState(0)
  const [ready, setReady] = useState(false)
  const [size, setSize] = useState(DEFAULT_SIZE)
  // 首帧先按默认视口算全览：量到真实尺寸前不会闪一下 1:1 的图。
  const [transform, setTransform] = useState(() => ({ x: 0, y: 0, scale: Math.min(DEFAULT_SIZE.width / content.width, DEFAULT_SIZE.height / content.height) }))
  const viewportRef = useRef(null)
  const contentRef = useRef(null)
  const pointers = useRef(new Map())
  const gesture = useRef(null)
  const tap = useRef(null)
  const handled = useRef('')
  const planCardOrigin = useRef(null)
  const pendingCenter = useRef(null)
  const sizeRef = useRef(size)
  sizeRef.current = size
  // transformRef 是唯一的实时视图：手势期间直接写 DOM，state 只在手势结束 / 按钮缩放 / 跨过 zoomed 阈值时同步。
  const transformRef = useRef(transform)
  // 容器当前真正落盘的倍率：手势中只在这上面叠相对 scale，停稳后再由 commit 把它写成真实尺寸（矢量重绘）。
  const settledScaleRef = useRef(transform.scale)
  const frame = useRef(0)
  const animTimer = useRef(0)
  const lastEmptyTap = useRef(null)
  const wasEquipmentOpen = useRef(equipmentOpen)
  const dirty = useRef(false)
  const sized = useRef(false)

  const matches = useMemo(() => filterEquipment({ category, query, bodyFilter: true, trainingOnly: Boolean(query.trim()) }), [category, query])
  const listChoices = useMemo(() => physicalEquipmentChoices(matches), [matches])
  const visibleIds = useMemo(() => new Set(matches.map((item) => item.id)), [matches])
  const fitScale = Math.min(size.width / content.width, size.height / content.height)
  const maxScale = Math.max(fitScale * 6, 2.5)
  const zoomScale = readableScale(size, fitScale, maxScale)
  const zoomed = transform.scale > fitScale * 1.02
  // 手势期间实时缩放已经领先 state：阈值对不上时才补一次 setTransform，让 data-zoomed 跟着变。
  const zoomedRef = useRef(zoomed)
  zoomedRef.current = zoomed

  // visibleHeight：详情卡打开时只把器械放在卡片上方的可见区域内。
  const clamp = useCallback(
    (next, visibleHeight) => {
      const { width, height } = sizeRef.current
      const visible = visibleHeight ?? height
      const w = content.width * next.scale
      const h = content.height * next.scale
      return {
        scale: next.scale,
        x: w <= width ? (width - w) / 2 : Math.min(0, Math.max(width - w, next.x)),
        y: h <= visible ? (visibleHeight === undefined ? (visible - h) / 2 : 0) : Math.min(0, Math.max(visible - h, next.y)),
      }
    },
    [content.width, content.height],
  )

  const cancelAnimation = useCallback(() => {
    if (animTimer.current) {
      clearTimeout(animTimer.current)
      animTimer.current = 0
    }
    contentRef.current?.classList.remove('is-animating')
  }, [])

  // 停稳态：只写位移，容器宽高由 React 按真实倍率重绘——SVG 文字与边线重新按矢量轮廓光栅化，放大也清晰。
  const paint = useCallback((view) => {
    cancelAnimation()
    transformRef.current = view
    settledScaleRef.current = view.scale
    const node = contentRef.current
    if (node) node.style.transform = settledTransform(view)
  }, [cancelAnimation])

  // 非手势路径（按钮缩放、定位、夹紧）：写 DOM 的同时同步 state。
  const commit = useCallback(
    (view) => {
      paint(view)
      setTransform(view)
    },
    [paint],
  )

  // 非手势平滑定位：只动合成层 transform（220ms），停稳后再切回真实宽高清晰重绘 SVG。
  const commitAnimated = useCallback(
    (view) => {
      const node = contentRef.current
      const current = transformRef.current
      const unchanged = Math.abs(view.x - current.x) < 0.5 && Math.abs(view.y - current.y) < 0.5 && Math.abs(view.scale - current.scale) < 0.002
      const reduced = Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
      if (!node || !sized.current || unchanged || reduced) {
        if (!unchanged || !animTimer.current) commit(view)
        return
      }
      cancelAnimation()
      if (frame.current) {
        cancelAnimationFrame(frame.current)
        frame.current = 0
      }
      dirty.current = false
      node.classList.remove('is-gesturing')
      transformRef.current = view
      const nowZoomed = view.scale > fitScale * 1.02
      zoomedRef.current = nowZoomed
      if (viewportRef.current) viewportRef.current.dataset.zoomed = nowZoomed ? 'true' : 'false'
      node.classList.add('is-animating')
      // Ensure starting transform is flushed before applying the target transform.
      node.getBoundingClientRect()
      node.style.transform = liveTransform(view, settledScaleRef.current)
      animTimer.current = setTimeout(() => {
        animTimer.current = 0
        if (contentRef.current === node) node.classList.remove('is-animating')
        commit(view)
      }, 230)
    },
    [cancelAnimation, commit, fitScale],
  )

  // 手势跟手：只改 transformRef 与 DOM（rAF 合帧），手势结束再由 flush 同步 state。
  const applyLive = useCallback(
    (factor, dx, dy, px, py) => {
      const current = transformRef.current
      const scale = Math.min(maxScale, Math.max(fitScale, current.scale * factor))
      const ratio = scale / current.scale
      const next = clamp({ scale, x: px - (px - current.x) * ratio + dx, y: py - (py - current.y) * ratio + dy })
      transformRef.current = next
      dirty.current = true
      if (!frame.current) {
        frame.current = requestAnimationFrame(() => {
          frame.current = 0
          const node = contentRef.current
          if (!node) return
          // 手势中只动合成层：容器宽高保持已落盘的尺寸，这里补一个相对 scale。
          node.classList.add('is-gesturing')
          node.style.transform = liveTransform(transformRef.current, settledScaleRef.current)
        })
      }
      // 跨过「已放大」阈值只改 dataset：手势过程中不触发会改动容器宽高的 setState，缩放瞬间不会跳闪。
      const nowZoomed = next.scale > fitScale * 1.02
      if (nowZoomed !== zoomedRef.current) {
        zoomedRef.current = nowZoomed
        const viewport = viewportRef.current
        if (viewport) viewport.dataset.zoomed = nowZoomed ? 'true' : 'false'
      }
    },
    [clamp, fitScale, maxScale],
  )

  // 手势收尾：把跟手的结果落回 state（之后按钮缩放、定位都从 state 出发）。
  const flush = useCallback(() => {
    if (!dirty.current) return
    dirty.current = false
    cancelAnimationFrame(frame.current)
    frame.current = 0
    commit(transformRef.current)
    // 合成层只借到手势结束：容器立刻按真实尺寸重绘，SVG 恢复矢量清晰度。
    contentRef.current?.classList.remove('is-gesturing')
  }, [commit])

  useEffect(() => () => {
    cancelAnimationFrame(frame.current)
    cancelAnimation()
  }, [cancelAnimation])

  const apply = useCallback(
    (factor, dx, dy, px, py) => {
      const current = transformRef.current
      const scale = Math.min(maxScale, Math.max(fitScale, current.scale * factor))
      const ratio = scale / current.scale
      commit(clamp({ scale, x: px - (px - current.x) * ratio + dx, y: py - (py - current.y) * ratio + dy }))
    },
    [clamp, commit, fitScale, maxScale],
  )

  // 把一个视图收回合法范围：缩放不低于全览、不超过上限，位置不露空白。
  const settle = (view) => settleView(view, sizeRef.current, content, fitScale, maxScale)

  const centerOn = (id, zoom = false, visibleHeight) => {
    const b = portraitBounds(id)
    const node = viewportRef.current
    if (!b || !node) return
    const width = node.clientWidth
    const visible = visibleHeight ?? node.clientHeight * 0.54
    // 缩放从 ref 读最新值：切换模式那一帧的闭包里还是旧模式的缩放，直接用会把平面图放大 5 倍。
    const scale = zoom ? zoomScale : transformRef.current.scale
    commitAnimated(clamp({ scale, x: width / 2 - (b.x + b.width / 2) * scale, y: visible / 2 - (b.y + b.height / 2) * scale }, visible))
  }

  // 把器械放在「详情卡上方」的黄金可见区：按卡片实际高度算，而不是固定比例。
  const centerAboveCard = (id, zoom = false) => {
    const node = viewportRef.current
    if (!node) return
    const card = node.closest('.map-page')?.querySelector('.eq-card')
    const cardHeight = card ? card.getBoundingClientRect().height : 0
    const visible = Math.max(node.clientHeight * 0.25, node.clientHeight - cardHeight - 12)
    if (zoom) centerOn(id, true, visible)
    else {
      const bounds = portraitBounds(id)
      if (!bounds) return
      const current = transformRef.current
      const next = mapCardAdjustment(current, bounds, { width: node.clientWidth, height: visible })
      if (next.x !== current.x || next.y !== current.y) commitAnimated(clamp(next, visible))
    }
  }

  const select = (id, zoom = false, preferred = '', label = '') => {
    if (!isTrainingStation(id)) return
    planCardOrigin.current = null
    chosenListLabel.current = label
    setSelectedId(id)
    setSearchMove(preferred)
    setSelectionNonce(n => n + 1)
    open('equipment')
    pendingCenter.current = { id, zoom }
    return true
  }

  // 首次绘制前按实际视口定位，避免从默认尺寸跳到全览。
  useLayoutEffect(() => {
    const node = viewportRef.current
    if (!node) return undefined
    const measure = () => {
      if (!node.clientWidth || !node.clientHeight) return
      setSize({ width: node.clientWidth, height: node.clientHeight })
      setReady(true)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!ready) return
    if (!sized.current) {
      sized.current = true
      commit(settle({ scale: fitScale, x: 0, y: 0 }))
      return
    }
    // 视口尺寸变了（搜索结果弹出、软键盘、旋转）：只把视图收回合法范围，绝不重置缩放——重置等于把用户刚放大的视图丢掉。
    commit(settle(transformRef.current))
  }, [clamp, commit, fitScale, maxScale, ready, size])

  // 📍 跳转：选中、居中、展开详情卡；每次跳转只处理一次。
  useEffect(() => {
    if (!focus?.equipmentId || !ready || handled.current === focus.nonce || !isTrainingStation(focus.equipmentId)) return
    handled.current = focus.nonce
    chosenListLabel.current = ''
    planCardOrigin.current = Object.hasOwn(focus, 'planSlotId') ? focus.nonce : null
    setSearchMove('')
    setSelectedId(focus.equipmentId)
    setSelectionNonce(n => n + 1)
    open('equipment')
    pendingCenter.current = { id: focus.equipmentId, zoom: true }
  }, [focus, ready])

  useLayoutEffect(() => {
    const pending = pendingCenter.current
    if (!pending || pending.id !== selectedId || !equipmentOpen) return
    pendingCenter.current = null
    centerAboveCard(pending.id, pending.zoom)
  }, [selectionNonce, selectedId, equipmentOpen])
 
  useEffect(() => {
    const closing = wasEquipmentOpen.current && !equipmentOpen
    wasEquipmentOpen.current = equipmentOpen
    // Only reset on a real close, not an unrelated render with a new
    // isOpen callback while a location request is opening the card.
    if (equipmentOpen) return
    planCardOrigin.current = null
    pendingCenter.current = null
    setSelectedId('')
    // 卡片关掉后按整个视口把地图夹回原位：开卡时为了给卡片让位把它挪偏了，全览下又拖不回去。
    if (closing) commitAnimated(settle(transformRef.current))
    else commit(settle(transformRef.current))
  }, [equipmentOpen])

  // 换人仍关闭旧档案器械详情，保留地图的合法缩放和位置。
  useEffect(() => {
    lastEmptyTap.current = null
    close('equipment')
  }, [profile.id])

  useEffect(() => {
    const node = viewportRef.current
    if (!node) return undefined
    const onWheel = (event) => handleMapWheel(event, node, apply)
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [apply])

  const local = (event) => {
    const rect = viewportRef.current.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const onPointerDown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (animTimer.current) commit(transformRef.current)
    const point = local(event)
    // 上一轮若丢了抬起事件，先清掉陈旧指针，否则会被误判成双指或误触发点选。
    if (pointers.current.size > 1) pointers.current.clear()
    pointers.current.set(event.pointerId, point)
    if (pointers.current.size > 1) lastEmptyTap.current = null
    gesture.current = null
    // 记下屏幕坐标：轨道跟手滑动时画布会跟着手指走，用本地坐标判断会把拖动误认成点选。
    tap.current = pointers.current.size === 1 ? { ...point, clientX: event.clientX, clientY: event.clientY } : null
    // 只有地图已放大或进入双指缩放时才由地图接管指针；未放大的单指留给轨道横滑。
    if (pointers.current.size > 1 || transformRef.current.scale > fitScale * 1.02) event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event) => {
    const previous = pointers.current.get(event.pointerId)
    if (!previous) return
    if (tap.current && Math.hypot(event.clientX - tap.current.clientX, event.clientY - tap.current.clientY) >= 8) tap.current = null
    const point = local(event)
    pointers.current.set(event.pointerId, point)
    if (pointers.current.size === 1) {
      if (transformRef.current.scale <= fitScale * 1.02) return
      applyLive(1, point.x - previous.x, point.y - previous.y, 0, 0)
      return
    }
    if (pointers.current.size !== 2) return
    const [a, b] = [...pointers.current.values()]
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const dist = Math.hypot(a.x - b.x, a.y - b.y)
    if (gesture.current && dist > 0 && gesture.current.dist > 0) {
      applyLive(dist / gesture.current.dist, mid.x - gesture.current.mid.x, mid.y - gesture.current.mid.y, gesture.current.mid.x, gesture.current.mid.y)
    }
    gesture.current = { mid, dist }
  }

  const onPointerUp = (event) => {
    if (!pointers.current.has(event.pointerId)) return
    const start = tap.current
    const isTap = event.type === 'pointerup' && pointers.current.size === 1 && start && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 8
    pointers.current.delete(event.pointerId)
    gesture.current = null
    tap.current = null
    // 手指全抬起来了：把手势期间只写在 DOM 上的视图同步回 state（没拖动过就不触发重渲染）。
    if (pointers.current.size === 0) flush()
    if (!isTap) {
      lastEmptyTap.current = null
      suppressGestureClick(event)
      return
    }
    const hit = window.document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-eq]')
    // 收纳设施没有 data-eq，不打开详情；训练器械保持原来的点选流程，零延迟响应。
    if (hit) {
      lastEmptyTap.current = null
      if (select(hit.dataset.eq)) suppressGestureClick(event)
      return
    }
    const nowTap = { x: event.clientX, y: event.clientY, t: performance.now() }
    if (isDoubleTap(lastEmptyTap.current, nowTap)) {
      lastEmptyTap.current = null
      suppressGestureClick(event)
      if (zoomedRef.current) {
        commitAnimated(settle({ scale: fitScale, x: 0, y: 0 }))
      } else {
        const pt = local(event)
        const current = transformRef.current
        const ratio = zoomScale / current.scale
        commitAnimated(clamp({ scale: zoomScale, x: pt.x - (pt.x - current.x) * ratio, y: pt.y - (pt.y - current.y) * ratio }))
      }
      return
    }
    lastEmptyTap.current = nowTap
  }

  const selected = isOpen('equipment') ? EQUIPMENT_BY_ID[selectedId] : null

  return (
    <div className="map-page">
      {/* 换器械弹窗的「去地图自选」：顶部一行极简提示，选中器械即记住为当日替换并直接进记组。 */}
      {pick && (
        <div className="map-pick-bar" role="status">
          <span className="t-sub">为「{pick.title}」换器械</span>
          <button type="button" className="text-btn" onClick={onCancelPick}>取消</button>
        </div>
      )}
      {/* 搜索与地图工具同一行：按钮处于地图视口之外，任何倍率都不遮挡器械，也不增加纵向占用。 */}
      <div className="map-tools">
        <div className="map-search-row">
          <div className="search-box">
            <Icon name="search" size={20} className="map-search-icon" />
            <input className="input" type="search" value={query} placeholder="搜器械或动作" aria-label="搜索器械" onChange={(event) => setQuery(event.target.value)} />
            {query && <button type="button" className="icon-btn is-quiet search-clear" onClick={() => setQuery('')} aria-label="清空搜索"><Icon name="close" size={16} /></button>}
          </div>
          <div className="map-buttons">
            <button type="button" className="text-btn map-list-toggle" aria-label="器械列表" aria-expanded={listOpen} onClick={()=>setListOpen(value=>!value)}>列表</button>
            {(zoomed || Math.abs(transform.y - settle(transform).y) > 2) && <button type="button" className="text-btn map-reset" aria-label="恢复地图全览" onClick={() => { close('equipment'); commitAnimated(settle({ scale: fitScale, x: 0, y: 0 })) }}>全览</button>}
            {onDisableMap && !pick && <button type="button" className="text-btn" aria-label="关闭这份地图" onClick={onDisableMap}>关闭地图</button>}
          </div>
        </div>
        <ChipGroup label="器械训练部位" variant="parts" value={category} onPick={(key) => setCategory(category === key ? '' : key)}
          items={[{ value: '', label: '全部' }, ...mapBodyCategories().map(({ key, label }) => ({ value: key, label, shortLabel: key }))]} />
        {/* 结果列表只在搜索时出现：分类筛选地图自己会把不匹配的器械压暗，再挂一列名单只是把地图挤小。 */}
        {(listOpen || query.trim() !== '') && (
          <ul className="map-results">
            {matches.length === 0 && <li className="t-sub">没有匹配的器械</li>}
            {listChoices.map(item => {
              const label = compactEquipmentLabel(item, listChoices)
              return <li key={item.id}>
                <button type="button" className="record" onClick={() => { select(item.id, true, exactMovementForEquipment(item.id, query), label); setQuery('');setListOpen(false) }}><span>{label}</span></button>
              </li>
            })}
          </ul>
        )}
      </div>
      <div className="map-stage">
        <div
          className="map-viewport"
          data-zoomed={zoomed ? 'true' : 'false'}
          data-compact-overview={compactOverview ? 'true' : undefined}
          ref={viewportRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onLostPointerCapture={onPointerUp}
        >
          <div ref={contentRef} className="map-content" style={settledStyle(content, transform)}>
            <PortraitMap visibleIds={visibleIds} selectedId={selectedId} filtered={Boolean(query || category)} fitScale={fitScale} />
          </div>
        </div>
      </div>
      {/* 卡片从整个地图页取可用高度，小屏可自然向上展开；正常时仍贴地图底部。 */}
        <div className="map-overlay">
          {selected && (
            <EquipmentCard key={profile.id + ':' + selected.id + ':' + selectionNonce}
              item={selected}
              choiceLabel={chosenListLabel.current}
              day={pick?.day || focus?.day || day || localDate()}
              pendingMoveId={pick?.movementId || focus?.moveId || ''}
              preferredMoveId={pick?.editId ? '' : searchMove}
              pendingEdit={Boolean(pick?.editId)}
              allowReplacement={allowReplacement}
              registerBackGuard={layers.registerBackGuard}
              onClose={() => { planCardOrigin.current = null; close('equipment') }}
              onStartSet={(movementId) => planCardOrigin.current == null
                ? onStartSet(selected.id, movementId) : onStartSet(selected.id, movementId, planCardOrigin.current)}
              onUseAsReplacement={onUseAsReplacement}
            />
          )}
        </div>
    </div>
  )
}
