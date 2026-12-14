import { useState } from 'react'

import TodayView from './TodayView.jsx'
import WeekPlanView from './WeekPlanView.jsx'

/** 「训练」页：顶部切换 今日 / 每周。 */
export default function TrainingPage(props) {
  const [view, setView] = useState('today')
  return (
    <div className="page-inner">
      <div className="segmented" role="tablist" aria-label="训练视图">
        <button type="button" role="tab" aria-selected={view === 'today'} className={view === 'today' ? 'is-active' : ''} onClick={() => setView('today')}>今日</button>
        <button type="button" role="tab" aria-selected={view === 'week'} className={view === 'week' ? 'is-active' : ''} onClick={() => setView('week')}>每周</button>
      </div>
      {view === 'today' ? <TodayView {...props} /> : <WeekPlanView />}
    </div>
  )
}
