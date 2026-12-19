import { useLayoutEffect } from 'react'
import TodayView from './TodayView.jsx'
import WeekPlanView from './WeekPlanView.jsx'

/** 训练模块仅有一份固定二级导航，位于横滑轨道外。 */
export function TrainingTabs({ active, onScreen, navRef }) {
  useLayoutEffect(() => {
    if (!navRef?.current) return
    navRef.current.dataset.following = 'false'
    navRef.current.style.setProperty('--tab-progress', String(Math.min(1, active)))
  }, [active, navRef])
  return (
    <div className="training-nav" data-hidden={active > 1} inert={active > 1} aria-hidden={active > 1}>
      <nav ref={navRef} className="text-tabs" data-active={active} role="tablist" aria-label="训练视图">
        <button type="button" role="tab" aria-selected={active === 0} className={active === 0 ? 'is-active' : ''} onClick={() => onScreen?.(0)}>今日训练</button>
        <button type="button" role="tab" aria-selected={active === 1} className={active === 1 ? 'is-active' : ''} onClick={() => onScreen?.(1)}>周计划</button>
      </nav>
    </div>
  )
}

/** 今日与周计划各自保留滚动位置，顶部导航由 App 在轨道外渲染。 */
export default function TrainingPage({ screen, ...props }) {
  const visible = (index) => (screen === undefined ? false : screen !== index)
  return (
    <>
      <section className="panel" data-screen="today" inert={visible(0)} aria-hidden={visible(0)}>
        <div className="page-inner stack">
          <TodayView {...props} />
        </div>
      </section>
      <section className="panel" data-screen="week" inert={visible(1)} aria-hidden={visible(1)}>
        <div className="page-inner stack">
          <WeekPlanView layers={props.layers} openPicker={props.openPicker} openPlanImport={props.openPlanImport} />
        </div>
      </section>
    </>
  )
}
