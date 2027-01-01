import { useEffect, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import MuscleFigure from './MuscleFigure.jsx'
import './muscle-readiness.css'

const labels = { ready:'可按计划尝试', recovering:'恢复中', high:'建议减量', unknown:'数据不足' }
const localLabels = { ...labels, ready:'负荷较低', high:'负荷较高' }
const confidenceText = {low:'参考有限', medium:'可信度中等', high:'记录较充分'}
const units = value => Number(value.toFixed(1))

function guidance({items,isIll,globalCues}) {
  if (isIll) return '今天优先休息，身体好转后再恢复训练。'
  const painful = items.filter(m => m.pause)
  if (painful.length) return painful.slice(0,2).map(m=>m.muscle).join('、') + (painful.length > 2 ? '等部位' : '') + '不适，暂避相关高强度动作'
  const high = items.filter(m => m.state === 'high')
  if (high.length) return high.slice(0,2).map(m => m.muscle).join('、') + (high.length > 2 ? '等部位' : '') + '今天建议减量'
  const middle = items.find(m => m.state === 'recovering')
  if (middle) return middle.muscle + '还在恢复，先热身评估'
  if (items.some(m => m.state === 'ready')) return globalCues.length ? '先轻量热身，根据今天的体感决定训练量' : '绿色部位可按计划尝试'
  return '数据不足，暂无法判断'
}

function IntervalEvidence({learning}) {
  const label = !learning.applied ? '沿用基础估计'
    : learning.direction === 'longer' ? '个人间隔估计略长' : '个人间隔估计略短'
  return (
    <div className="mr-interval">
      <div className="mr-line">
        <strong>{label}</strong>
        {learning.samples > 0 && <span className="t-cap">
          可比记录 {learning.samples} 次{learning.validationDays > 0 && ` · 其中复核 ${learning.validationDays} 次`}
        </span>}
      </div>
      <p className="t-sub">{learning.reason}</p>
    </div>
  )
}

// Show the model's own evidence, prioritising a reported local symptom or
// a decline over generic status restatements. No new medical inference.
const usefulEvidence = item => item.evidence.filter(text => !text.startsWith('综合训练量与间隔'))
const primaryEvidence = item => {
  const evidence = usefulEvidence(item)
  const priority = text => /不适|酸痛|持续下降/.test(text) ? 0 : text.startsWith('上次') ? 1 : 2
  return evidence.map((text,index)=>({text,index})).sort((a,b)=>priority(a.text)-priority(b.text)||a.index-b.index).map(row=>row.text)
}

const stateText = (item, legend) => item.pause ? '暂避高强度' : legend[item.state]

function revealDetail(detail) {
  if (!detail) return
  detail.querySelector('button').focus({preventScroll:true})
  const viewport = detail.closest('.sheet-body')
  detail.scrollIntoView({block:viewport && detail.offsetHeight > viewport.clientHeight ? 'start' : 'nearest'})
}

function Detail({item, onClose, isIll, hasCues, today}) {
  const ref = useRef(null)
  useEffect(() => { revealDetail(ref.current) }, [item.muscle])
  const {lastSession, personalization} = item
  const recorded = item.observedLastSession || lastSession
  const direct = item.observedDirect7d ?? item.direct7d
  const secondary = item.observedSecondary7d ?? item.secondary7d
  const estimateDiffers = recorded && (direct !== item.direct7d || secondary !== item.secondary7d)
  const stateLabel = stateText(item, hasCues ? localLabels : labels)
  // The badge already says to pause. Keep the symptom and escalation guidance.
  const advice = item.pause ? item.advice.replace('，暂避相关高强度动作。', '。')
    : isIll ? '今天优先休息。'
    : hasCues && item.state === 'ready' ? '先轻量热身，乏力时减量或休息。'
    : { high:'减量或改练，避免力竭。', recovering:'轻重量热身，无不适再继续。' }[item.state]
  const evidence = primaryEvidence(item)
  const recentDate = recorded?.day === today ? '今天' : recorded?.day
  return (
    <article className="mr-detail" ref={ref} aria-label={item.muscle + '详情'} aria-live="polite">
      <div className="mr-line">
        <h3 className="t-head">{item.muscle}</h3>
        <span className="mr-state"><i data-state={item.state}/>{stateLabel}</span>
        <button className="icon-btn" onClick={onClose} aria-label="收起肌群详情"><Icon name="close" size={16}/></button>
      </div>
      {advice && <p className="mr-advice">{advice}</p>}
      {recorded && <>
        <p className="mr-session t-sub">上次训练 <time dateTime={recorded.day}>{recentDate}</time></p>
        <div className="mr-stats-label t-cap">近7天记录</div>
        <div className="mr-stats mr-stats-compact">
          <span>主练<b>{direct} 组</b></span>
          <span>辅助<b>{secondary} 组</b></span>
        </div>
        {estimateDiffers && <p className="t-cap">纳入恢复估算：主练 {item.direct7d} 组 · 辅助 {item.secondary7d} 组</p>}
      </>}
      {(recorded || item.dataGaps.length > 0 || evidence.length > 0) && <details className="more mr-detail-advanced">
        <summary>判断依据<Icon name="chevronDown" size={14}/></summary>
        <div className="mr-evidence">
          {item.lastTraining && recorded?.day !== item.lastTraining.day &&
            <p className="t-cap">估算记录截至 <time dateTime={item.lastTraining.day}>{item.lastTraining.day}</time></p>}
          {evidence.slice(0,2).map(text => <p className="t-sub" key={text}>{text}。</p>)}
          <span className="t-cap mr-confidence">{confidenceText[item.confidence]}</span>
        </div>
        {evidence.length > 2 && <details className="more"><summary>其他依据<Icon name="chevronDown" size={14}/></summary>{evidence.slice(2).map(text=><p className="t-sub" key={text}>{text}。</p>)}</details>}
        {lastSession && <div className="mr-stats">
          <span>上次主练<b>{lastSession.direct} 组</b></span>
          <span>上次辅助<b>{lastSession.secondary} 组</b></span>
          <span>近7天刺激<b>{units(item.stimulus7d)} 点</b></span>
        </div>}
        {lastSession && <div className="mr-trends">
          <strong>周均刺激 · 较前期</strong>
          {[7,28,90].map(days => {
            const avg = item['stimulus'+days+'d'] * 7 / days
            const peak = Math.max(item.stimulus7d, item.stimulus28d/4, item.stimulus90d*7/90, 1)
            return <div key={days}><span>近{days}天</span>
              <span className="mr-track"><i style={{width: (100 * avg / peak) + '%'}}/></span>
              <span>{units(avg)} 点</span><span>{item.trends[days]}</span>
            </div>
          })}
        </div>}
        {lastSession && personalization && <IntervalEvidence learning={personalization}/>}
        {item.dataGaps.length > 0 && <details className="more"><summary>记录完整性<Icon name="chevronDown" size={14}/></summary>{item.dataGaps.map(gap=><p className="t-cap" key={gap}>{gap}。</p>)}</details>}
      </details>}
      {item.performances.length > 0 && <details className="more mr-performance-advanced">
        <summary>训练表现<Icon name="chevronDown" size={14}/></summary>
        {item.performances.map((p,i) => <div key={i} className="mr-performance t-sub">
          <span>{p.name} · {p.role}</span><span>{p.intensity ? p.intensity + ' · ' : ''}{p.trend}</span>
        </div>)}
      </details>}
    </article>
  )
}

export default function MuscleReadiness({report,today,trainingSummary}) {
  const [selected,select] = useState(null)
  const [expanded,setExpanded] = useState(false)
  const panel = useRef(null)
  const opener = useRef(null)
  const hasCues = report.isIll || report.globalCues.length > 0
  const legend = hasCues ? localLabels : labels
  function showDetail(name, trigger) {
    // Mirrored paths share a single keyboard stop in each figure.
    opener.current = trigger.closest('[aria-hidden="true"]')
      ? trigger.ownerSVGElement?.querySelector('[data-muscle="' + name + '"][tabindex]')
      : trigger
    if (name === selected) revealDetail(panel.current.querySelector('.mr-detail'))
    else select(name)
  }
  function closeDetail() {
    const target = opener.current?.isConnected ? opener.current :
      panel.current.querySelector('[data-muscle][tabindex][aria-pressed="true"], .mr-row[aria-pressed="true"]')
    select(null)
    target?.focus()
  }
  const item = report.items.find(m => m.muscle === selected)
  const areas = Object.fromEntries(report.items.map(m => [m.muscle, {state:m.state, label:stateText(m, legend)}]))
  const relevant = report.items.filter(m => m.state !== 'unknown' || m.observed90d > 0 || m.localJointPain.length || m.sorenessToday > 0)
  return (
    <section className="mr-panel" ref={panel} aria-label="今日肌群状态">
      <div className="mr-intro">
        <div className="mr-line t-cap"><span>今日建议</span><time dateTime={today}>{Number(today.slice(5,7))}月{Number(today.slice(8))}日</time></div>
        <h3>{guidance(report)}</h3>
      </div>
      {report.globalCues.length > 0 && <p className="mr-context t-sub">{report.globalCues.map(cue=>cue.replace('（全身因素）','').replace('，仅作全身参考','')).join('。')}。颜色仅反映局部状态。</p>}
      <div className="mr-atlas">
        <div className="mr-figures">
          {['front','back'].map(side => <figure key={side}>
            <MuscleFigure side={side} areas={areas} selected={selected} onSelect={showDetail}/>
            <figcaption>{side==='front'?'正面':'背面'}</figcaption>
          </figure>)}
        </div>
        <div className="mr-key">{Object.entries(legend).map(([state,text]) =>
          <span className="mr-state" key={state}><i data-state={state}/>{text}</span>)}</div>
      </div>
      {item ? <Detail key={item.muscle} item={item} onClose={closeDetail} isIll={report.isIll} hasCues={hasCues} today={today}/> : null}
      <div className="mr-line mr-list-head">
        {(expanded || relevant.length > 0) && <h3 className="t-head">{expanded ? '全部肌群' : '近期肌群'}</h3>}
        <button className="text-btn" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
          {expanded?'收起':'全部肌群'}<Icon name={expanded?'minus':'chevronDown'} size={15}/>
        </button>
      </div>
      {(expanded ? report.items : relevant.slice(0,4)).map(m => (
        <button className="mr-row" key={m.muscle} onClick={event=>showDetail(m.muscle,event.currentTarget)} aria-pressed={selected===m.muscle}>
          <i data-state={m.state}/><span>{m.muscle}</span>
          <span className="t-sub">{stateText(m, legend)}</span><Icon name="chevron" size={16}/>
        </button>
      ))}
      {/* The two counters are disjoint in muscleFatigue. Surface each once;
          never total or combine them with the all-history quality report. */}
      {(report.unmappedSets > 0 || report.incompleteSets > 0) && <div className="mr-notices" role="status">
        {report.incompleteSets > 0 && <p className="t-cap">近28天{report.incompleteSets}组缺项或待确认，未计入评估。</p>}
        {report.unmappedSets > 0 && <p className="t-cap">近28天{report.unmappedSets}组动作未关联肌群，未计入评估。</p>}
      </div>}
      <details className="more mr-method">
        <summary>恢复与数据<Icon name="chevronDown" size={14}/></summary>
        {trainingSummary}
        <p className="t-sub">按训练量、强度和间隔估算。<br/>仅供训练参考，不替代医疗诊断。</p>
        <p className="t-cap">热身若疼痛或发力异常，减量或停止。</p>
        <details className="more"><summary>估算方法<Icon name="chevronDown" size={14}/></summary>
          <p className="t-cap">刺激点仅用于比较同一肌群。主练按1、辅助按0.5，并随负荷、次数、动作及余力调整。</p>
          <p className="t-cap">训练影响随时间减弱。余力未填时保守估计，不假设力竭。</p>
          <p className="t-cap">个人间隔根据同动作、同器械的近似负荷反复验证；单次退步或减量不代表恢复变慢。</p>
          <p className="t-cap">趋势比较相邻等长周期，差异在一成内为持平；缺少记录显示缺对照，周均值可能偏低。</p>
        </details>
      </details>
    </section>
  )
}
