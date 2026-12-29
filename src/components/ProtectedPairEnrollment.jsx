import {useRef,useState} from 'react'

/** Settings-only, explicitly invoked. No room key, membership or password is
 * exposed to other views. Keep the normal training screen usable until the
 * owner deliberately opens this form. */
export default function ProtectedPairEnrollment({enabled,onEnroll,keyless=false,simplified=false,onReload=()=>window.location.reload()}){
 const [expanded,setExpanded]=useState(false),[account,setAccount]=useState(''),[password,setPassword]=useState('')
 const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[message,setMessage]=useState('')
 const running=useRef(false)
 if(!enabled||typeof onEnroll!=='function')return null
 const submit=async event=>{
  event.preventDefault()
  if(running.current||status==='ready'||status==='blocked')return
  running.current=true;setBusy(true);setMessage('')
  try{
   const result=await onEnroll({account,password,consent:true})
   if(result?.status!=='ready')throw Error('未能确认接入状态，请重新核对。')
   setStatus('ready')
   if(keyless)onReload()
  }catch(error){
   if(error?.code==='ENROLLMENT_BLOCKED'){
    setStatus('blocked')
    setMessage('接入未完整确认。请重新打开后核对本人账号；本机训练记录保持不变。')
   }else setMessage('未能接入，请核对自己的账号或网络后重试。原记录保持不变。')
  }finally{running.current=false;setBusy(false);setPassword('')}
 }
 return <section className="group stack">
   {status==='ready'?<><p className="t-sub" role="status">身份和成员资格已核对，本机训练记录没有修改。</p><button type="button" className="btn btn-primary" onClick={onReload}>重新打开并使用双人同步</button></>:
    status==='blocked'?<><p className="error" role="alert">{message}</p><button type="button" className="btn btn-primary" onClick={onReload}>重新打开并核对</button></>:
    <>
     {!expanded?<button type="button" className="btn btn-ghost" onClick={()=>setExpanded(true)}>{simplified?'恢复双人同步':keyless?'登录双人账号':'确认本人双人同步身份'}</button>:<form className="card stack" onSubmit={submit}>
       <p className="t-sub">{simplified?'核对一次原有账号，之后自动同步。':keyless?'登录原有本人账号后，两位已授权成员共享原训练、计划和身体记录，不再使用恢复码。只需确认一次。':'仅适用于已得到授权的原有双人同步。输入本人已有账号，确认一次身份；以后仍照常切换训练人。不会按昵称认领，不会自动授权其他人。'}</p>
       <label className="field"><span>本人已有账号</span><input className="input" value={account} onChange={event=>setAccount(event.target.value)} autoComplete="username" disabled={busy} placeholder="输入原有账号" /></label>
       <label className="field"><span>本人账号密码</span><input className="input" type="password" value={password} onChange={event=>setPassword(event.target.value)} autoComplete="current-password" disabled={busy}/></label>
       <button type="submit" className="btn btn-primary" disabled={busy||!account.trim()||!password}>{busy?'正在核对…':keyless?'登录并开启共享':'确认本人身份并接入'}</button>
       <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>{setExpanded(false);setPassword('');setMessage('')}}>取消</button>
     </form>}
     {message&&<p className="error" role="alert">{message}</p>}
    </>}
 </section>
}
