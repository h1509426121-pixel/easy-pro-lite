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
  const painful = items.find(m => m.pause)
  if (painful) return '今天避免加重局部不适的高强度动作。'
  const high = items.filter(m => m.state === 'high')
  if (high.length) return high.slice(0,2).map(m => m.muscle).join('、') + (high.length > 2 ? '等部位' : '') + '今天建议减量'
  const middle = items.find(m => m.state === 'recovering')
  if (middle) return middle.muscle + '还在恢复，先热身评估'
  if (items.some(m => m.state === 'ready')) return globalCues.length ? '先轻量热身，根据今天的体感决定训练量' : '绿色部位可按计划尝试'
  return '继续照常记录，积累记录后自动评估'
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

function Detail({item, onClose, isIll, hasCues}) {
  const ref = useRef(null)
  useEffect(() => {
    const detail = ref.current
    detail.querySelector('button').focus({preventScroll:true})
    const viewport = detail.closest('.sheet-body')
    detail.scrollIntoView({block:viewport && detail.offsetHeight > viewport.clientHeight ? 'start' : 'nearest'})
  }, [item.muscle])
  const {lastSession, personalization} = item
  const recorded = item.observedLastSession || lastSession
  const summaryAdvice = isIll || item.pause || (hasCues && item.state === 'ready') ? null : {
    high:'减量或改练，避免力竭。', recovering:'轻重量热身，无不适再继续。',
    ready:'按计划尝试，有不适则减量或停止。', unknown:'数据不足，暂无法评估。',
  }[item.state]
  const advice = isIll ? '今天有生病记录，优先休息，暂缓高强度训练。'
    : hasCues && item.state === 'ready' ? '局部负荷较低，今天先轻量热身。若感觉乏力，减量或休息。'
    : item.advice
  return (
    <article className="mr-detail" ref={ref} aria-label={item.muscle + '详情'} aria-live="polite">
      <div className="mr-line">
        <h3 className="t-head">{item.muscle}</h3>
        <span className="mr-state" aria-label={item.pause ? '暂避高强度' : (hasCues ? localLabels : labels)[item.state]}><i data-state={item.state}/></span>
        <button className="icon-btn" onClick={onClose} aria-label="收起肌群详情"><Icon name="close" size={16}/></button>
      </div>
      <p className="mr-advice">{summaryAdvice || advice}</p>
      {recorded && <>
        <p className="mr-session t-sub">上次训练 <time>{recorded.day}</time></p>
        <div className="mr-stats-label t-cap">近7天记录</div>
        <div className="mr-stats mr-stats-compact">
          <span>主练<b>{item.observedDirect7d ?? item.direct7d} 组</b></span>
          <span>辅助<b>{item.observedSecondary7d ?? item.secondary7d} 组</b></span>
        </div>
      </>}
      {(recorded || item.dataGaps.length > 0 || item.evidence.length > 0) && <details className="more mr-detail-advanced">
        <summary>详细数据<Icon name="chevronDown" size={14}/></summary>
        <p className="t-sub">{advice}</p>
        {lastSession && <div className="mr-stats">
          <span>上次主练<b>{lastSession.direct} 组</b></span>
          <span>上次辅助<b>{lastSession.secondary} 组</b></span>
          <span>近7天刺激<b>{units(item.stimulus7d)} 点</b></span>
        </div>}
        {recorded && ((item.observedDirect7d ?? item.direct7d) !== item.direct7d || (item.observedSecondary7d ?? item.secondary7d) !== item.secondary7d) && <p className="t-cap">纳入恢复估算：主练 {item.direct7d} 组 · 辅助 {item.secondary7d} 组</p>}
        <div className="mr-line"><strong>判断依据</strong><span className="t-cap mr-confidence">{confidenceText[item.confidence]}</span></div>
        {item.evidence.length > 0 && <p className="t-sub">{item.evidence.join('，')}。</p>}
        {item.performances.length > 0 && <div className="mr-performances">
          <h4>动作表现</h4>
          {item.performances.slice(0,3).map((p,i) => <div key={i} className="mr-performance t-sub">
            <span>{p.name} · {p.role}</span><span>{p.intensity ? p.intensity + ' · ' : ''}{p.trend}</span>
          </div>)}
        </div>}
      {lastSession && <div className="mr-trends">
        <strong>每周平均刺激 · 较前一周期</strong>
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
      {item.dataGaps.length > 0 && <p className="t-cap">{item.dataGaps.join('。')}。</p>}
      </details>}
    </article>
  )
}

export default function MuscleReadiness({report,today}) {
  const [selected,select] = useState(null)
  const [expanded,setExpanded] = useState(false)
  const panel = useRef(null)
  const opener = useRef(null)
  const hasCues = report.isIll || report.globalCues.length > 0
  const legend = hasCues ? localLabels : labels
  function showDetail(name) {
    const active = panel.current.ownerDocument.activeElement
    opener.current = active?.matches('.mr-row, [data-muscle]') ? active : null
    select(name)
  }
  function closeDetail() {
    const target = opener.current?.isConnected ? opener.current :
      panel.current.querySelector('[data-muscle][tabindex][aria-pressed="true"], .mr-row[aria-pressed="true"]')
    select(null)
    target?.focus()
  }
  const item = report.items.find(m => m.muscle === selected)
  const states = Object.fromEntries(report.items.map(m => [m.muscle,m.state]))
  const relevant = report.items.filter(m => m.state !== 'unknown' || m.observed90d > 0 || m.localJointPain.length || m.sorenessToday > 0)
  return (
    <section className="mr-panel" ref={panel} aria-label="今日肌群状态">
      <div className="mr-intro">
        <div className="mr-line t-cap"><span>今日估算</span><time dateTime={today}>{Number(today.slice(5,7))}月{Number(today.slice(8))}日</time></div>
        <h3>{guidance(report)}</h3>
      </div>
      {report.globalCues.length > 0 && <p className="mr-context t-sub">{report.globalCues.join('。')}。图中颜色仅反映局部状态。</p>}
      <div className="mr-atlas">
        <div className="mr-figures">
          {['front','back'].map(side => <figure key={side}>
            <MuscleFigure side={side} states={states} selected={selected} onSelect={showDetail}/>
            <figcaption>{side==='front'?'正面':'背面'}</figcaption>
          </figure>)}
        </div>
        <div className="mr-key">{Object.entries(legend).map(([state,text]) =>
          <span className="mr-state" key={state}><i data-state={state}/>{text}</span>)}</div>
      </div>
      {item ? <Detail key={item.muscle} item={item} onClose={closeDetail} isIll={report.isIll} hasCues={hasCues}/> :
        <p className="mr-hint t-cap">点按肌群</p>}
      <div className="mr-line mr-list-head">
        <h3 className="t-head">{expanded ? '全部肌群' : '近期训练'}</h3>
        <button className="text-btn" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
          {expanded?'收起':'全部肌群'}<Icon name={expanded?'minus':'chevronDown'} size={15}/>
        </button>
      </div>
      {(expanded ? report.items : relevant.slice(0,4)).map(m => (
        <button className="mr-row" key={m.muscle} onClick={()=>showDetail(m.muscle)} aria-pressed={selected===m.muscle}>
          <i data-state={m.state}/><span>{m.muscle}</span>
          <span className="t-sub">{m.pause ? '暂避高强度' : legend[m.state]}</span><Icon name="chevron" size={16}/>
        </button>
      ))}
      {!expanded && !relevant.length && <p className="t-sub">暂无足够训练记录。</p>}
      <details className="more mr-method">
        <summary>恢复与数据<Icon name="chevronDown" size={14}/></summary>
        {(report.unmappedSets > 0 || report.incompleteSets > 0) && <p className="t-sub">部分记录未参与评估。</p>}
        {report.unmappedSets > 0 && <p className="t-cap">近28天 {report.unmappedSets} 组未映射。</p>}
        {report.incompleteSets > 0 && <p className="t-cap">近28天 {report.incompleteSets} 组信息不完整或待确认。</p>}
        <p className="t-sub">主练按 1、辅助按 0.5 计入刺激点，再按相对负荷、次数、动作和余力调整。刺激点用于比较同一肌群的训练量。</p>
        <p className="t-sub">每组影响随时间减弱。余力可以不填，只有足够的同重量记录时才会保守估计。</p>
        <p className="t-sub">系统比较同动作、同器械、负荷相近时，不同休息间隔后的表现。只有后续记录反复验证个人估计更合适时才微调。单次退步或主动减量不足以判断恢复变慢。</p>
        <p className="t-sub">趋势比较相邻两个等长周期的已记录刺激，差异在一成内视为持平。缺少任一周期的记录时显示“缺对照”。记录不全时，周均值可能偏低。</p>
        <p className="t-cap">{report.disclaimer}</p>
      </details>
    </section>
  )
}
