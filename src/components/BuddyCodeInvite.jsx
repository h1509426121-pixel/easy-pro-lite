import {useRef,useState} from 'react'
export function normalizeBuddyCode(code){return typeof code==='string'?code.replace(/[\s-]/g,'').toUpperCase():''}
export default function BuddyCodeInvite({service}){
 const [code,setCode]=useState(null),[input,setInput]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false)
 const current=useRef(false)
 const run=async fn=>{if(current.current)return;current.current=true;setBusy(true);setStatus('');try{await fn()}catch(e){setStatus(e?.message||'暂未成功，请重试。')}finally{current.current=false;setBusy(false)}}
 if(!service.stage2Cap)return <p className="t-sub" role="status">训练搭子邀请尚未开放，本机训练照常。</p>
 return <div className="card stack">
   <p className="t-sub">邀请码只用一次，双方同意后可代记，并查看当天已同步计划及相关历史重量。不会共享完整训练历史或身体数据。</p>
   {!code?<button type="button" className="btn btn-primary" disabled={busy||!service.onCreateBuddyCode} onClick={()=>run(async()=>setCode(await service.onCreateBuddyCode()))}>生成我的邀请码</button>:<>
    <label className="field"><span>我的邀请码（30分钟有效）</span><input className="input" readOnly value={code.code} aria-label="我的邀请码" onFocus={e=>e.target.select()}/></label>
    <div className="row"><button type="button" className="btn btn-primary" disabled={busy} onClick={()=>run(async()=>{await navigator.clipboard.writeText(code.code);setStatus('已复制邀请码')})}>复制邀请码</button>
    <button type="button" className="btn btn-ghost" disabled={busy||!service.onCancelBuddyCode} onClick={()=>run(async()=>{await service.onCancelBuddyCode();setCode(null);setStatus('邀请码已取消')})}>取消邀请码</button></div>
   </>}
   <label className="field"><span>对方的邀请码</span><input className="input" autoComplete="off" autoCapitalize="characters" value={input} onChange={e=>setInput(e.target.value)} aria-label="对方的邀请码" placeholder="粘贴或输入邀请码"/></label>
   <button type="button" className="btn btn-primary" disabled={busy||!service.onClaimBuddyCode||!/^[A-F0-9]{32}$/.test(normalizeBuddyCode(input))} onClick={()=>run(async()=>{await service.onClaimBuddyCode(normalizeBuddyCode(input));setInput('');setStatus('已成为训练搭子')})}>同意并成为搭子</button>
   {status&&<p role="status" className="t-sub">{status}</p>}
 </div>
}
