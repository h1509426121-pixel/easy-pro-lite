import { useRef, useState } from 'react'
import Icon from './Icon.jsx'

export function buddyRows(rows) {
  return Array.isArray(rows) ? rows.filter(p=>typeof p?.id==='string'&&p.id&&(p.allow===true||p.allowForMe===true)) : []
}
const labelFor=p=>p.allow&&p.allowForMe?'互相帮记':p.allow?'仅你可帮对方记':'仅对方可帮你记'
const accountOK=value=>/^\d{11}$/.test(String(value).replace(/[\s-]/g,''))

/** Isolated UI candidate for the existing training-person settings list.
 * No network traffic on render. Parent provides verified identity, explicit scoped data and actions.
 * Never creates a new account, shows another user's records, or infers grants from display names.
 */
export default function TrainingBuddies({service}) {
  const [panel,setPanel]=useState(null)
  const [account,setAccount]=useState('')
  const [password,setPassword]=useState('')
  const [number,setNumber]=useState('')
  const [busy,setBusy]=useState(false)
  const [status,setStatus]=useState('')
  const [error,setError]=useState('')
  const working=useRef(false)
  const latest=useRef(service)
  latest.current=service
  const run=async(action,message='')=>{
    if(working.current)return
    working.current=true;setBusy(true);setStatus('');setError('')
    const before=latest.current?.account?.userId??null
    try{
      await action()
      if(before && latest.current?.account?.userId!==before)return
      setStatus(message)
    }catch(e){setError(e?.message||'暂时未能完成，请稍后重试')}
    finally{working.current=false;setBusy(false)}
  }
  if(!service?.enabled)return null
  if(service.blocked)return <section className="group stack"><h3 className="t-sub group-title">训练搭子</h3><ul className="list-group"><li><button type="button" className="list-row" disabled={busy||!service.onResolveLegacy} onClick={()=>run(async()=>{const resolved=await service.onResolveLegacy();if(resolved===false)throw new Error('未能关闭旧同步，原记录仍保留。');if(!service.legacyUnknown)setPanel('login')})}><span className="list-main"><span className="list-title">{service.legacyUnknown?'查看旧同步设置':'关闭旧共享同步并开启训练搭子'}</span><span className="t-sub">{service.legacyUnknown?'需要先核对旧共享记录。':'只影响本机，原有记录保留；旧共享记录不会自动上传或转移。'}</span></span><Icon name="chevron" size={16}/></button></li></ul>{error&&<p className="error" role="alert">{error}</p>}</section>
  const authenticated=Boolean(service.account)
  const partners=authenticated?buddyRows(service.partners):[]
  const links=authenticated&&Array.isArray(service.links)?service.links:[]
  let unmatchedDrafts=[];let draftReadError=false
  if(authenticated&&service.recordClient?.listDrafts){try{unmatchedDrafts=service.recordClient.listDrafts().filter(row=>!partners.some(p=>p.id===row.ownerId&&p.allow))}catch{draftReadError=true}}
  return <section className="group stack">
    <h3 className="t-sub group-title">训练搭子</h3>
    {!authenticated ? <ul className="list-group"><li><button type="button" className="list-row" aria-expanded={panel==='login'} onClick={()=>setPanel(panel==='login'?null:'login')}><span className="list-main"><span className="list-title">开启训练搭子</span><span className="t-sub">和朋友互相帮记训练</span></span><Icon name="chevron" size={16}/></button></li></ul> :
    <ul className="list-group">
      {service.bindingRequired && <li><button type="button" className="list-row" onClick={service.onBind}><span className="list-main"><span className="list-title">确认自己的训练档案</span><span className="t-sub">只需一次，不按姓名自动关联</span></span><Icon name="chevron" size={16}/></button></li>}
      {!service.bindingRequired && partners.map(p=><li key={p.id}><div className="list-row list-row--passive"><span className="avatar" aria-hidden="true">{(p.name||'搭').slice(0,1)}</span><div className="list-main"><span className="list-title">{p.name||'训练搭子'}</span><span className="t-sub">{labelFor(p)}</span></div><div className="list-actions">{p.allow===true&&<button type="button" className="btn btn-sm btn-primary" disabled={busy||!service.onRecord} onClick={()=>service.onRecord(p)}>帮记</button>}{!(p.allow&&p.allowForMe)&&service.onUpgrade&&<button type="button" className="text-btn" disabled={busy} onClick={()=>run(()=>service.onUpgrade(p),'已发送互相帮记邀请')}>邀请互相帮记</button>}<button type="button" className="text-btn" disabled={busy||!service.onCloseBuddy} onClick={()=>run(()=>service.onCloseBuddy(p),'已关闭训练搭子')}>关闭搭子</button></div></div></li>)}
      {!service.bindingRequired&&links.map(link=><li key={link.id}><div className="list-row list-row--passive"><div className="list-main"><span className="list-title">{link.incoming?(link.otherName||'收到邀请'):'等待对方确认'}</span><span className="t-sub">{link.mutual?'申请互相帮记':'旧单向邀请'}</span></div><div className="list-actions">{link.incoming?<><button type="button" className="text-btn" disabled={busy||!service.onRespond} onClick={()=>run(()=>service.onRespond(link,true),'已同意')}>{link.mutual?'确认互相帮记':'接受旧邀请'}</button><button type="button" className="text-btn" disabled={busy||!service.onRespond} onClick={()=>run(()=>service.onRespond(link,false),'已拒绝')}>拒绝</button></>:<button type="button" className="text-btn" disabled={busy||!service.onCancel} onClick={()=>run(()=>service.onCancel(link),'已撤回')}>撤回</button>}</div></div></li>)}
      {!service.bindingRequired&&<li><button type="button" className="list-row" aria-expanded={panel==='invite'} onClick={()=>setPanel(panel==='invite'?null:'invite')}><Icon name="plus" size={18}/><span className="list-main"><span className="list-title">添加训练搭子</span></span><Icon name="chevron" size={16}/></button></li>}
    </ul>}
    {authenticated&&!service.bindingRequired&&partners.length>0&&<p className="t-sub">关闭后不能再互相帮记，已记录的训练不受影响。</p>}
    {panel==='login'&&!authenticated&&<div className="card stack"><label className="field"><span>已有账号</span><input className="input" value={account} onChange={e=>setAccount(e.target.value)} autoComplete="username" placeholder="11位数字账号" aria-label="已有账号"/></label><label className="field"><span>密码</span><input className="input" value={password} onChange={e=>setPassword(e.target.value)} type="password" autoComplete="current-password" aria-label="密码"/></label><button type="button" className="btn btn-primary" disabled={busy||!account.trim()||!password||!service.onLogin} onClick={()=>run(async()=>{try{await service.onLogin(account,password);setPanel(null)}finally{setPassword('')}},'')}>登录并开启</button><p className="t-sub">使用原有账号，只需登录一次。</p></div>}
    {panel==='invite'&&authenticated&&!service.bindingRequired&&<div className="card stack"><label className="field"><span>对方账号</span><input className="input" value={number} onChange={e=>setNumber(e.target.value)} inputMode="numeric" autoComplete="off" placeholder="11位数字账号" aria-label="对方账号"/></label><p className="t-sub">对方同意后即可互相帮记，不会共享训练历史和身体数据。</p><button type="button" className="btn btn-primary" disabled={busy||!accountOK(number)||!service.onInvite} onClick={()=>run(async()=>{await service.onInvite(number);setNumber('');setPanel(null)},'已发送邀请')}>发送邀请</button></div>}
    {authenticated&&unmatchedDrafts.length>0&&<div className="card stack"><p className="t-sub">有 {unmatchedDrafts.length} 组未确认的代记原件。授权已停止，不会自动重发。</p><button type="button" className="text-btn" onClick={()=>run(async()=>{await navigator.clipboard.writeText(JSON.stringify(unmatchedDrafts));},'已复制未确认原件')}>复制待确认原件</button></div>}
    {draftReadError&&<p className="error" role="status">未确认记录暂无法核对，请保留原件。</p>}
    {authenticated&&service.inboxPaused&&<div className="card stack"><p className="t-sub">备份恢复后，暂未接收搭子记录。确认后才重新接收。</p><button type="button" className="text-btn" onClick={service.onResumeInbox}>恢复接收搭子记录</button></div>}
    {authenticated&&service.onLogout&&<button type="button" className="text-btn" disabled={busy} onClick={()=>run(()=>service.onLogout())}>退出账号</button>}
    {status&&<p className="t-sub" role="status">{status}</p>}{(error||service.warning)&&<p className="error" role="alert">{error||service.warning}</p>}
  </section>
}
