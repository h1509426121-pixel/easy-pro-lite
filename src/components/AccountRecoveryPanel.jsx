import {useRef,useState} from 'react'
import { describeSet } from '../core/movements.js'
import { normalizeWeightUnit } from '../core/trainingMetricsMeta.js'
const labels={profile:'训练档案',movement:'自定义动作',set:'训练记录',activity:'活动',sport:'其他运动',body:'身体数据',scheme:'周计划',correction:'恢复原件'}
const text=value=>typeof value==='string'?value:''
export function recoveryLabel(kind,row){
 if(!row||row.deleted===true)return (labels[kind]||'记录')+' · 已删除'
 const v=row.value||row, parts=[text(v.day),text(v.movementName||v.sportName||v.name)]
 if(kind==='set'){
   const storedUnit=normalizeWeightUnit(v.weightUnit)
   const unit=storedUnit==='jin'?'斤':storedUnit||'kg'
   // Raw conflict versions retain their own original units; compare neither
   // numerically nor by converting the stored measurement in this preview.
   if(v.mode)parts.push(describeSet(v,{missingAsDash:true,explicitTotal:true}).replace(' kg',' '+unit))
   else {if(Number.isFinite(v.weight))parts.push(v.weight+' '+unit);if(Number.isInteger(v.reps))parts.push(v.reps+' 次')}
 }
 if(kind==='sport'&&Number.isFinite(v.duration))parts.push(v.duration+' 分钟')
 if(kind==='body'&&Number.isFinite(v.weight))parts.push(v.weight+' kg')
 return parts.filter(Boolean).join(' · ')||labels[kind]||'训练记录'
}
/** Only under the user-opened sync detail; never fetch recovery data on mount. */
export default function AccountRecoveryPanel({service}){
 const [mode,setMode]=useState(''),[records,setRecords]=useState([]),[review,setReview]=useState(null),[error,setError]=useState(''),[result,setResult]=useState('')
 const [busy,setBusy]=useState(false),lock=useRef(false)
 const run=async action=>{if(lock.current)return;lock.current=true;setBusy(true);setError('');setResult('');try{await action()}catch(e){setError(e?.message||'暂时无法完成，请重试。')}finally{lock.current=false;setBusy(false)}}
 const deleted=()=>run(async()=>{await service.onAutoSyncNow?.();setRecords(await service.onListRecoverable());setReview(null);setMode('deleted')})
 const conflicts=()=>run(async()=>{setRecords(await service.onListConflicts());setReview(null);setMode('conflicts')})
 const accept=(entry,choice)=>run(async()=>{
   const state=await service.onResolveConflict(entry,choice)
   setReview(null);setRecords(await service.onListConflicts())
   setResult(state.status==='synced'?'已同步':'已保留所选记录，正在同步。')
 })
 const restore=entry=>run(async()=>{
   const state=await service.onRestoreDeleted(entry);setRecords(await service.onListRecoverable());setReview(null)
   setResult(state.status==='synced'?'已恢复':'本机已恢复，等待同步。')
 })
 return <div className="stack">
   {typeof service.onListRecoverable==='function'&&<button type="button" className="text-btn" disabled={busy} onClick={()=>mode==='deleted'?(setMode(''),setReview(null)):deleted()}>恢复删除的记录</button>}
   {service.autoSyncStatus==='待核对'&&typeof service.onListConflicts==='function'&&<button type="button" className="text-btn" disabled={busy} onClick={()=>mode==='conflicts'?(setMode(''),setReview(null)):conflicts()}>核对记录</button>}
   {mode&&<div className="stack">
     {records.length===0&&<p className="t-sub">{mode==='deleted'?'暂无可恢复的记录。':'暂无冲突记录。'}</p>}
     {records.map(entry=><div className="row wrap" key={entry.kind+':'+entry.id}>
       <span className="t-sub" style={{flex:1,minWidth:0,overflowWrap:'anywhere'}}>{mode==='deleted'?recoveryLabel(entry.kind,entry):labels[entry.kind]||'训练记录'}</span>
       {mode==='deleted'?<button className="text-btn" type="button" disabled={busy} onClick={()=>restore(entry)}>恢复</button>:
         <button className="text-btn" type="button" disabled={busy} onClick={()=>run(async()=>setReview(await service.onReviewConflict(entry)))}>查看</button>}
     </div>)}
     {mode==='deleted'&&records.length>=50&&<button className="text-btn" type="button" disabled={busy} onClick={()=>run(async()=>{const more=await service.onListRecoverable(records.at(-1).revision);setRecords(r=>[...r,...more]);if(!more.length)setResult('没有更多记录。')})}>查看更多</button>}
     {review&&<div className="card stack">
       <p className="t-head">选择保留哪个版本</p>
       <p className="t-sub">本机：{recoveryLabel(review.kind,review.local)}</p>
       <p className="t-sub">云端：{recoveryLabel(review.kind,review.remote)}</p>
       <details className="experience-details"><summary className="text-btn">记录详情</summary><pre className="t-cap" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:220,overflow:'auto'}}>{JSON.stringify({本机:review.local?.value??null,云端:review.remote?.value??null},null,2)}</pre></details>
       <div className="row wrap">{review.local&&<button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>accept(review,'local')}>保留本机</button>}<button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>accept(review,'remote')}>保留云端</button></div>
       <p className="t-cap">两个版本的原件都会保留。</p>
     </div>}
   </div>}
   {error&&<p className="error" role="alert">{error}</p>}{result&&<p className="t-sub" role="status">{result}</p>}
 </div>
}
