import TodayView from './TodayView.jsx'
import WeekPlanView from './WeekPlanView.jsx'

/** 二级导航随所属训练屏滑动，纵向滚动时吸顶；不会改变全局页头或横滑轨道的尺寸。 */
function TrainingTabs({ active, onScreen }) {
  return (
    <div className="training-nav">
      <nav className="text-tabs" role="tablist" aria-label="训练视图">
        <button type="button" role="tab" aria-selected={active === 0} className={active === 0 ? 'is-active' : ''} onClick={() => onScreen?.(0)}>今日训练</button>
        <button type="button" role="tab" aria-selected={active === 1} className={active === 1 ? 'is-active' : ''} onClick={() => onScreen?.(1)}>周计划</button>
      </nav>
    </div>
  )
}

/** 今日与周计划各自保留滚动位置；导航属于训练屏，不占用地图或数据的空间。 */
export default function TrainingPage({ screen, onScreen, ...props }) {
  const visible = (index) => (screen === undefined ? false : screen !== index)
  return (
    <>
      <section className="panel" data-screen="today" inert={visible(0)} aria-hidden={visible(0)}>
        <TrainingTabs active={0} onScreen={onScreen} />
        <div className="page-inner stack">
          <TodayView {...props} />
        </div>
      </section>
      <section className="panel" data-screen="week" inert={visible(1)} aria-hidden={visible(1)}>
        <TrainingTabs active={1} onScreen={onScreen} />
        <div className="page-inner stack">
          <WeekPlanView openPicker={props.openPicker} openPlanImport={props.openPlanImport} />
        </div>
      </section>
    </>
  )
}
