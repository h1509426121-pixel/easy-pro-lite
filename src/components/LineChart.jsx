// 原生 SVG 折线图：points 为 [{ label, value, unmarked }]，空心点表示未标器械的历史记录。

const WIDTH = 320
const HEIGHT = 180
const PAD = { left: 36, right: 12, top: 14, bottom: 24 }
const round = (value) => Math.round(value * 100) / 100

export default function LineChart({ points = [], unit = '', emptyText = '暂无数据', markLast = true }) {
  if (!points.length) return <p className="empty">{emptyText}</p>
  const values = points.map((point) => point.value)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const plotW = WIDTH - PAD.left - PAD.right
  const plotH = HEIGHT - PAD.top - PAD.bottom
  const last = points.length - 1
  const x = (index) => PAD.left + (last ? (index / last) * plotW : plotW / 2)
  const y = (value) => (max === min ? PAD.top + plotH / 2 : PAD.top + plotH - ((value - min) / span) * plotH)
  const path = points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)} ${y(point.value).toFixed(1)}`).join(' ')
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
          <circle key={`${point.label}-${index}`} className={point.unmarked ? 'chart-dot is-unmarked' : 'chart-dot'} cx={x(index)} cy={y(point.value)} r="3" />
        ),
      )}
      <text className="chart-label" x={PAD.left} y={HEIGHT - 6}>{points[0].label}</text>
      {last > 0 && <text className="chart-label" x={WIDTH - PAD.right} y={HEIGHT - 6} textAnchor="end">{points[last].label}</text>}
      {last === 0 && <text className="chart-value" x={x(0)} y={y(points[0].value) - 8} textAnchor="middle">{round(points[0].value)}{unit}</text>}
      {/* 多点时标出最新值：只看坐标轴的最大 / 最小值读不出「现在是多少」。点贴着顶时文字改放到点的下方。 */}
      {last > 0 && markLast && (
        <text className="chart-value" x={WIDTH - PAD.right} y={y(points[last].value) < PAD.top + 12 ? y(points[last].value) + 16 : y(points[last].value) - 8} textAnchor="end">
          {round(points[last].value)}{unit}
        </text>
      )}
    </svg>
  )
}
