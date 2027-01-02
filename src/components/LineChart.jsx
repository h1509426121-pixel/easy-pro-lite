import { useEffect, useLayoutEffect, useRef, useState } from 'react'

// 原生 SVG 折线图：points 为 [{ label, value, unmarked }]，空心点表示未标器械的历史记录。

const WIDTH = 320
const HEIGHT = 180
// 顶部留 26px：终点数值标签放在点的上方时，不会顶出图外。
const PAD = { left: 36, right: 12, top: 26, bottom: 24 }
// Match the record presentation precision without rounding the underlying points.
const round = (value) => Number(value.toPrecision(12))
// 终点标签的文字带：基线以上 11px、以下 3px，上下再各留 2px 余量。
const LABEL_UP = 13
const LABEL_DOWN = 5
const textWidth = (text) => [...text].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e7f ? 12 : ch === ' ' ? 3.5 : 6.8), 0)

/**
 * 终点数值标签放在哪条基线上：先试点的上方、下方（紧贴数据点），文字带会碰到折线或出界就跳过；
 * 都不行就贴着这段折线的上沿（或下沿）放——按构造不会压线，又比挪到图顶更靠近终点。
 * xs / ys 是各数据点的坐标，text 是标签文字（用来估算宽度）。
 */
export function labelBaseline(xs, ys, text, plotLeft = PAD.left) {
  const last = ys.length - 1
  const yLast = ys[last]
  const left = Math.max(plotLeft, xs[last] - textWidth(text) - 4)
  // 按真实 x 坐标检测文字带，兼容不等距日期及同一天的多条记录。
  const lines = []
  const segments = []
  for (let i = 0; i < last; i++) {
    if (xs[i + 1] < left) continue
    const a = xs[i] >= left || xs[i + 1] === xs[i] ? ys[i] : ys[i] + (ys[i + 1] - ys[i]) * (left - xs[i]) / (xs[i + 1] - xs[i])
    lines.push(a, ys[i + 1])
    segments.push([Math.min(a, ys[i + 1]), Math.max(a, ys[i + 1])])
  }
  if (!lines.length) lines.push(yLast)
  const top = Math.min(...lines)
  const bottom = Math.max(...lines)
  const clear = (baseline) => {
    if (baseline - LABEL_UP < 2 || baseline + LABEL_DOWN > HEIGHT - PAD.bottom) return false
    return segments.every(([lo, hi]) => hi <= baseline - LABEL_UP || lo >= baseline + LABEL_DOWN)
  }
  return [yLast - 8, yLast + 16, Math.max(15, top - 16), bottom + 18].find(clear) ?? 15
}

/** 真正的日历间隔（UTC 仅作为天数坐标）；无有效日期的旧调用继续按索引展示。 */
export function chartCoordinates(points, plotLeft = PAD.left) {
  const times = points.map(point => /^\d{4}-\d{2}-\d{2}$/.test(point.day || '') ? Date.parse(point.day + 'T00:00:00Z') : NaN)
  const last = points.length - 1
  const width = WIDTH - plotLeft - PAD.right
  const span = times[last] - times[0]
  const valid = times.every((time, i) => Number.isFinite(time) && (i === 0 || time >= times[i - 1]))
  return points.map((_, i) => plotLeft + width * (valid && span > 0 ? (times[i] - times[0]) / span : last ? i / last : .5))
}

export function nearestChartPoint(x, xs, y, ys) {
  if (!xs.length) return -1
  let best = 0
  for (let i = 1; i < xs.length; i++) {
    const a = Math.abs(x - xs[i]), b = Math.abs(x - xs[best])
    if (a < b || (a === b && ys && Math.abs(y - ys[i]) <= Math.abs(y - ys[best]))) best = i
  }
  return best
}

export default function LineChart({ points = [], unit = '', emptyText = '暂无数据', markLast = true, connectPoints = true }) {
  const [selected, setSelected] = useState(-1)
  const gesture = useRef(null)
  const chartRef = useRef(null)
  const [measured, setMeasured] = useState({ yWidth: 0, datesWidth: 0, dateHeight: 0, descent: 0 })
  // SVG measurements are in viewBox coordinates; use the rendered typeface
  // including desktop/mobile font settings. SSR has a conservative fallback.
  useLayoutEffect(() => {
    const svg = chartRef.current
    if (!svg) return
    let cancelled = false
    const measure = () => {
      if (cancelled) return
      const width = Math.max(0, ...Array.from(svg.querySelectorAll('[data-y-tick]'), node => node.getComputedTextLength()))
      const dates = Array.from(svg.querySelectorAll('[data-date-tick]'))
      const boxes = dates.map(node => node.getBBox())
      const next = {
        yWidth: Math.ceil(width),
        datesWidth: Math.ceil(boxes.reduce((sum, box) => sum + box.width, 0)),
        dateHeight: Math.ceil(Math.max(0, ...boxes.map(box => box.height))),
        descent: Math.ceil(Math.max(0, ...boxes.map((box, i) => box.y + box.height - Number(dates[i].getAttribute('y'))))),
      }
      setMeasured(old => Object.keys(next).some(key => old[key] !== next[key]) ? next : old)
    }
    measure()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(svg)
    svg.querySelectorAll("[data-y-tick], [data-date-tick]").forEach(node => ro?.observe(node))
    // Font changes may occur without a change to the SVG element's width.
    document.fonts?.ready.then(measure)
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(measure) : null
    mo?.observe(document.documentElement, { attributes: true, attributeFilter: ['style','class','data-theme'] })
    return () => { cancelled = true; ro?.disconnect(); mo?.disconnect() }
  }, [points])
  useEffect(() => { setSelected(-1); gesture.current = null }, [points, unit])
  if (!points.length) return <p className="empty chart-empty">{emptyText}</p>
  const values = points.map((point) => point.value)
  const min = values.reduce((a,b)=>Math.min(a,b), Infinity)
  const max = values.reduce((a,b)=>Math.max(a,b), -Infinity)
  const plotLeft = Math.max(PAD.left, Math.ceil(Math.max(measured.yWidth, textWidth(String(round(min))), textWidth(String(round(max)))) + 10))
  const span = max - min || 1
  const plotH = HEIGHT - PAD.top - PAD.bottom
  const last = points.length - 1
  // Keep both full dates: stack the endpoint labels only when their actual
  // glyphs collide. Extra space is below the plot, not taken from its scale.
  const dateStep = last > 0 && measured.datesWidth + 6 > WIDTH - PAD.right - plotLeft ? measured.dateHeight + 3 : 0
  const chartHeight = HEIGHT + dateStep + Math.max(0, measured.descent - 5)
  const xs = chartCoordinates(points, plotLeft)
  const ys = points.map((point) => (max === min ? PAD.top + plotH / 2 : PAD.top + plotH - ((point.value - min) / span) * plotH))
  const path = points.flatMap((point, index) => {
    if (point.uncertain) return []
    return `${index && !points[index-1].uncertain ? 'L' : 'M'}${xs[index].toFixed(1)} ${ys[index].toFixed(1)}`
  }).join(' ')
  const lastText = `${round(points[last].value)}${unit}${points[last].warmup?' · 热身':points[last].uncertain?' · 待确认':''}`
  const baseline = labelBaseline(xs, ys, lastText, plotLeft)
  // 标签被挤到折线上沿、离终点很远时，用一条细引线把它和终点连起来，免得被读成旁边那个峰的值。
  const detached = Math.abs(baseline - ys[last]) > 24
  // 点太密（一百多组）时圆点会连成一片把趋势盖住：只留折线，外加空心点与最后一个点。
  const dense = points.length > 40
  const dotVisible = (index) => (points[index].unmarked || points[index].uncertain) || index === last || (!dense && (index === 0 || Math.min(xs[index] - xs[index - 1], xs[index + 1] - xs[index]) >= 7))
  const active = selected >= 0 && selected < points.length ? points[selected] : null
  const preview = (event) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width > 0) setSelected(nearestChartPoint((event.clientX - rect.left) * WIDTH / rect.width, xs, (event.clientY - rect.top) * chartHeight / rect.height, ys))
  }
  const start = (event) => {
    if (event.isPrimary === false || (event.pointerType === 'mouse' && event.button !== 0)) return
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moving: false }
  }
  const move = (event) => {
    const g = gesture.current
    if (!g || event.pointerId !== g.id) return
    if (!g.moving) {
      const dx = Math.abs(event.clientX - g.x), dy = Math.abs(event.clientY - g.y)
      if (dy >= 8 && dy >= dx) { gesture.current = null; return }
      if (dx < 6 || dx <= dy) return
      g.moving = true
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* 系统已取消 */ }
    }
    event.stopPropagation()
    preview(event)
  }
  const finish = (event, cancelled = false) => {
    const g = gesture.current
    if (!g || g.id !== event.pointerId) return
    gesture.current = null
    if (cancelled) return
    if (g.moving || Math.hypot(event.clientX - g.x, event.clientY - g.y) < 8) preview(event)
  }
  const key = (event) => {
    if (event.key === 'Escape' && active) { event.preventDefault(); event.stopPropagation(); setSelected(-1); return }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    setSelected(i => event.key === 'Home' ? 0 : event.key === 'End' ? last : Math.max(0, Math.min(last, (i < 0 ? last : i) + (event.key === 'ArrowLeft' ? -1 : 1))))
  }

  const chartLabel = connectPoints && path.includes('L') ? '趋势折线图' : '历史记录散点图'
  return (
    <>
    <svg ref={chartRef} className="chart" viewBox={`0 0 ${WIDTH} ${chartHeight}`} role="img" tabIndex={0} aria-label={active ? `${chartLabel}，${active.label}：${round(active.value)}${unit}${active.warmup?' · 热身':active.uncertain?' · 待确认':''}` : `${chartLabel}，可滑动或使用左右方向键查看数据`}
      onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)} onPointerLeave={event => { if (!gesture.current?.moving) finish(event, true) }} onKeyDown={key}>
      <line className="chart-axis" x1={plotLeft} x2={WIDTH - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} />
      <line className="chart-axis" x1={plotLeft} x2={plotLeft} y1={PAD.top} y2={PAD.top + plotH} />
      <text className="chart-label" data-y-tick="" x={plotLeft - 5} y={max === min ? PAD.top + plotH / 2 + 4 : PAD.top + 4} textAnchor="end">{round(max)}</text>
      {max !== min && <text className="chart-label" data-y-tick="" x={plotLeft - 5} y={PAD.top + plotH} textAnchor="end">{round(min)}</text>}
      {last > 0 && connectPoints && path.includes('L') && <path className="chart-line" d={path} />}
      {points.map((point, index) =>
        !dotVisible(index) ? null : (
          <circle key={`${point.label}-${index}`} className={(point.unmarked || point.uncertain) ? 'chart-dot is-unmarked' : 'chart-dot'} cx={xs[index]} cy={ys[index]} r="3" />
        ),
      )}
      <text className="chart-label" data-date-tick="" x={plotLeft} y={HEIGHT - 6}>{points[0].label}</text>
      {last > 0 && <text className="chart-label" data-date-tick="" x={WIDTH - PAD.right} y={HEIGHT - 6 + dateStep} textAnchor="end">{points[last].label}</text>}
      {last === 0 && markLast && !active && <text className="chart-value" x={xs[0]} y={ys[0] - 8} textAnchor="middle">{lastText}</text>}
      {/* 多点时标出最新值：只看坐标轴的最大 / 最小值读不出「现在是多少」。位置避开折线，不压线。 */}
      {last > 0 && markLast && !active && (
        <>
          {detached && <line className="chart-leader" x1={xs[last]} x2={xs[last]} y1={ys[last]} y2={baseline < ys[last] ? baseline + 4 : baseline - 12} />}
          <text className="chart-value" x={WIDTH - PAD.right} y={baseline} textAnchor="end">
            {lastText}
          </text>
        </>
      )}
      {active && <g pointerEvents="none" aria-hidden="true">
        <line className="chart-scrub-line" x1={xs[selected]} x2={xs[selected]} y1={PAD.top} y2={PAD.top + plotH} />
        <circle className="chart-scrub-point" cx={xs[selected]} cy={ys[selected]} r="5" />
      </g>}
    </svg>
    {active && <output className="chart-scrub-value" aria-hidden="true">{active.label} · {round(active.value)}{unit}{active.warmup ? ' · 热身' : active.uncertain ? ' · 待确认' : ''}</output>}
    </>
  )
}
