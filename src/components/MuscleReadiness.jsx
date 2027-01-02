import {ChoiceField} from './InlineControl.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import MuscleFigure from './MuscleFigure.jsx'
import { MUSCLE_GROUPS, musclesForMovement } from '../core/muscleMap.js'
import { recoveryTrendGroups, recoveryMovementLabels, recoveryContextKey, movementListLabels, historySetText } from './recordPresentation.js'
import { listDate } from '../core/date.js'
import './muscle-readiness.css'

const labels = {ready:'可轻量尝试',recovering:'恢复中',high:'建议减量',unknown:'数据不足'}
const localLabels = {...labels,ready:'局部负荷较低'}
const confidenceText = {low:'参考有限',medium:'可信度中等',high:'记录较充分'}
const units = value => Number(value.toFixed(1))
const stateText = (item,legend) => item.pause?'暂避高强度':legend[item.state]
const names = rows => rows.slice(0,2).map(m=>m.muscle).join('、')+(rows.length>2?'等':'')
function guidance(report) {
  const {items,isIll,globalCues}=report
  if(isIll) return '今天优先休息，身体好转后再练'
  const painful=items.filter(m=>m.pause)
  if(painful.length) return names(painful)+(painful.length>2?'部位':'')+'不适，暂避相关高强度动作'
  const high=items.filter(m=>m.state==='high')
  const middle=items.filter(m=>m.state==='recovering')
  if(high.length) return names(high)+'建议减量'+(middle.length?'，另有'+middle.length+'处恢复中':'')
  if(middle.length>1) return names(middle)+'需留意'
  if(middle.length===1) return middle[0].muscle+'：'+middle[0].trial.text
  if(items.some(m=>m.trial?.kind==='now')) return globalCues.length?'今天先轻量热身，按体感决定':'绿色部位今天可以轻量试一试'
  return '数据不足，暂无法判断'
}

function IntervalEvidence({learning}) {
  const label=!learning.applied?'沿用基础估计':learning.direction==='longer'?'个人间隔估计略长':'个人间隔估计略短'
  return <div className="mr-interval"><div className="mr-line"><strong>{label}</strong>
    {learning.samples>0&&<span className="t-cap">可比记录 {learning.samples} 次{learning.validationDays>0&&` · 复核 ${learning.validationDays} 次`}</span>}
    </div><p className="t-sub">{learning.reason}</p></div>
}
const primaryEvidence = item => {
  const priority=text=>/不适|酸痛|持续下降/.test(text)?0:text.startsWith('上次')?1:2
  return item.evidence.filter(text=>!text.startsWith('综合训练量与间隔'))
    .map((text,index)=>({text,index})).sort((a,b)=>priority(a.text)-priority(b.text)||a.index-b.index).map(x=>x.text)
}
function revealDetail(detail) {
  if(!detail) return
  detail.querySelector('button')?.focus({preventScroll:true})
  const viewport=detail.closest('.sheet-body')
  detail.scrollIntoView({block:viewport&&detail.offsetHeight>viewport.clientHeight?'start':'nearest'})
}

function Detail({item,onClose,today,legend,actions,records,onOpenChart,onEditRecord,onDiscomfort,busy,feedbackEnabled}) {
  const ref=useRef(null)
  useEffect(()=>{revealDetail(ref.current)},[item.muscle])
  const {lastSession,personalization}=item
  const recorded=item.observedLastSession||lastSession
  const direct=item.observedDirect7d??item.direct7d
  const secondary=item.observedSecondary7d??item.secondary7d
  const differs=direct!==item.direct7d||secondary!==item.secondary7d
  const evidence=primaryEvidence(item)
  const limitingGap=item.dataGaps.find(gap=>/主练记录不足|有效训练不足|无法判断刺激|肌群按动作/.test(gap))
  const basis=(item.trial.kind==='unknown'&&limitingGap)||evidence[0]||item.dataGaps[0]||'缺少近期可参考的训练记录'
  const localExcluded=records.filter(r=>r.targets.includes(item.muscle))
  return <article className="mr-detail" ref={ref} aria-label={item.muscle+'详情'} aria-live="polite">
    <div className="mr-line"><h3 className="t-head">{item.muscle}</h3>
      <span className="mr-state"><i data-state={item.state}/>{stateText(item,legend)}</span>
      <button className="icon-btn" onClick={onClose} aria-label="收起肌群详情"><Icon name="close" size={16}/></button></div>
    <p className="mr-advice">{item.trial.text}</p>
    <p className="t-sub mr-basis">{basis}</p>
    {recorded&&<p className="t-sub mr-count">近7天完整记录：主练 {direct} 组{secondary>0?` · 辅助 ${secondary} 组`:''}</p>}
    {feedbackEnabled&&item.reportedDiscomfort&&<button className="text-btn mr-discomfort" disabled={busy} onClick={()=>onDiscomfort(item.muscle,false)}>撤销不适反馈</button>}
    <details className="more mr-detail-advanced">
      <summary>判断依据<Icon name="chevronDown" size={14}/></summary>
      <div className="mr-evidence">
        {recorded&&<p className="t-sub">上次记录：<time dateTime={recorded.day}>{recorded.day===today?'今天':listDate(recorded.day,today)}</time></p>}
        {item.lastTraining&&recorded?.day!==item.lastTraining.day&&<p className="t-cap">最近纳入估算：<time dateTime={item.lastTraining.day}>{listDate(item.lastTraining.day,today)}</time></p>}
        {differs&&<p className="t-cap">近7天纳入估算：主练 {item.direct7d} 组{item.secondary7d>0?` · 辅助 ${item.secondary7d} 组`:''}</p>}
        {evidence.filter(text=>text!==basis).map(text=><p className="t-sub" key={text}>{text}</p>)}
        <span className="t-cap mr-confidence">{confidenceText[item.confidence]}</span>
      </div>
      {item.dataGaps.length>0&&<details className="more"><summary>记录完整性<Icon name="chevronDown" size={14}/></summary>
        {item.dataGaps.filter(gap=>gap!==basis).map(gap=><p className="t-cap" key={gap}>{gap}。</p>)}
        {localExcluded.map(r=><ExcludedRow key={r.id} row={r} onEditRecord={onEditRecord}/>)}
      </details>}
      {lastSession&&<div className="mr-trends">
        <strong>周均刺激 · 较前期</strong>
        {[7,28,90].map(days=>{
          const avg=item['stimulus'+days+'d']*7/days,peak=Math.max(item.stimulus7d,item.stimulus28d/4,item.stimulus90d*7/90,1)
          return <div key={days}><span>近{days}天</span><span className="mr-track"><i style={{width:100*avg/peak+'%'}}/></span><span>{units(avg)} 点</span><span>{item.trends[days]}</span></div>
        })}
      </div>}
      {lastSession&&personalization&&<IntervalEvidence learning={personalization}/>}
    </details>
    {actions.length>0&&<details className="more mr-performance-advanced">
      <summary>训练表现<Icon name="chevronDown" size={14}/></summary>
      {actions.map(({set,name,context,conditionLabel,trend})=><button type="button" key={set.id} className="mr-action" onClick={()=>onOpenChart?.({set,recoveryEntry:true,recoveryContextLabel:conditionLabel})}>
        <span><strong>{name}</strong>{context&&<small>{context}</small>}</span><span className="t-cap">{trend||'查看记录'}</span><Icon name="chevron" size={16}/>
      </button>)}
    </details>}
  </article>
}
function ExcludedRow({row,onEditRecord,onMapMovement,openPicker}) {
  const set=row.set
  const [mapping,setMapping]=useState(false),[roles,setRoles]=useState({}),[saving,setSaving]=useState(false),[error,setError]=useState('')
  const save=async()=>{
    setSaving(true);setError('')
    try {
      const primary=Object.keys(roles).filter(name=>roles[name]==='primary')
      const secondary=Object.keys(roles).filter(name=>roles[name]==='secondary')
      await onMapMovement(set,{primary,secondary})
      setMapping(false)
    } catch {setError('未能保存，请重试。')}
    finally {setSaving(false)}
  }
  return <div className="mr-excluded">
    <button className="mr-action" disabled={!set?.movementId||!onEditRecord} onClick={()=>onEditRecord(set)}>
      <span><strong>{row.name}</strong><small>{set?.day} · {row.reason}</small></span>
      <span className="t-cap">{set?historySetText(set):''}</span><Icon name="chevron" size={16}/>
    </button>
    {row.reason==='未关联肌群'&&set?.movementId&&onMapMovement&&<button className="text-btn" aria-expanded={mapping} onClick={()=>setMapping(!mapping)}>关联肌群</button>}
    {mapping&&<div className="mr-mapping-form">
      <strong>选择主练或辅助肌群</strong>
      <div className="mr-mapping-grid">{MUSCLE_GROUPS.filter(name=>name!=='其他').map(name=><div className="mr-mapping-row" key={name}><span>{name}</span>
        <ChoiceField label={name+'关联方式'} value={roles[name]||''} display={roles[name]==='primary'?'主练':roles[name]==='secondary'?'辅助':'不选'} onClick={()=>openPicker?.({title:name+'关联方式',value:roles[name]||'',options:[{value:'',label:'不选'},{value:'primary',label:'主练'},{value:'secondary',label:'辅助'}],onPick:value=>setRoles(prev=>({...prev,[name]:value}))})}/>
      </div>)}</div>
      {error&&<p role="alert" className="error">{error}</p>}
      <button type="button" className="btn" disabled={saving||!Object.values(roles).some(Boolean)} onClick={save}>保存关联</button>
    </div>}
  </div>
}

export default function MuscleReadiness({report,today,trainingSummary,sets=[],movements,overrides,onOpenChart,onEditRecord,onMapMovement,openPicker,onDiscomfort,busy=false,feedbackError=''}) {
  const [selected,select]=useState(null),[expanded,setExpanded]=useState(false),[feedbackOpen,setFeedbackOpen]=useState(false)
  const panel=useRef(null),opener=useRef(null),scroll=useRef(null)
  const hasCues=report.isIll||report.globalCues.length>0
  const legend=hasCues?localLabels:labels
  function showDetail(name,trigger) {
    opener.current=trigger.closest('[aria-hidden="true"]')?trigger.ownerSVGElement?.querySelector('[data-muscle="'+name+'"][tabindex]'):trigger
    const body=panel.current.closest('.sheet-body')
    scroll.current=body?.scrollTop
    if(name===selected) revealDetail(panel.current.querySelector('.mr-detail'))
    else select(name)
  }
  function closeDetail() {
    const target=opener.current?.isConnected?opener.current:panel.current.querySelector('[data-muscle][tabindex][aria-pressed="true"],.mr-row[aria-pressed="true"]')
    const body=panel.current.closest('.sheet-body'),top=scroll.current
    select(null)
    requestAnimationFrame(()=>{if(body&&top!==null)body.scrollTop=top;target?.focus({preventScroll:true})})
  }
  const item=report.items.find(m=>m.muscle===selected)
  const areas=Object.fromEntries(report.items.map(m=>[m.muscle,{state:m.state,label:stateText(m,legend)}]))
  const relevant=report.items.filter(m=>m.observedDirect7d>0||m.observedSecondary7d>0||m.pause||m.cautious)
  const sourceById=useMemo(()=>new Map(sets.map(set=>[set.id,set])),[sets])
  const excluded=(report.excludedRecords||[]).map(r=>{
    const set=sourceById.get(r.id)
    return {...r,set,name:set?.movementName||movementListLabels(set?[set]:[],movements)[0]?.name||'未识别动作'}
  })
  const actions=useMemo(()=>{
    if(!item||!onOpenChart) return []
    const relevant=sets.filter(set=>!set.deleted&&set.day<=today&&set.movementId&&(()=>{
      const info=musclesForMovement(set.movementId,{overrides,equipmentId:set.equipmentId,recordedName:set.movementName})
      return info.primary.includes(item.muscle)||info.secondary.includes(item.muscle)
    })())
    const entries=recoveryTrendGroups(relevant,relevant[0]?.profileId,today)
    const labels=recoveryMovementLabels(entries,movements)
    const performance=new Map(item.performances.filter(p=>p.setId&&sourceById.has(p.setId)).map(p=>[recoveryContextKey(sourceById.get(p.setId)),p.trend]))
    return entries.map((set,i)=>({set,name:labels[i].name,context:labels[i].context,conditionLabel:labels[i].conditionLabel,trend:performance.get(recoveryContextKey(set))}))
  },[item,sets,today,overrides,movements,onOpenChart,sourceById])
  return <section className="mr-panel" ref={panel} aria-label="今日肌群状态">
    <div className="mr-intro">
      <div className="mr-line t-cap"><span>今日建议</span><time dateTime={today}>{listDate(today,today)}</time></div>
      <h3>{guidance(report)}</h3>
      {onDiscomfort&&<button type="button" className="text-btn mr-discomfort" aria-expanded={feedbackOpen} onClick={()=>setFeedbackOpen(!feedbackOpen)}>今天不舒服<Icon name={feedbackOpen?'minus':'chevronDown'} size={14}/></button>}
      {feedbackOpen&&<div className="mr-feedback-grid" aria-label="选择不适肌群">{report.items.filter(m=>m.muscle!=='其他').map(m=><button type="button" className="mr-feedback-chip" disabled={busy} aria-pressed={!!m.reportedDiscomfort} key={m.muscle} onClick={()=>onDiscomfort(m.muscle,!m.reportedDiscomfort)}>{m.muscle}{m.reportedDiscomfort?' ✓':''}</button>)}</div>}
      {feedbackError&&<p role="alert" className="error">{feedbackError}</p>}
    </div>
    {report.globalCues.length>0&&<p className="mr-context t-sub">{report.globalCues.map(cue=>cue.replace('（全身因素）','').replace('，仅作全身参考','')).join('。')}。颜色仅反映局部负荷。</p>}
    <div className="mr-atlas"><div className="mr-figures">
      {['front','back'].map(side=><figure key={side}><MuscleFigure side={side} areas={areas} selected={selected} onSelect={showDetail}/><figcaption>{side==='front'?'正面':'背面'}</figcaption></figure>)}
    </div><div className="mr-key">{Object.entries(legend).map(([state,text])=><span className="mr-state" key={state}><i data-state={state}/>{text}</span>)}</div></div>
    {item&&<Detail key={item.muscle} item={item} onClose={closeDetail} today={today} legend={legend} actions={actions} records={excluded} onOpenChart={onOpenChart} onEditRecord={onEditRecord} onDiscomfort={onDiscomfort} feedbackEnabled={!!onDiscomfort&&!feedbackOpen} busy={busy}/>}
    <div className="mr-line mr-list-head">
      {(expanded||relevant.length>0)&&<h3 className="t-head">{expanded?'全部肌群':'近期肌群'}</h3>}
      <button className="text-btn" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?'收起':'全部肌群'}<Icon name={expanded?'minus':'chevronDown'} size={15}/></button>
    </div>
    {(expanded?report.items:relevant.slice(0,4)).map(m=><button className="mr-row" key={m.muscle} onClick={e=>showDetail(m.muscle,e.currentTarget)} aria-pressed={selected===m.muscle}>
      <i data-state={m.state}/><span>{m.muscle}</span><span className="t-sub">{stateText(m,legend)}</span><Icon name="chevron" size={16}/></button>)}
    {(report.unmappedSets>0||report.incompleteSets>0||report.warmupSets>0)&&<div className="mr-notices" role="status">
      {report.incompleteSets>0&&<p className="t-cap">近28天{report.incompleteSets}组缺项或待确认，未计入评估。</p>}
      {report.unmappedSets>0&&<p className="t-cap">近28天{report.unmappedSets}组动作未关联肌群，未计入评估。</p>}
      {excluded.length>0&&<details className="more"><summary>查看未纳入估算的记录<Icon name="chevronDown" size={14}/></summary>
        {excluded.map(row=><ExcludedRow key={row.id} row={row} onEditRecord={onEditRecord} onMapMovement={onMapMovement} openPicker={openPicker}/>)}
      </details>}
    </div>}
    <details className="more mr-method"><summary>恢复与数据<Icon name="chevronDown" size={14}/></summary>
      {trainingSummary}
      <p className="t-sub">按训练量、强度和间隔估算。<br/>仅供训练参考，不替代医疗诊断。</p>
      <p className="t-cap">时间假设之后没有新增训练；热身若不适，减量或停止。</p>
      <details className="more"><summary>估算方法<Icon name="chevronDown" size={14}/></summary>
        <p className="t-cap">主练按1、辅助按0.5，并随负荷、次数、时长及余力调整。明确热身不计入恢复刺激；旧记录组别不明时保守估算。</p>
        <p className="t-cap">仅日期按当天早晚边界计算，现场记录时间也是估算。差距过大不提供试练时间。</p>
        <p className="t-cap">个人间隔根据同动作、同器械的近似负荷反复验证；单次退步或减量不代表恢复变慢。</p>
        <p className="t-cap">趋势比较相邻等长周期，缺少对照时不推断变化。</p>
      </details>
    </details>
  </section>
}
