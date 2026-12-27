import {useRef,useState} from 'react'
import {accountNameValid} from '../core/accountName.js'
import Icon from './Icon.jsx'
import AccountRecoveryPanel from './AccountRecoveryPanel.jsx'

export function privateBackupStatus(service){
 if(service?.autoSync===true&&service?.account)return service.autoSyncStatus||'等待同步'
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
 if(status==='已同步'||status.startsWith('已备份 · '))return 'is-ok'
 if(status==='未完成')return 'is-error'
 if(['待核对','待备份','等待同步','等待联网','同步中','正在同步'].includes(status))return 'is-syncing'
 return ''
}
/** A single truthful cloud row. Receiving an account session alone never starts upload. */
export default function PrivateBackupPanel({service}){
 const [expanded,setExpanded]=useState(false),[mode,setMode]=useState('login'),[number,setNumber]=useState(''),[password,setPassword]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
 const running=useRef(false)
 const run=async fn=>{
   if(running.current)return
   running.current=true;setBusy(true);setMessage('')
   try{await fn()}catch(e){setMessage(e?.message||'暂时无法完成，原记录保留。')}finally{running.current=false;setBusy(false);setPassword('')}
 }
 const usernameMode=Boolean(service?.usernameEnabled||service?.account?.loginName)
 const accountValid=mode==='register' ? (usernameMode?accountNameValid(number):/^\d{11}$/.test(number.trim())) : (usernameMode?Boolean(number.trim()):/^\d{11}$/.test(number.trim()))
 const autoSync=service?.autoSync===true&&Boolean(service.account)
 if(!service?.backupV3Available&&!autoSync)return null
 if(!service.account&&service.onStartTrialRegistration)return <li><button type="button" className="list-row" onClick={service.onStartTrialRegistration}><span className="list-main"><span className="list-title">云备份</span></span><span className="list-side">未开启</span><Icon name="chevron" size={16}/></button></li>
 const status=privateBackupStatus(service)
 const statusClass=['list-side','backup-status',backupStatusTone(status)].filter(Boolean).join(' ')
 const toggle=()=>{
   if(busy)return
   if(expanded){setPassword('');setMessage('');setMode('login')}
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
     <p className="t-sub">本机优先保存，联网后同步。</p>
     <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>run(service.autoSyncPaused?service.onResumeAutoSync:service.onAutoSyncNow)}>{service.autoSyncPaused?'恢复同步':'立即同步'}</button>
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
     {service.blocked?<p className="t-sub">保留原同步方式。先核对个人档案，原记录不会自动迁移。</p>:!service.account?
       <form className="stack" onSubmit={e=>{e.preventDefault();void run(()=>mode==='register'?service.onRegister(number,password):service.onLogin(number,password))}}>
         <p className="t-sub">{usernameMode?"使用个人账号，原记录留在本机。":"云备份可在换机时恢复记录。"}</p>
         <label className="field"><span>{usernameMode?'账号名':mode==='register'?'设置数字账号':'已有账号'}</span><input className="input" value={number} onChange={e=>setNumber(e.target.value)} autoComplete="username" inputMode={usernameMode?undefined:"numeric"} placeholder={usernameMode?"输入账号名":"11位数字账号"} disabled={busy}/></label>
         <label className="field"><span>密码</span><input className="input" type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete={mode==='register'?'new-password':'current-password'} disabled={busy}/></label>
         <button className="btn btn-primary" type="submit" disabled={busy||!accountValid||!password||(mode==='register'&&Array.from(password).length<8)}>{mode==='register'?'创建个人账号':'登录个人账号'}</button>
         {service.onRegister&&<button type="button" className="text-btn" disabled={busy} onClick={()=>{setMode(mode==='register'?'login':'register');setPassword('');setMessage('')}}>{mode==='register'?'已有账号？登录':'没有账号？创建'}</button>}
         {!usernameMode&&<p className="t-sub">这是账号名，不是手机号。请保留登录凭据。</p>}
       </form>:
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
