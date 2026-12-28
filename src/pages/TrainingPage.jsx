import { useLayoutEffect } from 'react'
import TodayView from './TodayView.jsx'
import WeekPlanView from './WeekPlanView.jsx'
import { SCREEN, isTrainingScreen, trainingTabProgress } from '../core/navigation.js'

/** 训练模块仅有一份固定二级导航，位于横滑轨道外。 */
export function TrainingTabs({ active, onScreen, navRef, weekMenuRef }) {
  useLayoutEffect(() => {
    if (!navRef?.current) return
    navRef.current.dataset.following = 'false'
    navRef.current.style.setProperty('--tab-progress', String(trainingTabProgress(active)))
  }, [active, navRef])
  const hidden=!isTrainingScreen(active)
  return (
    <div className="training-nav" data-hidden={hidden} inert={hidden} aria-hidden={hidden}>
      <nav ref={navRef} className="text-tabs" data-active={active===SCREEN.WEEK?1:0} role="tablist" aria-label="训练视图">
        <button type="button" role="tab" aria-selected={active === SCREEN.TODAY} className={active === SCREEN.TODAY ? 'is-active' : ''} onClick={() => onScreen?.(SCREEN.TODAY)}>今日训练</button>
        <button type="button" role="tab" aria-selected={active === SCREEN.WEEK} className={active === SCREEN.WEEK ? 'is-active' : ''} onClick={() => onScreen?.(SCREEN.WEEK)}>周计划</button>
      </nav>
      <div className="week-menu-slot" ref={weekMenuRef} />
    </div>
  )
}

/** 今日与周计划各自保留滚动位置，顶部导航由 App 在轨道外渲染。 */
export default function TrainingPage({ screen, initialPlanIntent, onPlanIntentConsumed, planSetupEligible, onGoToday, ...props }) {
  const visible = (index) => (screen === undefined ? false : screen !== index)
  return (
    <>
      <section className="panel" data-screen="today" inert={visible(SCREEN.TODAY)} aria-hidden={visible(SCREEN.TODAY)}>
        <div className="page-inner stack">
          <TodayView {...props} />
        </div>
      </section>
      <section className="panel" data-screen="week" inert={visible(SCREEN.WEEK)} aria-hidden={visible(SCREEN.WEEK)}>
        <div className="page-inner stack">
          <WeekPlanView layers={props.layers} openPicker={props.openPicker} openPlanImport={props.openPlanImport}
            initialPlanIntent={screen===SCREEN.WEEK?initialPlanIntent:undefined} onPlanIntentConsumed={onPlanIntentConsumed}
            planViewActive={screen===SCREEN.WEEK} weekMenuTarget={props.weekMenuTarget} localWeekFiles={props.localWeekFiles} onGoToday={onGoToday} showPlanSetup={planSetupEligible} planSetupEligible={planSetupEligible} />
        </div>
      </section>
    </>
  )
}
