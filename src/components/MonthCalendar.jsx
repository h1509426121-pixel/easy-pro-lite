import { useRef } from 'react'
import { suppressGestureClick } from '../core/gestureClick.js'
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

/** 横滑换月：位移或短距离快甩才翻月，严格遵守前后边界。 */
export function monthSwipeTarget(month, dx, ms, minMonth = '', maxMonth = '') {
  if (Math.abs(dx) < 48 && !(Math.abs(dx) >= 24 && Math.abs(dx) / Math.max(1, ms) >= 0.5)) return month
  const next = shiftMonth(month, dx < 0 ? 1 : -1)
  return (minMonth && next < minMonth) || (maxMonth && next > maxMonth) ? month : next
}

const monthLabel = (month) => {
  const [year, m] = month.split('-')
  return `${year}年${Number(m)}月`
}

/** 月历导航可单独放在滚动区外：训练历史滚得再深也能直接换月，日期选择弹层保持原样。 */
export function MonthNavigation({ month, onMonth, minMonth = '', maxMonth = '', onOpenMonthPicker }) {
  return (
    <div className="cal-head">
      <button type="button" className="icon-btn is-quiet" aria-label="上个月" disabled={Boolean(minMonth) && month <= minMonth} onClick={() => onMonth(shiftMonth(month, -1))}><Icon name="back" size={16} /></button>
      {onOpenMonthPicker ? (
        <button type="button" className="cal-title cal-title-btn" onClick={onOpenMonthPicker} aria-label={`${monthLabel(month)}，选择年月`} aria-expanded={false}>{monthLabel(month)}<Icon name="chevronDown" size={14} /></button>
      ) : <strong className="cal-title">{monthLabel(month)}</strong>}
      <button type="button" className="icon-btn is-quiet" aria-label="下个月" disabled={Boolean(maxMonth) && month >= maxMonth} onClick={() => onMonth(shiftMonth(month, 1))}><Icon name="chevron" size={16} /></button>
    </div>
  )
}

/**
 * 月历网格：周一起始的 7 列；所有有训练记录的日子统一一颗活力黄圆点。
 * value 传入时为选中态；今天与训练圆点彼此独立。onlyMarked 为真时只有打过卡的日子可点。
 */
export default function MonthCalendar({ month, onMonth, value = '', onPick, marks = {}, today = localDate(), minMonth = '', maxMonth = '', onlyMarked = false, maxDay, label = '打卡月历', showNavigation = true }) {
  const swipe = useRef(null)
  const start = (event) => {
    if (!onMonth || event.isPrimary === false || (event.pointerType === 'mouse' && event.button !== 0)) return
    swipe.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: performance.now(), moving: false }
  }
  const move = (event) => {
    const g = swipe.current
    if (!g || g.id !== event.pointerId) return
    const dx = event.clientX - g.x, dy = event.clientY - g.y
    if (!g.moving) {
      if (Math.abs(dy) >= 8 && Math.abs(dy) >= Math.abs(dx)) { swipe.current = null; return }
      if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy)) return
      g.moving = true
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* 系统已取消 */ }
    }
    event.stopPropagation()
    const node = event.currentTarget
    const next = shiftMonth(month, dx < 0 ? 1 : -1)
    const atEdge = (minMonth && next < minMonth) || (maxMonth && next > maxMonth)
    node.dataset.swiping = 'true'
    node.style.setProperty('--cal-drag', `${Math.max(-80, Math.min(80, dx * (atEdge ? .15 : .55)))}px`)
  }
  const finish = (event, cancelled = false) => {
    const g = swipe.current
    if (!g || g.id !== event.pointerId) return
    swipe.current = null
    if (!g.moving) return
    suppressGestureClick(event)
    event.stopPropagation()
    const node = event.currentTarget
    delete node.dataset.swiping
    node.style.removeProperty('--cal-drag')
    if (!cancelled) {
      const next = monthSwipeTarget(month, event.clientX - g.x, performance.now() - g.start, minMonth, maxMonth)
      if (next !== month) onMonth?.(next)
    }
  }
  return (
    <div className="cal" role="group" aria-label={label}>
      {showNavigation && <MonthNavigation month={month} onMonth={onMonth} minMonth={minMonth} maxMonth={maxMonth} />}
      <div className="cal-grid" onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => { if (event.target === event.currentTarget) finish(event, true) }} onPointerLeave={event => { if (!swipe.current?.moving) finish(event, true) }}>
        {WEEKDAYS.map((name) => <span key={name} className="cal-weekday">{name}</span>)}
        {monthCells(month).map((day, index) => {
          if (!day) return <span key={`blank-${index}`} className="cal-cell" />
          const mark = marks[day]
          const current = day === today ? 'date' : undefined
          const kind = mark?.sets.length ? 'sets' : mark?.sports.length ? 'sports' : ''
          const classes = ['cal-cell', kind ? `is-${kind}` : '', day === today ? 'is-today' : '', day === value ? 'is-selected' : ''].filter(Boolean).join(' ')
          const text = Number(day.slice(8))
          // 数字单独包一层、固定居中；打点圆点走绝对定位，结构上有 / 没有点、是否选中都一样。
          if (!onPick || (onlyMarked && !mark)) return <span key={day} className={classes} aria-current={current}><span className="cal-num">{text}</span>{kind && <i className="cal-dot" />}</span>
          const spoken = [listDate(day), kind === 'sets' ? `力量训练 ${mark.sets.length} 组` : kind === 'sports' ? '只有其他运动' : mark ? '有历史记录' : ''].filter(Boolean).join('，')
          return (
            <button key={day} type="button" className={classes} disabled={Boolean(maxDay && day>maxDay)} onClick={() => onPick(day)} aria-label={spoken} aria-current={current} aria-pressed={value ? day === value : undefined}>
              <span className="cal-num">{text}</span>
              {kind && <i className="cal-dot" />}
            </button>
          )
        })}
      </div>
    </div>
  )
}
