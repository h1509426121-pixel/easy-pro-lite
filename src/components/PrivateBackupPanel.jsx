import {useRef,useState} from 'react'
import Icon from './Icon.jsx'
import AccountRecoveryPanel from './AccountRecoveryPanel.jsx'

export function privateBackupStatus(service){
 if(service?.autoSync===true&&service?.account)return service.autoSyncStatus==='已同步'?'本机已同步':service.autoSyncStatus||'等待同步'
 if(service?.blocked)return '待核对'
 if(!service?.account)return '未开启'
 const status=service.backupV3Status||''
 if(!service.backupV3Enabled)return status.startsWith('已暂停')?'已暂停':'未开启'
 if(status.startsWith('已备份 · '))return status
 if(status.startsWith('发现另一台设备'))return '待核对'
 if(status.startsWith('备份未完成'))return '未完成'
 if(status.startsWith('有新记录'))return '待备份'
 return '已开启'
}

// Match only known short summaries; do not infer a successful upload.
function backupStatusTone(status) {
 if(status==='本机已同步'||status.startsWith('已备份 · '))return 'is-ok'
 if(status==='未完成'||status==='未同步')return 'is-error'
 if(['待核对','待备份','等待同步','等待联网','同步中','正在同步'].includes(status))return 'is-syncing'
 return ''
}
/** A single truthful cloud row. Receiving an account session alone never starts upload. */
export default function PrivateBackupPanel({service,onOpenLogin}){
 const [expanded,setExpanded]=useState(false),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
 const running=useRef(false)
 const run=async fn=>{
   if(running.current)return
   running.current=true;setBusy(true);setMessage('')
   try{await fn()}catch(e){setMessage(e?.message||'暂时无法完成，原记录保留。')}finally{running.current=false;setBusy(false)}
 }
 const autoSync=service?.autoSync===true&&Boolean(service.account)
 if(!service?.backupV3Available&&!autoSync)return null
 if(!service.account&&!service.blocked)return <li><button type="button" className="list-row" onClick={onOpenLogin||service.onStartTrialRegistration} disabled={!onOpenLogin&&!service.onStartTrialRegistration}><span className="list-main"><span className="list-title">登录账号</span><span className="t-sub">联网自动同步</span></span><Icon name="chevron" size={16}/></button></li>
 const status=privateBackupStatus(service)
 const statusClass=['list-side','backup-status',backupStatusTone(status)].filter(Boolean).join(' ')
 const toggle=()=>{
   if(busy)return
   if(expanded)setMessage('')
   setExpanded(!expanded)
 }
 if(autoSync)return <li>
   {typeof service.onAutoSyncNow==='function'?
     <button type="button" className="list-row" aria-label="自动同步" aria-expanded={expanded} disabled={busy} onClick={toggle}>
       <span className="list-main"><span className="list-title">自动同步</span></span>
       <span className={statusClass} role="status">{status}</span>
       <Icon name={expanded?'chevronDown':'chevron'} size={16}/>
     </button>:
     <div className="list-row list-row--passive"><span className="list-main"><span className="list-title">自动同步</span></span><span className={statusClass} role="status">{status}</span></div>}
   {expanded&&typeof service.onAutoSyncNow==='function'&&<div className="backup-controls stack">
     <p className="t-sub">同步仅指本机与云端。</p>
     <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>run(service.autoSyncPaused?service.onResumeAutoSync:service.onAutoSyncNow)}>{service.autoSyncPaused?'恢复账号同步':'立即同步'}</button>
     <AccountRecoveryPanel service={service}/>
     {message&&<p className="error" role="alert">{message}</p>}
   </div>}
 </li>
 return <li>
     <button type="button" className="list-row" aria-label="云备份" aria-expanded={expanded} disabled={busy} onClick={toggle}>
       <span className="list-main"><span className="list-title">云备份</span></span>
       <span className={statusClass} role="status">{status}</span>
       <Icon name={expanded?'chevronDown':'chevron'} size={16}/>
     </button>
   {expanded&&<div className="backup-controls stack">
     {service.blocked?<p className="t-sub">保留原同步方式。先核对个人档案，原记录不会自动迁移。</p>:!service.account?null:
       <div className="stack">
         {service.backupV3Status&&service.backupV3Status!==status&&<p role="status" className="t-sub">{service.backupV3Status}</p>}
         {!service.backupV3Enabled?<button className="btn btn-primary" type="button" disabled={busy} onClick={()=>run(service.onEnableBackup)}>开启自动备份</button>:<>
           <button className="btn btn-ghost" type="button" disabled={busy} onClick={()=>run(service.onBackupNow)}>立即备份</button>
           <button className="text-btn" type="button" disabled={busy} onClick={()=>run(service.onDisableBackup)}>暂停自动备份（保留云端与本机）</button>
         </>}
       </div>}
     {message&&<p className="error" role="alert">{message}</p>}
   </div>}
 </li>
}
