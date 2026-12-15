import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import floorplanSvg from '../assets/floorplan.svg?raw'
import EquipmentCard from '../components/EquipmentCard.jsx'
import Icon from '../components/Icon.jsx'
import { displayName, equipmentCategories, filterEquipment } from '../core/equipment.js'
import { EQUIPMENT, EQUIPMENT_BY_ID, FLOORPLAN_VIEWBOX } from '../core/movements.js'
import { PORTRAIT_FLOOR, PORTRAIT_STAIRS, nameTypography, portraitBounds, presentationType, stationLines, symbolPath } from '../data/portraitMap.js'
import { useStore } from '../state/StoreContext.jsx'
import useProfileScoped from '../hooks/useProfileScoped.js'

const REAL_SIZE = { width: FLOORPLAN_VIEWBOX[2], height: FLOORPLAN_VIEWBOX[3] }
const DEFAULT_SIZE = { width: 390, height: 592 }
const stationClass = (id, visibleIds, selectedId) => ['station', visibleIds.has(id) ? '' : 'is-dim', id === selectedId ? 'is-selected' : ''].filter(Boolean).join(' ')

/**
 * 定位 / 搜索点选时的放大比例。
 * 平面图全览只有 0.19 倍、字高不到 5px；放大到一屏约 440 单位宽时字高 10px 以上，周边几台器械也还在画面里。
 * 示意图沿用原来的 260 单位窗口（器械块本身就大，再大就只剩一台）。
 */
export function readableScale(mode, size, fitScale, maxScale) {
  const target = mode === 'real' ? size.width / 440 : Math.min(3, Math.min(size.width, size.height) / 260)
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

/** 手机竖屏示意：390×592 的双行短名称布局；训练凳按需出现，收纳架画符号。 */
const PortraitMap = memo(function PortraitMap({ visibleIds, selectedId, filtered }) {
  return (
    <svg className="portrait-map" width="100%" height="100%" viewBox={`0 0 ${PORTRAIT_FLOOR.width} ${PORTRAIT_FLOOR.height}`}>
      <rect className="map-floor" width={PORTRAIT_FLOOR.width} height={PORTRAIT_FLOOR.height} rx="8" />
      {PORTRAIT_STAIRS.map((b, index) => <rect key={index} className="map-stairs" x={b.x} y={b.y} width={b.width} height={b.height} rx="4" />)}
      <text className="map-stairs-text" x="137" y="452" textAnchor="middle">楼梯口</text>
      {EQUIPMENT.map((item) => {
        const b = portraitBounds(item.id)
        const type = presentationType(item.id)
        const lines = stationLines(item.id)
        if (type === 'on-demand' && item.id !== selectedId && !(filtered && visibleIds.has(item.id))) return null
        const size = nameTypography(b.width, b.height, lines.map((line) => line.length), 10)
        const block = lines.length * size * 1.15
        const symbol = symbolPath(type, b)
        return (
          <g key={item.id} data-eq={item.id} className={stationClass(item.id, visibleIds, selectedId)}>
            <rect x={b.x} y={b.y} width={b.width} height={b.height} rx="3" />
            {symbol ? (
              <path d={symbol} />
            ) : (
              lines.map((line, index) => (
                <text key={index} x={b.x + b.width / 2} y={b.y + b.height / 2 - block / 2 + (index + 0.85) * size * 1.15} fontSize={size} textAnchor="middle">{line}</text>
              ))
            )}
          </g>
        )
      })}
    </svg>
  )
})

/** 真实平面图：内联 floorplan.svg，再叠加 equipment.json 的定位框。 */
const FloorPlan = memo(function FloorPlan({ visibleIds, selectedId }) {
  return (
    <div className="floorplan" style={{ width: '100%', height: '100%' }}>
      <div className="floorplan-art" dangerouslySetInnerHTML={{ __html: floorplanSvg }} />
      <svg className="floorplan-hit" width={REAL_SIZE.width} height={REAL_SIZE.height} viewBox={`0 0 ${REAL_SIZE.width} ${REAL_SIZE.height}`}>
        {EQUIPMENT.filter((item) => item.bounds).map((item) => (
          <rect key={item.id} data-eq={item.id} className={stationClass(item.id, visibleIds, selectedId)} x={item.bounds.x} y={item.bounds.y} width={item.bounds.width} height={item.bounds.height} rx="4" />
        ))}
      </svg>
    </div>
  )
})

/** 「地图」页：视口自管单指平移 + 双指缩放（touch-action: none），不与页面滚动冲突。 */
export default function MapPage({ focus, layers, pick = null, onCancelPick, onStartSet, onUseAsReplacement }) {
  const { device, profile, updateDevice } = useStore()
  const { open, close, isOpen } = layers
  const mode = device.mapMode === 'real' ? 'real' : 'portrait'
  const content = mode === 'real' ? REAL_SIZE : PORTRAIT_FLOOR
  // 筛选、搜索词、选中的器械都跟着训练人走：换人后回到全览，不把上一个人留下的筛选带过来。
  const [query, setQuery] = useProfileScoped(profile.id, '')
  const [category, setCategory] = useProfileScoped(profile.id, '')
  const [selectedId, setSelectedId] = useProfileScoped(profile.id, '')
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
  const sizeRef = useRef(size)
  sizeRef.current = size
  // transformRef 是唯一的实时视图：手势期间直接写 DOM，state 只在手势结束 / 按钮缩放 / 跨过 zoomed 阈值时同步。
  const transformRef = useRef(transform)
  // 容器当前真正落盘的倍率：手势中只在这上面叠相对 scale，停稳后再由 commit 把它写成真实尺寸（矢量重绘）。
  const settledScaleRef = useRef(transform.scale)
  const frame = useRef(0)
  const dirty = useRef(false)
  // 每种模式各自记住上次的缩放与位置：切到示意图再切回平面图，还在原处。
  const views = useRef({})
  const prevMode = useRef(mode)
  const sized = useRef(false)

  const matches = useMemo(() => filterEquipment({ category, query }), [category, query])
  const visibleIds = useMemo(() => new Set(matches.map((item) => item.id)), [matches])
  const fitScale = Math.min(size.width / content.width, size.height / content.height)
  const maxScale = Math.max(fitScale * 6, 2.5)
  const zoomScale = readableScale(mode, size, fitScale, maxScale)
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

  // 停稳态：只写位移，容器宽高由 React 按真实倍率重绘——SVG 文字与边线重新按矢量轮廓光栅化，放大也清晰。
  const paint = useCallback((view) => {
    transformRef.current = view
    settledScaleRef.current = view.scale
    const node = contentRef.current
    if (node) node.style.transform = settledTransform(view)
  }, [])

  // 非手势路径（按钮缩放、定位、夹紧）：写 DOM 的同时同步 state。
  const commit = useCallback(
    (view) => {
      paint(view)
      setTransform(view)
    },
    [paint],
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

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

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
    const b = mode === 'real' ? EQUIPMENT_BY_ID[id]?.bounds : portraitBounds(id)
    const node = viewportRef.current
    if (!b || !node) return
    const width = node.clientWidth
    const visible = visibleHeight ?? node.clientHeight * 0.54
    // 缩放从 ref 读最新值：切换模式那一帧的闭包里还是旧模式的缩放，直接用会把平面图放大 5 倍。
    const scale = zoom ? zoomScale : transformRef.current.scale
    commit(clamp({ scale, x: width / 2 - (b.x + b.width / 2) * scale, y: visible / 2 - (b.y + b.height / 2) * scale }, visible))
  }

  // 把器械放在「详情卡上方」的黄金可见区：按卡片实际高度算，而不是固定比例。
  const centerAboveCard = (id, zoom = false) => {
    const node = viewportRef.current
    if (!node) return
    const card = node.parentElement?.querySelector('.eq-card')
    const cardHeight = card ? card.getBoundingClientRect().height : 0
    centerOn(id, zoom, Math.max(node.clientHeight * 0.4, node.clientHeight - cardHeight - 12))
  }

  const select = (id, zoom = false) => {
    setSelectedId(id)
    open('equipment')
    // 详情卡要等渲染完才有高度，下一帧再按实际高度居中。
    setTimeout(() => centerAboveCard(id, zoom), 60)
  }

  // 缩放按钮围绕「详情卡上方」的可见区中心缩放，器械不会被卡片挤走。
  const zoomAroundVisible = (factor) => {
    const node = viewportRef.current
    const card = node?.parentElement?.querySelector('.eq-card')
    const cardHeight = card ? card.getBoundingClientRect().height : 0
    const visible = Math.max(size.height * 0.4, size.height - cardHeight - 12)
    apply(factor, 0, 0, size.width / 2, visible / 2)
  }

  // 全览时一键跳到可读比例：不用连点两三次 +，字就看得清了。
  const zoomReadable = () => zoomAroundVisible(zoomScale / transformRef.current.scale)

  useEffect(() => {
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

  useEffect(() => {
    // 切换模式：各自记住上次的缩放与位置，切回来还在原处；第一次进这个模式才用全览。
    if (prevMode.current !== mode) {
      views.current[prevMode.current] = transformRef.current
      prevMode.current = mode
      commit(settle(views.current[mode] ?? { scale: fitScale, x: 0, y: 0 }))
      return
    }
    if (!ready) return
    if (!sized.current) {
      sized.current = true
      commit(settle({ scale: fitScale, x: 0, y: 0 }))
      return
    }
    // 视口尺寸变了（搜索结果弹出、软键盘、旋转）：只把视图收回合法范围，绝不重置缩放——重置等于把用户刚放大的视图丢掉。
    commit(settle(transformRef.current))
  }, [mode, clamp, commit, fitScale, maxScale, ready, size])

  // 📍 跳转：选中、居中、展开详情卡；每次跳转只处理一次。
  useEffect(() => {
    if (!focus?.equipmentId || !ready || handled.current === focus.nonce) return
    handled.current = focus.nonce
    setSelectedId(focus.equipmentId)
    open('equipment')
    setTimeout(() => centerAboveCard(focus.equipmentId, true), 60)
  }, [focus, ready, mode])

  // 切换示意图 / 平面图后视图换了坐标系，把选中的器械重新放回可见区；平面图全览字太小，顺带放大到可读比例。
  useEffect(() => {
    if (!ready || !selectedId) return undefined
    const timer = setTimeout(() => centerAboveCard(selectedId, mode === 'real' && transformRef.current.scale <= fitScale * 1.02), 120)
    return () => clearTimeout(timer)
  }, [mode, ready])

  useEffect(() => {
    if (isOpen('equipment')) return
    setSelectedId('')
    // 卡片关掉后按整个视口把地图夹回原位：开卡时为了给卡片让位把它挪偏了，全览下又拖不回去。
    commit(settle(transformRef.current))
  }, [isOpen])

  // 换人后器械卡已经没了，弹层状态也要一起关掉——否则翻页锁还挂着；视图同样回到全览，不把上一个人的缩放位置带过来。
  useEffect(() => {
    close('equipment')
    // 两种模式各自记住的视图也一并清掉：否则切到另一种地图模式时，会冒出上一个人的缩放位置。
    views.current = {}
    commit(settle({ scale: fitScale, x: 0, y: 0 }))
  }, [profile.id])

  useEffect(() => {
    const node = viewportRef.current
    if (!node) return undefined
    const onWheel = (event) => {
      event.preventDefault()
      const rect = node.getBoundingClientRect()
      apply(event.deltaY < 0 ? 1.15 : 1 / 1.15, 0, 0, event.clientX - rect.left, event.clientY - rect.top)
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [apply])

  const local = (event) => {
    const rect = viewportRef.current.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const onPointerDown = (event) => {
    const point = local(event)
    // 上一轮若丢了抬起事件，先清掉陈旧指针，否则会被误判成双指或误触发点选。
    if (pointers.current.size > 1) pointers.current.clear()
    pointers.current.set(event.pointerId, point)
    gesture.current = null
    // 记下屏幕坐标：轨道跟手滑动时画布会跟着手指走，用本地坐标判断会把拖动误认成点选。
    if (pointers.current.size === 1) tap.current = { ...point, clientX: event.clientX, clientY: event.clientY }
    // 只有地图已放大或进入双指缩放时才由地图接管指针；未放大的单指留给轨道横滑。
    if (pointers.current.size > 1 || transformRef.current.scale > fitScale * 1.02) event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event) => {
    const previous = pointers.current.get(event.pointerId)
    if (!previous) return
    const point = local(event)
    pointers.current.set(event.pointerId, point)
    if (pointers.current.size === 1) {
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
    const start = tap.current
    const isTap = event.type === 'pointerup' && pointers.current.size === 1 && start && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 8
    pointers.current.delete(event.pointerId)
    gesture.current = null
    tap.current = null
    // 手指全抬起来了：把手势期间只写在 DOM 上的视图同步回 state（没拖动过就不触发重渲染）。
    if (pointers.current.size === 0) flush()
    if (!isTap) return
    const hit = window.document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-eq]')
    // 平面图全览下点中器械：顺手放大到可读比例，不然详情卡说的那台器械只是图中间的一个小点。
    if (hit) select(hit.dataset.eq, mode === 'real' && !zoomed)
  }

  const selected = isOpen('equipment') ? EQUIPMENT_BY_ID[selectedId] : null

  return (
    <div className="map-page">
      {/* 换器械弹窗的「去地图自选」：顶部一行极简提示，选中器械即记住为当日替换并直接进记组。 */}
      {pick && (
        <div className="map-pick-bar" role="status">
          <span className="t-sub">正在为「{pick.title}」选择替换器械</span>
          <button type="button" className="text-btn" onClick={onCancelPick}>取消</button>
        </div>
      )}
      <div className="map-tools">
        <div className="row">
          <div className="segmented">
            <button type="button" className={mode === 'portrait' ? 'is-active' : ''} onClick={() => updateDevice({ mapMode: 'portrait' })}>示意图</button>
            <button type="button" className={mode === 'real' ? 'is-active' : ''} onClick={() => updateDevice({ mapMode: 'real' })}>平面图</button>
          </div>
          <div className="search-box">
            <input className="input" type="search" value={query} placeholder="搜器械" aria-label="搜索器械" onChange={(event) => setQuery(event.target.value)} />
            {query && <button type="button" className="icon-btn is-quiet search-clear" onClick={() => setQuery('')} aria-label="清空搜索"><Icon name="close" size={16} /></button>}
          </div>
        </div>
        {/* 缩放按钮放在筛选行右侧、不再浮在地图上：浮在右上角时会把最右一列器械盖住，全览下根本点不到。
            只留放大 / 缩小两个：缩小到底就是全览，第三个「复位」白占 44px，把筛选胶囊挤得只露三个。 */}
        <div className="map-filters">
          <div className="chips">
            <button type="button" className={category ? 'chip' : 'chip is-active'} onClick={() => setCategory('')}>全部</button>
            {equipmentCategories().map((entry) => (
              <button key={entry.key} type="button" className={category === entry.key ? 'chip is-active' : 'chip'} onClick={() => setCategory(category === entry.key ? '' : entry.key)}>{entry.label}</button>
            ))}
          </div>
          <div className="map-buttons">
            <button type="button" className="icon-btn" aria-label="放大" disabled={transform.scale >= maxScale * 0.99} onClick={() => zoomAroundVisible(1.5)}><Icon name="plus" /></button>
            <button type="button" className="icon-btn" aria-label="缩小" disabled={transform.scale <= fitScale * 1.01} onClick={() => zoomAroundVisible(1 / 1.5)}><Icon name="minus" /></button>
          </div>
        </div>
        {/* 结果列表只在搜索时出现：分类筛选地图自己会把不匹配的器械压暗，再挂一列名单只是把地图挤小。 */}
        {query.trim() !== '' && (
          <ul className="map-results">
            {matches.length === 0 && <li className="t-sub">没有匹配的器械</li>}
            {matches.map((item) => (
              <li key={item.id}>
                <button type="button" className="record" onClick={() => { select(item.id, true); setQuery('') }}>
                  <span className="code">{item.displayCode}</span>
                  <span>{displayName(item)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="map-stage">
        <div
          className="map-viewport"
          data-zoomed={zoomed ? 'true' : 'false'}
          ref={viewportRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onLostPointerCapture={onPointerUp}
        >
          <div ref={contentRef} className="map-content" style={settledStyle(content, transform)}>
            {mode === 'real' ? <FloorPlan visibleIds={visibleIds} selectedId={selectedId} /> : <PortraitMap visibleIds={visibleIds} selectedId={selectedId} filtered={Boolean(query || category)} />}
          </div>
        </div>
        {/* 平面图全览字太小、器械块也点不准：给一个一键放大的入口；已经放大或开着详情卡时不再打扰。 */}
        {mode === 'real' && !zoomed && !selected && (
          <div className="map-hint-wrap">
            <button type="button" className="map-hint" onClick={zoomReadable}><Icon name="plus" size={14} />放大看细节</button>
          </div>
        )}
        {selected && (
          <EquipmentCard
            item={selected}
            pendingMoveId={pick?.movementId || focus?.moveId || ''}
            onClose={() => close('equipment')}
            onStartSet={(movementId) => onStartSet(selected.id, movementId)}
            onUseAsReplacement={onUseAsReplacement}
          />
        )}
      </div>
    </div>
  )
}
