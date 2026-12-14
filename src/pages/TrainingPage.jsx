import { useState } from 'react'

import TodayView from './TodayView.jsx'
import WeekPlanView from './WeekPlanView.jsx'

/** 「训练」页：今日 / 周计划。 */
export default function TrainingPage(props) {
  const [view, setView] = useState('today')
  return (
    <div className="page-inner stack">
      <div className="segmented" role="tablist" aria-label="训练视图">
        <button type="button" role="tab" aria-selected={view === 'today'} className={view === 'today' ? 'is-active' : ''} onClick={() => setView('today')}>今日</button>
        <button type="button" role="tab" aria-selected={view === 'week'} className={view === 'week' ? 'is-active' : ''} onClick={() => setView('week')}>周计划</button>
      </div>
      {view === 'today' ? <TodayView {...props} /> : <WeekPlanView openPicker={props.openPicker} />}
    </div>
  )
}
