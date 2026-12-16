import { listDate, localDate } from '../core/date.js'
import Icon from './Icon.jsx'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

/** 某个月的日历格（周一起始）：前面补空格，后面是 'YYYY-MM-DD'。 */
export function monthCells(month) {
  const [year, m] = month.split('-').map(Number)
  const leading = (new Date(year, m - 1, 1).getDay() + 6) % 7
  const total = new Date(year, m, 0).getDate()
  const cells = Array.from({ length: leading }, () => '')
  for (let day = 1; day <= total; day += 1) cells.push(`${month}-${String(day).padStart(2, '0')}`)
  return cells
}

/** 月份整体前后挪：'2026-12' 往后一个月是 '2027-01'。 */
export function shiftMonth(month, delta) {
  const [year, m] = month.split('-').map(Number)
  const date = new Date(year, m - 1 + delta, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

const monthLabel = (month) => {
  const [year, m] = month.split('-')
  return `${year}年${Number(m)}月`
}

/**
 * 月历网格：周一起始的 7 列，头部用 < 上月 / 下月 > 两个按钮翻月（不用原生下拉框），颜色全走浅 / 深两套变量。
 * marks: { 'YYYY-MM-DD': { sets: [...], sports: [...] } }——所有有训练记录的日子统一一颗活力黄圆点，不按类型或完成度分级。
 * value 传入时，选中那天铺浅黄圆角矩形 + 墨黑数字（今天仍保留深黄字）；onlyMarked 为真时只有打过卡的日子可点（训练历史用）。
 */
export default function MonthCalendar({ month, onMonth, value = '', onPick, marks = {}, today = localDate(), maxMonth = '', onlyMarked = false, label = '打卡月历' }) {
  return (
    <div className="cal" role="group" aria-label={label}>
      <div className="cal-head">
        <button type="button" className="icon-btn is-quiet" aria-label="上个月" onClick={() => onMonth(shiftMonth(month, -1))}><Icon name="back" size={16} /></button>
        <strong className="cal-title">{monthLabel(month)}</strong>
        <button type="button" className="icon-btn is-quiet" aria-label="下个月" disabled={Boolean(maxMonth) && month >= maxMonth} onClick={() => onMonth(shiftMonth(month, 1))}><Icon name="chevron" size={16} /></button>
      </div>
      <div className="cal-grid">
        {WEEKDAYS.map((name) => <span key={name} className="cal-weekday">{name}</span>)}
        {monthCells(month).map((day, index) => {
          if (!day) return <span key={`blank-${index}`} className="cal-cell" />
          const mark = marks[day]
          const kind = mark ? (mark.sets.length ? 'sets' : 'sports') : ''
          const classes = ['cal-cell', kind ? `is-${kind}` : '', day === today ? 'is-today' : '', day === value ? 'is-selected' : ''].filter(Boolean).join(' ')
          const text = Number(day.slice(8))
          // 数字单独包一层、固定居中；打点圆点走绝对定位，结构上有 / 没有点、是否选中都一样。
          if (!onPick || (onlyMarked && !kind)) return <span key={day} className={classes}><span className="cal-num">{text}</span></span>
          const spoken = [listDate(day), kind === 'sets' ? `力量训练 ${mark.sets.length} 组` : kind === 'sports' ? '只有其它运动' : ''].filter(Boolean).join('，')
          return (
            <button key={day} type="button" className={classes} onClick={() => onPick(day)} aria-label={spoken} aria-pressed={value ? day === value : undefined}>
              <span className="cal-num">{text}</span>
              {kind && <i className="cal-dot" />}
            </button>
          )
        })}
      </div>
    </div>
  )
}
