import { useCallback,useEffect,useRef,useState,useSyncExternalStore } from 'react'
import App from '../App.jsx'
import {StoreProvider} from '../state/StoreContext.jsx'
import {STORE_KEY} from '../core/store.js'
import {CLOUD_KEY,loadCloudState} from '../core/cloudSync.js'
import {ACCOUNT_PARTNER_V2_ENABLED,ACCOUNT_PARTNER_SESSION_KEY,ACCOUNT_PARTNER_LEASE_KEY,createAccountPartnerV2} from '../core/accountPartnerV2.js'
import {exportAccountBackup} from '../core/accountScope.js'
import {createFormalBuddyController} from '../core/formalBuddyController.js'
import {createFormalPartnerDraftAdapter,syncFormalPartnerInbox} from '../core/formalPartnerTransport.js'

// Only mounted behind the formal account release gate. The legacy guest store
// and the verified account store are never mounted at the same time.
export default function FormalBuddyHost({storage,enabled=ACCOUNT_PARTNER_V2_ENABLED,api:injected}){
 if(!enabled)return <StoreProvider storage={storage}><App/></StoreProvider>
 return <EnabledHost storage={storage} api={injected}/>
}
function safeLegacyCloud(storage){
 // A corrupt/unknown old config is not proof the old room is disconnected.
 try{const raw=storage.getItem(CLOUD_KEY);if(raw!==null){const v=JSON.parse(raw);if(!v||typeof v!=='object'||Array.isArray(v)||typeof v.roomKey!=='string')return null}
 const cfg=loadCloudState(storage);return cfg.roomKey?{roomKey:cfg.roomKey}:{roomKey:''}}catch{return null}
}
export const shouldPollBuddy=(visibility,online)=>visibility!=='hidden'&&online!==false
function EnabledHost({storage,api:injected}){
 const [api]=useState(()=>injected||createAccountPartnerV2({storage,enabled:true}))
 const [controller]=useState(()=>createFormalBuddyController({enabled:true,api,storage,getLegacyCloud:()=>safeLegacyCloud(storage)}))
 const state=useSyncExternalStore(controller.subscribe,controller.snapshot,controller.snapshot)
 const [recordClient]=useState(()=>createFormalPartnerDraftAdapter({api,getScope:()=>controller.snapshot().scope,getPartners:()=>controller.snapshot().partners}))
 const receiveInbox=useCallback(opts=>syncFormalPartnerInbox({...opts,scope:controller.snapshot().scope,api}),[controller,api])
 const [loading,setLoading]=useState(()=>Boolean(api.localIdentity?.()))
 const [error,setError]=useState('')
 const [locked,setLocked]=useState('')
 const [loggingOut,setLoggingOut]=useState(false)
 const [restoreText,setRestoreText]=useState(null)
 const [deviceScopeChanged,setDeviceScopeChanged]=useState(0)
 const mounted=useRef(false)
 const notifyCloudChanged=useCallback(()=>setDeviceScopeChanged(x=>x+1),[])
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
 useEffect(()=>{
  let cancelled=false
  if(!api.localIdentity?.()) {setLoading(false);return}
  if(safeLegacyCloud(storage)?.roomKey!==''){setLocked('保存的账号与旧共享同步状态冲突。为防止误传，已暂停。');setLoading(false);return}
  controller.restore().then(value=>{if(!cancelled&&!value)setLocked('账号登录已失效。请重新登录，个人档案不会被删除。')}).catch(e=>{if(!cancelled){setError(e.message);setLocked('暂时无法核对账号，个人档案已保护。')}}).finally(()=>{if(!cancelled)setLoading(false)})
  return()=>{cancelled=true;controller.stop()}
 },[controller,api,storage])
 // Real private scope only. If old route is switched over a second context,
 // polling fails closed and the mounted account store rejects writes itself.
 useEffect(()=>{
  if(!state.scope)return
  const refresh=()=>{if(!state.scope.active){setLocked('账户或本机同步状态已变化，个人训练档案已保护。');controller.stop();return}if(!shouldPollBuddy(document.visibilityState,navigator.onLine))return;void controller.refresh().catch(e=>{if(mounted.current)setError(e.message)})}
  refresh();const timer=setInterval(refresh,10000);document.addEventListener('visibilitychange',refresh);window.addEventListener('online',refresh)
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('online',refresh)}
 },[state.scope,controller])
 useEffect(()=>{const changed=e=>{if([ACCOUNT_PARTNER_SESSION_KEY,ACCOUNT_PARTNER_LEASE_KEY].includes(e.key)&&state.account&&api.localIdentity()!==state.account.userId){setLocked('登录状态已变化，个人训练档案已保护。');controller.stop()}};window.addEventListener('storage',changed);return()=>window.removeEventListener('storage',changed)},[state.account,controller,api])
 const logout=async()=>{setLoggingOut(true);setRestoreText(null);try{await controller.logout();setLocked('');setError('')}catch(e){setLocked('无法确认退出，请重新检查。');setError(e.message)}finally{setLoggingOut(false)}}
 if(loggingOut||locked)return <main className="page-inner stack"><h1 className="t-title">{loggingOut?'正在退出账户':'个人档案已暂停'}</h1><p className="t-sub">{locked||'原本记录不会被删除。'}</p>{!loggingOut&&<><button type="button" className="btn btn-primary" onClick={()=>location.reload()}>重新检查</button><button type="button" className="text-btn" onClick={logout}>退出账号，返回之前的本机模式</button></>}{error&&<p role="alert" className="error">{error}</p>}</main>
 if(loading)return <main className="boot"><h2 className="t-head">正在确认账户</h2><p className="t-sub">不会改动本机记录。</p></main>
 if(state.account&&state.bindingRequired){
   const raw=storage.getItem(STORE_KEY)
   let exact=null,sets=0
   try{const d=JSON.parse(raw);exact=d.profiles.find(p=>p.id===state.account.legacyProfileId);sets=d.sets.filter(s=>s.profileId===exact?.id).length}catch{}
   const downloadRaw=raw=>{const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='easy-pro-account-recovery.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
   if(state.backupExists)return <main className="page-inner stack"><h1 className="t-title">发现本机个人备份</h1><p className="t-sub">请先恢复或保存原件。不会新建空档案覆盖备份。</p><button type="button" className="btn btn-primary" onClick={()=>{try{const raw=controller.backupOriginal();controller.recoverSnapshot(raw,true);setError('')}catch(e){setError(e.message)}}}>恢复这个个人备份</button><button type="button" className="text-btn" onClick={()=>{try{downloadRaw(controller.backupOriginal())}catch(e){setError(e.message)}}}>保存备份原件</button><button type="button" className="text-btn" onClick={logout}>返回本机模式</button>{error&&<p className="error" role="alert">{error}</p>}</main>
   return <main className="page-inner stack"><h1 className="t-title">确认自己的训练档案</h1><p className="t-sub">已登录 {state.account.displayName}。旧档案仍留在本机；只会导入编号一致、可核对的训练数据，不会转入他人资料。</p>
     {exact&&<button type="button" className="btn btn-primary" onClick={()=>{try{controller.bind({confirm:true,copyExactClaim:true,expectedLegacyRaw:raw});setError('')}catch(e){setError(e.message)}}}>复制已核对的 {sets} 组记录</button>}
     {!exact&&<p className="t-sub">暂未找到能按正式档案编号核对的本机记录。不会按姓名自动认领。</p>}
     <button type="button" className={exact?'btn btn-ghost':'btn btn-primary'} onClick={()=>{try{controller.bind({confirm:true,copyExactClaim:false,expectedLegacyRaw:raw});setError('')}catch(e){setError(e.message)}}}>{exact?'先用空白个人档案（旧记录保留）':'开启个人训练档案'}</button>
     <label className="field"><span>或从已导出的个人备份恢复</span><input type="file" accept=".json,application/json" onChange={async e=>{try{const f=e.target.files?.[0];if(f&&f.size<20*1024*1024)setRestoreText(await f.text());else setError('请选择有效的个人备份文件。')}catch(e){setError(e.message)}}}/></label>
     {restoreText&&<button type="button" className="btn btn-ghost" onClick={()=>{try{controller.restoreBackup(restoreText,true);setRestoreText(null);setError('')}catch(e){setError(e.message)}}}>确认恢复同一账户备份</button>}
     <button type="button" className="text-btn" onClick={logout}>返回原本的本机训练</button>{error&&<p role="alert" className="error">{error}</p>}
   </main>
 }
 const scoped=state.scope
 const legacyState=safeLegacyCloud(storage)
 const blocked=legacyState?.roomKey!==''
 const service={enabled:true,blocked,legacyUnknown:legacyState===null,account:state.account,partners:state.partners,links:state.links,bindingRequired:state.bindingRequired,
   onLogin:(a,p)=>controller.login(a,p),onRegister:typeof api.register==='function'?(a,p)=>controller.register(a,p):undefined,onInvite:n=>controller.invite(n),onUpgrade:p=>controller.upgrade(p),onRespond:(l,a)=>controller.respond(l,a),onCancel:l=>controller.cancel(l),onCloseBuddy:p=>controller.closeBuddy(p),
   recordClient:scoped?recordClient:null,onInbox:scoped?receiveInbox:null, onAccountBackup:scoped?()=>{try{const url=URL.createObjectURL(new Blob([exportAccountBackup({scope:scoped})],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='easy-pro-personal-training-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(e){setError(e.message)}}:undefined, onLogout:logout,onLegacyScopeChanged:notifyCloudChanged,
   warning:error, _deviceScopeChanged:deviceScopeChanged}
 return <StoreProvider key={scoped?.ownerId||'legacy-local'} storage={scoped||storage}><App buddyService={service}/></StoreProvider>
}
