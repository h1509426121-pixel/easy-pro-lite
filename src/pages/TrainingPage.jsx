import TodayView from './TodayView.jsx'
import WeekPlanView from './WeekPlanView.jsx'

/** 「训练」的两屏：今日与周计划并排放在横向轨道里（顶部分段器由 App 渲染并联动）。 */
export default function TrainingPage({ screen, ...props }) {
  const visible = (index) => (screen === undefined ? false : screen !== index)
  return (
    <>
      <section className="panel" inert={visible(0)} aria-hidden={visible(0)}>
        <div className="page-inner stack">
          <TodayView {...props} />
        </div>
      </section>
      <section className="panel" inert={visible(1)} aria-hidden={visible(1)}>
        <div className="page-inner stack">
          <WeekPlanView openPicker={props.openPicker} openPlanImport={props.openPlanImport} />
        </div>
      </section>
    </>
  )
}
