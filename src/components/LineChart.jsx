// 原生 SVG 折线图：points 为 [{ label, value, unmarked }]，空心点表示未标器械的历史记录。

const WIDTH = 320
const HEIGHT = 180
// 顶部留 26px：终点数值标签放在点的上方时，不会顶出图外。
const PAD = { left: 36, right: 12, top: 26, bottom: 24 }
const round = (value) => Math.round(value * 100) / 100
// 终点标签的文字带：基线以上 11px、以下 3px，上下再各留 2px 余量。
const LABEL_UP = 13
const LABEL_DOWN = 5
const textWidth = (text) => [...text].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e7f ? 12 : ch === ' ' ? 3.5 : 6.8), 0)

/**
 * 终点数值标签放在哪条基线上：先试点的上方、下方（紧贴数据点），文字带会碰到折线或出界就跳过；
 * 都不行就贴着这段折线的上沿（或下沿）放——按构造不会压线，又比挪到图顶更靠近终点。
 * xs / ys 是各数据点的坐标，text 是标签文字（用来估算宽度）。
 */
export function labelBaseline(xs, ys, text) {
  const last = ys.length - 1
  const yLast = ys[last]
  const left = Math.max(PAD.left, xs[last] - textWidth(text) - 4)
  const lineAt = (px) => {
    const t = ((px - PAD.left) / (WIDTH - PAD.left - PAD.right)) * last
    const i = Math.min(last - 1, Math.max(0, Math.floor(t)))
    const f = t - i
    return ys[i] * (1 - f) + ys[i + 1] * f
  }
  const lines = []
  for (let px = left; px <= xs[last]; px += 2) lines.push(lineAt(px))
  const top = Math.min(...lines)
  const bottom = Math.max(...lines)
  const clear = (baseline) => {
    if (baseline - LABEL_UP < 2 || baseline + LABEL_DOWN > HEIGHT - PAD.bottom) return false
    return lines.every((line) => line <= baseline - LABEL_UP || line >= baseline + LABEL_DOWN)
  }
  return [yLast - 8, yLast + 16, Math.max(15, top - 16), bottom + 18].find(clear) ?? 15
}

export default function LineChart({ points = [], unit = '', emptyText = '暂无数据', markLast = true }) {
  if (!points.length) return <p className="empty chart-empty">{emptyText}</p>
  const values = points.map((point) => point.value)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const plotW = WIDTH - PAD.left - PAD.right
  const plotH = HEIGHT - PAD.top - PAD.bottom
  const last = points.length - 1
  const xs = points.map((_, index) => PAD.left + (last ? (index / last) * plotW : plotW / 2))
  const ys = points.map((point) => (max === min ? PAD.top + plotH / 2 : PAD.top + plotH - ((point.value - min) / span) * plotH))
  const path = points.map((_, index) => `${index ? 'L' : 'M'}${xs[index].toFixed(1)} ${ys[index].toFixed(1)}`).join(' ')
  const lastText = `${round(points[last].value)}${unit}`
  const baseline = labelBaseline(xs, ys, lastText)
  // 标签被挤到折线上沿、离终点很远时，用一条细引线把它和终点连起来，免得被读成旁边那个峰的值。
  const detached = Math.abs(baseline - ys[last]) > 24
  // 点太密（一百多组）时圆点会连成一片把趋势盖住：只留折线，外加空心点与最后一个点。
  const dense = points.length > 40

  return (
    <svg className="chart" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="趋势折线图">
      <line className="chart-axis" x1={PAD.left} x2={WIDTH - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} />
      <line className="chart-axis" x1={PAD.left} x2={PAD.left} y1={PAD.top} y2={PAD.top + plotH} />
      <text className="chart-label" x={PAD.left - 5} y={PAD.top + 4} textAnchor="end">{round(max)}</text>
      <text className="chart-label" x={PAD.left - 5} y={PAD.top + plotH} textAnchor="end">{round(min)}</text>
      {last > 0 && <path className="chart-line" d={path} />}
      {points.map((point, index) =>
        dense && !point.unmarked && index !== last ? null : (
          <circle key={`${point.label}-${index}`} className={point.unmarked ? 'chart-dot is-unmarked' : 'chart-dot'} cx={xs[index]} cy={ys[index]} r="3" />
        ),
      )}
      <text className="chart-label" x={PAD.left} y={HEIGHT - 6}>{points[0].label}</text>
      {last > 0 && <text className="chart-label" x={WIDTH - PAD.right} y={HEIGHT - 6} textAnchor="end">{points[last].label}</text>}
      {last === 0 && <text className="chart-value" x={xs[0]} y={ys[0] - 8} textAnchor="middle">{lastText}</text>}
      {/* 多点时标出最新值：只看坐标轴的最大 / 最小值读不出「现在是多少」。位置避开折线，不压线。 */}
      {last > 0 && markLast && (
        <>
          {detached && <line className="chart-leader" x1={xs[last]} x2={xs[last]} y1={ys[last]} y2={baseline < ys[last] ? baseline + 4 : baseline - 12} />}
          <text className="chart-value" x={WIDTH - PAD.right} y={baseline} textAnchor="end">
            {lastText}
          </text>
        </>
      )}
    </svg>
  )
}
