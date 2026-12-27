import {useEffect,useRef,useState} from 'react'
import Icon from './Icon.jsx'
import { newId } from '../core/schema.js'
import { parseEntryNumber } from '../core/entryDraft.js'
import {describeSet,isDistance,isTimed,isWeightedMode} from '../core/movements.js'
import {loadContextLabel,weightModeUnit} from '../core/loadContext.js'
function EditAuthoredSet({row,onSave,onCancel}){
 const [weight,setWeight]=useState(row.weight??''),[reps,setReps]=useState(row.reps??''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const operation=useRef(null),running=useRef(false)
 const metricLabel=isDistance(row.movementId)?'距离':isTimed(row.movementId)?'时长':row.perSide?'每侧次数':'次数'
 const metricUnit=isDistance(row.movementId)?'米':isTimed(row.movementId)?'秒':'次'
 const save=async()=>{
  if(running.current)return
  let pending=operation.current
  if(!pending){
   const w=isWeightedMode(row.mode)?parseEntryNumber(weight):null,r=parseEntryNumber(reps,true)
   if(Number.isNaN(w)||Number.isNaN(r)||w!==null&&w<0||r!==null&&r<0||w===null&&r===null){setError(`请填写有效${isWeightedMode(row.mode)?'重量或':''}${metricLabel}`);return}
   pending={id:newId(),w,r};operation.current=pending
  }
  running.current=true;setBusy(true);setError('')
  try{await onSave(row,pending);onCancel()}catch(e){setError(e?.message||'尚未确认，请重试同一修改。')}finally{running.current=false;setBusy(false)}
 }
 return <div className="card stack" aria-label="修改我代记的训练组">
  <h3 className="t-head">修改我代记的训练组</h3>
  <p>{row.name||row.movementId}</p>
  {isWeightedMode(row.mode)&&<label className="field"><span>{row.mode==='assisted'?'助力（kg）':`重量（${weightModeUnit(row.mode)}）`}</span><input className="input" type="number" min="0" inputMode="decimal" disabled={busy||Boolean(operation.current)} value={weight} onChange={e=>setWeight(e.target.value)}/></label>}
  <label className="field"><span>{metricLabel}（{metricUnit}）</span><input className="input" type="number" min="0" inputMode="numeric" disabled={busy||Boolean(operation.current)} value={reps} onChange={e=>setReps(e.target.value)}/></label>
  <div className="row"><button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy?'保存中…':operation.current?'重试确认':'确认修改'}</button><button type="button" className="btn btn-ghost" disabled={busy} onClick={onCancel}>返回</button></div>
  {error&&<p className="error" role="alert">{error}</p>}
 </div>
}
export default function BuddyTargetWorkspace({target,onRecord,onOwn,onToday,onEdit,refreshKey}){
 const [projection,setProjection]=useState(null),[error,setError]=useState(''),[editing,setEditing]=useState(null),[retry,setRetry]=useState(0)
 const live=useRef({onToday,onEdit});live.current={onToday,onEdit}
 useEffect(()=>{
  setProjection(null);setError('');setEditing(null)
  if(!live.current.onToday)return
  let alive=true
  live.current.onToday(target.id).then(value=>{if(alive)setProjection(value)}).catch(()=>{if(alive)setError('暂未读到对方的同步计划，请重试。')})
  return()=>{alive=false}
 },[target.id,refreshKey,retry])
 return <section className="stack buddy-target-workspace" aria-label={'正在给'+target.label+'记训练'}>
  <div className="card stack buddy-target-banner"><h2 className="t-head">正在给 {target.label} 记训练</h2><p className="t-sub">记录归对方所有，不会混入你的训练档案。</p><button type="button" className="btn btn-primary" onClick={()=>onRecord()} disabled={!onToday}><Icon name="plus" size={20}/>记一组</button></div>
  {onToday&&!projection&&!error&&<p className="t-sub" role="status">正在读取今日已同步计划…</p>}
  {error&&<div className="card stack"><p className="t-sub">{error}</p><button type="button" className="btn btn-ghost" onClick={()=>setRetry(r=>r+1)}>重新读取</button></div>}
  {projection&&<>
   <section className="group stack"><h3 className="t-head">今日已同步计划</h3>
    {projection.plan.length===0?<p className="t-sub">暂无固定动作，可以自由记组。</p>:<ul className="list-group">{projection.plan.map((move,i)=><li key={move.movementId+':'+i}><div className="list-row list-row--passive"><span className="list-main"><span className="list-title">{move.name||move.movementId}</span><span className="t-sub">{move.target}</span>{projection.trainingVersion===2&&move.previous&&<span className="t-sub">上次确认 · {describeSet({...move.previous,movementId:move.movementId},{explicitTotal:true})}{move.previous.equipmentId?'（原器械）':loadContextLabel({...move.previous,movementId:move.movementId})?'（'+loadContextLabel({...move.previous,movementId:move.movementId})+'）':''}</span>}</span><button type="button" className="btn btn-sm btn-primary" onClick={()=>onRecord({day:projection.day,movementId:move.movementId,movementName:move.name,...(projection.trainingVersion===2?{planIntentVersion:1,planSlotId:move.planSlotId}:{})})}>记组</button></div></li>)}</ul>}
   </section>
   <section className="group stack"><h3 className="t-head">我代记的组</h3>
    {projection.mine.length===0?<p className="t-sub">还没有你代记的训练组。</p>:<ul className="list-group">{projection.mine.map(row=><li key={row.id}><div className="list-row list-row--passive"><span className="list-main"><span className="list-title">{row.name||row.movementId}</span><span className="t-sub">{describeSet(row,{explicitTotal:true})}</span></span><button type="button" className="text-btn" onClick={()=>setEditing(row)} disabled={!onEdit}>修改</button></div></li>)}</ul>}
    {editing&&<EditAuthoredSet key={editing.id+':'+editing.revision} row={editing} onCancel={()=>setEditing(null)} onSave={async(row,pending)=>{await live.current.onEdit(target.id,row.id,row.revision,pending.id,pending.w,pending.r);setRetry(r=>r+1)}}/>}
   </section>
  </>}
  <button type="button" className="btn btn-ghost" onClick={onOwn}>切回给自己记</button>
 </section>
}
