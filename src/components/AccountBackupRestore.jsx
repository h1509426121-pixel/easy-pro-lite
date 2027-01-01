import {useEffect,useRef,useState} from 'react'
import Icon from './Icon.jsx'

/** Only shown to the currently verified account; read and review before any
 * local write. Async selections are fenced against cancellation/unmount. */
export default function AccountBackupRestore({service,pointerFocus,onPointerDown}){
 const [review,setReview]=useState(null),[message,setMessage]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const generation=useRef(0),latest=useRef(service),working=useRef(false)
 latest.current=service
 useEffect(()=>()=>{generation.current++},[])
 const clear=()=>{generation.current++;setReview(null);setMessage('');setError('')}
 const read=async event=>{
   const file=event.target.files?.[0];event.target.value=''
   if(!file||working.current)return
   clear()
   const mine=generation.current
   try{
     if(file.size>20*1024*1024)throw Error('备份文件过大，请保留原件。')
     const text=await file.text()
     if(mine!==generation.current)return
     const parsed=latest.current.onPreviewAccountRestore(text)
     if(mine===generation.current)setReview({name:file.name,parsed})
   }catch(e){if(mine===generation.current)setError(e?.message||'无法读取备份，请保留原件。')}
 }
 const confirm=()=>{
   if(working.current||!review?.parsed.summary.added)return
   working.current=true;setBusy(true);setError('')
   try{
     if(latest.current.onRestoreAccountBackup(review.parsed)!==true)throw Error('未能恢复备份，请重新核对。')
     const count=review.parsed.summary.added
     setReview(null);setMessage('已补入 '+count+' 项。核对后可恢复账号同步。')
   }catch(e){setReview(null);setError(e?.message||'未能恢复备份，请重新选择文件。')}
   finally{working.current=false;setBusy(false)}
 }
 if(!service?.onPreviewAccountRestore||!service?.onRestoreAccountBackup)return null
 const summary=review?.parsed.summary
 const parts=summary?[
   summary.sets&&summary.sets+' 组训练',summary.movements&&summary.movements+' 个动作',summary.plans&&summary.plans+' 套计划',
   summary.sports&&summary.sports+' 项运动',summary.bodyStats&&summary.bodyStats+' 条身体数据',summary.activities&&summary.activities+' 条活动',
   summary.correctionBackups&&summary.correctionBackups+' 份恢复原件',summary.map&&'健身房地图'
 ].filter(Boolean):[]
 return <li>
   <label className="list-row file-btn" data-pointer-focus={pointerFocus?'true':undefined} onPointerDown={onPointerDown}>
     <span className="list-main"><span className="list-title">从文件恢复</span><span className="t-sub">补入缺失记录</span></span><Icon name="chevron" size={16}/>
     <input type="file" accept="application/json,.json" aria-label="从文件恢复" onChange={read} disabled={busy}/>
   </label>
   {review&&<div className="backup-controls stack account-backup-review" role="group" aria-label="恢复前请确认">
     <p className="t-head">恢复前请确认</p>
     <p className="t-sub backup-risk">仅补入缺失记录，不覆盖。核对后可恢复账号同步。</p>
     <details className="backup-filename"><summary className="text-btn">查看文件名<Icon name="chevronDown" size={14}/></summary><p className="t-sub">{review.name}</p></details>
     <p>{summary.added?'可补入：'+parts.join('、'):'没有需要补入的新记录。'}</p>
     {summary.conflicts>0&&<p className="t-sub">{summary.conflicts} 项内容不同，保留当前记录。</p>}
     {summary.deleted>0&&<p className="t-sub">{summary.deleted} 项已删除，未恢复。</p>}
     <div className="row wrap">
       {summary.added>0&&<button className="btn btn-primary" type="button" disabled={busy} onClick={confirm}>确认补入</button>}
       <button className="btn btn-ghost" type="button" disabled={busy} onClick={clear}>{summary.added?'取消':'关闭'}</button>
     </div>
   </div>}
   {message&&<p className="list-hint t-sub" role="status">{message}</p>}
   {error&&<p className="list-hint error" role="alert">{error}</p>}
 </li>
}
