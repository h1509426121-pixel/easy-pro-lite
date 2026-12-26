import {useRef,useState} from 'react'

/** Candidate, separate from buddy grants. Login alone never enables upload. */
export default function PrivateBackupPanel({service}){
 const [mode,setMode]=useState(''),[number,setNumber]=useState(''),[password,setPassword]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
 const running=useRef(false)
 const run=async fn=>{
   if(running.current)return
   running.current=true;setBusy(true);setMessage('')
   try{await fn()}catch(e){setMessage(e?.message||'暂时无法完成，原记录保留。')}finally{running.current=false;setBusy(false);setPassword('')}
 }
 if(!service?.backupV3Available)return null
 if(service.blocked)return <p className="t-sub">当前保留原有同步方式。个人云备份须先单独核对档案，原记录不会自动迁移。</p>
 if(!service.account)return <section className="group stack">
   <h3 className="t-sub group-title">个人云备份</h3>
   <p className="t-sub">可选，开启后可恢复到另一台手机。只使用本机无需账号。</p>
   {!mode&&<button type="button" className="btn btn-ghost" onClick={()=>setMode('login')}>开启云备份</button>}
   {mode&&<form className="card stack" onSubmit={e=>{e.preventDefault();void run(()=>mode==='register'?service.onRegister(number,password):service.onLogin(number,password))}}>
    <label className="field"><span>{mode==='register'?'设置数字账号':'已有账号'}</span><input className="input" value={number} onChange={e=>setNumber(e.target.value)} autoComplete="username" inputMode="numeric" placeholder="11位数字账号"/></label>
    <label className="field"><span>密码</span><input className="input" type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete={mode==='register'?'new-password':'current-password'}/></label>
    <button className="btn btn-primary" type="submit" disabled={busy||!/^\d{11}$/.test(number.trim())||!password||(mode==='register'&&Array.from(password).length<8)}>{mode==='register'?'创建个人账号':'登录个人账号'}</button>
    {service.onRegister&&<button type="button" className="text-btn" disabled={busy} onClick={()=>{setMode(mode==='register'?'login':'register');setPassword('');setMessage('')}}>{mode==='register'?'已有账号？登录':'没有账号？创建'}</button>}
    <p className="t-sub">这是可选账号，不是手机号。请保留登录凭据以便换机；仅在这里确认后开启备份。</p>
   </form>}
   {message&&<p className="error" role="alert">{message}</p>}
 </section>
 return <section className="group stack">
   <h3 className="t-sub group-title">个人云备份</h3>
   <p role="status" className="t-sub">{service.backupV3Status||'仅保存在本机'}</p>
   {!service.backupV3Enabled?<button className="btn btn-primary" type="button" disabled={busy} onClick={()=>run(service.onEnableBackup)}>开启自动备份</button>:<>
     <button className="btn btn-ghost" type="button" disabled={busy} onClick={()=>run(service.onBackupNow)}>立即备份</button>
     <button className="text-btn" type="button" disabled={busy} onClick={()=>run(service.onDisableBackup)}>暂停自动备份（保留云端与本机）</button>
   </>}
   {message&&<p className="error" role="alert">{message}</p>}
 </section>
}
