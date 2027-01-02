import { useMemo, useState } from 'react'

import { localDate } from '../core/date.js'
import { isPendingTrainingSet } from '../core/dataProgress.js'
import { historyDays } from '../core/stats.js'
import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'
import MonthCalendar from './MonthCalendar.jsx'
import { Sheet } from './Sheet.jsx'

/**
 * 统一日期选择弹层：全站不再用原生日期输入框。
 * 点一下日期就选定并关闭；没有「清除」——空日期会写出一条没有日期的记录。
 * 打卡圆点跟着当前训练人走：所有有训练记录的日子一律同一颗活力黄圆点，不按训练类型分级。
 * 先关弹层再回调，保证弹层栈不会把后开的弹层一起关掉。
 */
export default function DateSheet({ value, onPick, onClose, open, title = '选择日期', todayOverride, maxDay, showTrainingMarks = true }) {
  const { document, profile } = useStore()
  const today = todayOverride || localDate()
  const [month, setMonth] = useState(() => (value || today).slice(0, 7))
  const marks = useMemo(() => Object.fromEntries(historyDays(document, profile.id).map(entry => [entry.day,{...entry,sets:entry.sets.filter(set=>!isPendingTrainingSet(set))}])), [document, profile.id])
  const choose = (day) => {
    if(maxDay && day>maxDay)return
    onClose()
    onPick(day)
  }

  return (
    <Sheet open={open} onClose={onClose} label={title}>
      <header className="sheet-head">
        <h2 className="t-head">{title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      <div className="sheet-body">
        <MonthCalendar month={month} onMonth={setMonth} value={value} onPick={choose} marks={showTrainingMarks?marks:{}} today={today} label={title} maxMonth={maxDay?.slice(0,7)||''} maxDay={maxDay} />
        {showTrainingMarks && <p className="cal-legend"><i className="cal-legend-dot" />有训练记录</p>}
        <button type="button" className="btn btn-ghost block" disabled={value === today && month === today.slice(0, 7)} onClick={() => choose(today)}>回到今天</button>
      </div>
    </Sheet>
  )
}
