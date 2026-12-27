import BuddyCodeInvite from './BuddyCodeInvite.jsx'
import { useRef, useState } from 'react'
import Icon from './Icon.jsx'
import { buddyDisplayLabel } from '../core/buddyDisplay.js'
import ProtectedPairEnrollment from './ProtectedPairEnrollment.jsx'
import { accountNameValid } from '../core/accountName.js'

export function buddyRows(rows) {
  return Array.isArray(rows) ? rows.filter(p=>typeof p?.id==='string'&&p.id&&(p.allow===true||p.allowForMe===true)) : []
}
const labelFor=p=>p.allow&&p.allowForMe?'互相帮记':p.allow?'仅你可帮对方记':'仅对方可帮你记'
const accountOK=value=>/^\d{11}$/.test(String(value).replace(/[\s-]/g,''))

/** Isolated UI candidate for the existing training-person settings list.
 * No network traffic on render. Parent provides verified identity, explicit scoped data and actions.
 * Never creates a new account, shows another user's records, or infers grants from display names.
 */
export default function TrainingBuddies({service,showHeading=true,legacyCompatibility=false,legacyProfiles=[]}) {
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
  if(service.protectedPair)return <section className="group stack">
    {showHeading&&<h3 className="t-sub group-title">训练搭子</h3>}
    <p className="t-sub">{service.protectedPairStatus==='blocked'?'双人同步身份待核对，本机训练照常。':'原有双人档案保留，右上角照常直接切换。远程同步必须经过账号和成员验证。'}</p>
    <ProtectedPairEnrollment enabled={Boolean(service.onEnrollPair)} onEnroll={service.onEnrollPair}/>
  </section>
  const legacyPanel = service.blocked ? 'legacy-optin' : 'login'
  const legacyExpanded = service.blocked ? (panel==='legacy-optin'||panel==='legacy-confirm') : panel==='login'||panel==='register'
  // The displayed names are local training profiles, not verified account grants.
  const legacyPeople = legacyProfiles.length ? legacyProfiles : [{id:'legacy',name:'原有协作'}]
  const legacyStatus = service.legacyUnknown ? '待核对' : service.blocked ? '共享中' : '本机'
  const legacyRows = <ul className="list-group legacy-buddy-list">
    {legacyPeople.map(person=><li key={person.id}><div className="list-row list-row--passive">
      <span className="avatar legacy-buddy-avatar" aria-hidden="true"><Icon name="person" size={20}/></span>
      <span className="list-main"><span className="list-title">{person.name}</span></span>
      <span className={service.blocked&&!service.legacyUnknown?'list-side is-ok legacy-buddy-state':'list-side legacy-buddy-state'}>{service.blocked&&!service.legacyUnknown&&<span className="sync-dot" aria-hidden="true"/>}{legacyStatus}</span>
    </div></li>)}
    <li><button type="button" className="list-row" aria-expanded={legacyExpanded} onClick={()=>setPanel(legacyExpanded?null:legacyPanel)}><Icon name="plus" size={18}/><span className="list-main"><span className="list-title">添加搭子</span></span><Icon name="chevron" size={16}/></button></li>
  </ul>
  if(service.blocked&&service.onEnrollPair)return <section className="group stack">
    {showHeading&&<h3 className="t-sub group-title">训练搭子</h3>}
    <p className="t-sub">原有协作已开启，右上角照常切换。完成一次本人身份核对后才可接入受保护的双人空间。</p>
    <ProtectedPairEnrollment enabled onEnroll={service.onEnrollPair}/>
  </section>
  if(service.blocked)return <section className="group stack">
    {showHeading&&<h3 className="t-sub group-title">训练搭子</h3>}
    {legacyCompatibility&&legacyRows}
    {(!legacyCompatibility||panel==='legacy-optin'||panel==='legacy-confirm')&&<ul className="list-group"><li><button type="button" className="list-row" disabled={busy||!service.onResolveLegacy} onClick={()=>service.legacyUnknown?run(()=>service.onResolveLegacy()):setPanel('legacy-confirm')}><span className="list-main"><span className="list-title">{service.legacyUnknown?'核对同步':'改用个人账号'}</span><span className="t-sub">{service.legacyUnknown?'原记录保留。':'会关闭现有共享同步。'}</span></span><Icon name="chevron" size={16}/></button></li></ul>}
    {panel==='legacy-confirm'&&!service.legacyUnknown&&<div className="card stack" role="group" aria-label="确认关闭共享同步"><h3 className="t-head">关闭共享同步？</h3><p className="t-sub">本机记录保留，关闭后不能从设置重新连接。</p><div className="row"><button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setPanel('legacy-optin')}>取消</button><button type="button" className="btn btn-danger is-confirm" disabled={busy} onClick={()=>run(async()=>{if(await service.onResolveLegacy()===false)throw Error('未能关闭旧同步，原记录仍保留。');setPanel('login')})}>确认关闭</button></div></div>}
    {error&&<p className="error" role="alert">{error}</p>}
  </section>
  const authenticated=Boolean(service.account)
  // Existing 11-digit accounts remain valid. A verified new account can
  // invite by its stable login name instead of the mutable display nickname.
  const usernameMode=Boolean(service.usernameEnabled || service.account?.loginName)
  const validRegistration = value => usernameMode ? accountNameValid(value) : accountOK(value)
  const validInvitation = value => accountOK(value) || (usernameMode && accountNameValid(value))
  const partners=authenticated?buddyRows(service.partners):[]
  const links=authenticated&&!service.stage2Buddy&&Array.isArray(service.links)?service.links:[]
  let unmatchedDrafts=[];let draftReadError=false
  if(authenticated&&service.recordClient?.listDrafts){try{unmatchedDrafts=service.recordClient.listDrafts().filter(row=>!partners.some(p=>p.id===row.ownerId&&p.allow))}catch{draftReadError=true}}
  return <section className="group stack">
    {showHeading&&<h3 className="t-sub group-title">训练搭子</h3>}
    {!authenticated ? (legacyCompatibility ? legacyRows : <ul className="list-group"><li><button type="button" className="list-row" aria-expanded={service.onStartTrialRegistration?undefined:panel==='login'||panel==='register'} onClick={()=>service.onStartTrialRegistration?service.onStartTrialRegistration():setPanel(panel==='login'||panel==='register'?null:'login')}>{service.onStartTrialRegistration&&<span className="avatar legacy-buddy-avatar trial-auth-buddy-avatar" aria-hidden="true"><Icon name="person" size={20}/></span>}<span className="list-main"><span className="list-title">{service.onStartTrialRegistration?'添加搭子':'开启训练搭子'}</span><span className="t-sub">{service.onStartTrialRegistration?'登录后可邀请朋友':'和朋友互相帮记训练'}</span></span><Icon name="chevron" size={16}/></button></li></ul>) :
    <ul className="list-group">
      {service.bindingRequired && <li><button type="button" className="list-row" onClick={service.onBind}><span className="list-main"><span className="list-title">确认自己的训练档案</span><span className="t-sub">只需一次，不按姓名自动关联</span></span><Icon name="chevron" size={16}/></button></li>}
      {!service.bindingRequired && partners.map(p=><li key={p.id}><div className="list-row list-row--passive"><span className="avatar" aria-hidden="true">{(p.name||'搭').slice(0,1)}</span><div className="list-main"><span className="list-title">{buddyDisplayLabel(p, partners)}</span><span className="t-sub">{labelFor(p)}</span></div><div className="list-actions">{p.allow===true&&(!service.stage2Buddy||service.stage2Cap&&p.allowForMe===true)&&<button type="button" className="btn btn-sm btn-primary" disabled={busy||!service.onRecord} onClick={()=>service.onRecord(p)}>帮记</button>}{!(p.allow&&p.allowForMe)&&service.onUpgrade&&<button type="button" className="text-btn" disabled={busy} onClick={()=>run(()=>service.onUpgrade(p),'已发送互相帮记邀请')}>邀请互相帮记</button>}<button type="button" className="text-btn" disabled={busy||!service.onCloseBuddy} onClick={()=>run(()=>service.onCloseBuddy(p),'已关闭训练搭子')}>关闭搭子</button></div></div></li>)}
      {!service.bindingRequired&&links.map(link=><li key={link.id}><div className="list-row list-row--passive"><div className="list-main"><span className="list-title">{link.incoming?(link.otherName||'收到邀请'):'等待对方确认'}</span><span className="t-sub">{link.mutual?'申请互相帮记':'旧单向邀请'}</span></div><div className="list-actions">{link.incoming?<><button type="button" className="text-btn" disabled={busy||!service.onRespond} onClick={()=>run(()=>service.onRespond(link,true),'已同意')}>{link.mutual?'确认互相帮记':'接受旧邀请'}</button><button type="button" className="text-btn" disabled={busy||!service.onRespond} onClick={()=>run(()=>service.onRespond(link,false),'已拒绝')}>拒绝</button></>:<button type="button" className="text-btn" disabled={busy||!service.onCancel} onClick={()=>run(()=>service.onCancel(link),'已撤回')}>撤回</button>}</div></div></li>)}
      {!service.bindingRequired&&<li><button type="button" className="list-row" aria-expanded={panel==='invite'} onClick={()=>setPanel(panel==='invite'?null:'invite')}><Icon name="plus" size={18}/><span className="list-main"><span className="list-title">添加训练搭子</span></span><Icon name="chevron" size={16}/></button></li>}
    </ul>}
    {authenticated&&!service.bindingRequired&&partners.length>0&&<p className="t-sub">关闭后不能再互相帮记，已记录的训练不受影响。</p>}
    {(panel==='login'||panel==='register')&&!authenticated&&!service.onStartTrialRegistration&&<div className="card stack"><label className="field"><span>{usernameMode?'账号名':panel==='register'?'新数字账号':'已有账号'}</span><input className="input" value={account} onChange={e=>setAccount(e.target.value)} autoComplete="username" inputMode={panel==='register'&&!usernameMode?'numeric':undefined} placeholder={usernameMode?'输入账号名':'11位数字账号'} aria-label={usernameMode?'账号名':panel==='register'?'新数字账号':'已有账号'}/></label><label className="field"><span>密码</span><input className="input" value={password} onChange={e=>setPassword(e.target.value)} type="password" autoComplete={panel==='register'?'new-password':'current-password'} aria-label="密码"/></label><button type="button" className="btn btn-primary" disabled={busy||!account.trim()||!password||(panel==='register'?(!validRegistration(account)||Array.from(password).length<8||!service.onRegister):!service.onLogin)} onClick={()=>run(async()=>{try{await (panel==='register'?service.onRegister:service.onLogin)(account,password);setPanel(null)}finally{setPassword('')}},'')}>{panel==='register'?'注册并开启':'登录并开启'}</button>{usernameMode&&<p className="t-sub">个人账号独立使用，原记录留在本机。</p>}{panel==='register'&&<p className="t-sub">{panel==='register'?(usernameMode?'账号名 2–20 位，密码至少 8 位。':'账号为自选11位数字，不是手机号；密码至少8个字符。无需短信。'):''}</p>}{service.onRegister&&<button type="button" className="text-btn" disabled={busy} onClick={()=>{setPanel(panel==='register'?'login':'register');setPassword('');setError('')}}>{panel==='register'?'已有账号，去登录':'没有账号？注册新账号'}</button>}</div>}
    {panel==='invite'&&authenticated&&!service.bindingRequired&&service.stage2Buddy&&<BuddyCodeInvite key={service.account?.userId} service={service}/>}
    {panel==='invite'&&authenticated&&!service.bindingRequired&&!service.stage2Buddy&&<div className="card stack"><label className="field"><span>对方账号</span><input className="input" value={number} onChange={e=>setNumber(e.target.value)} inputMode={usernameMode?undefined:"numeric"} autoComplete="off" placeholder={usernameMode?"输入对方账号名":"11位数字账号"} aria-label="对方账号"/></label><p className="t-sub">对方同意后即可互相帮记，不会共享训练历史和身体数据。</p><button type="button" className="btn btn-primary" disabled={busy||!validInvitation(number)||!service.onInvite} onClick={()=>run(async()=>{await service.onInvite(number);setNumber('');setPanel(null)},'已发送邀请')}>发送邀请</button></div>}
    {authenticated&&unmatchedDrafts.length>0&&<div className="card stack"><p className="t-sub">有 {unmatchedDrafts.length} 组未确认的代记原件。授权已停止，不会自动重发。</p><button type="button" className="text-btn" onClick={()=>run(async()=>{await navigator.clipboard.writeText(JSON.stringify(unmatchedDrafts));},'已复制未确认原件')}>复制待确认原件</button></div>}
    {draftReadError&&<p className="error" role="status">未确认记录暂无法核对，请保留原件。</p>}
    {authenticated&&service.inboxPaused&&<div className="card stack"><p className="t-sub">备份恢复后，暂未接收搭子记录。确认后才重新接收。</p><button type="button" className="text-btn" onClick={service.onResumeInbox}>恢复接收搭子记录</button></div>}
    {authenticated&&!service.autoSync&&service.onLogout&&<button type="button" className="text-btn" disabled={busy} onClick={()=>run(()=>service.onLogout())}>退出账号</button>}
    {status&&<p className="t-sub" role="status">{status}</p>}{(error||service.warning)&&<p className="error" role="alert">{error||service.warning}</p>}
  </section>
}
