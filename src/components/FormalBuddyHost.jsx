import { useCallback,useEffect,useRef,useState,useSyncExternalStore } from 'react'
import App from '../App.jsx'
import FreshOnboarding from './FreshOnboarding.jsx'
import AccountCloudBridge from './AccountCloudBridge.jsx'
import { FRIEND_PRODUCT_STAGE1_ENABLED, FRIEND_TRIAL_STAGE2_ENABLED } from '../core/friendTrialPhase.js'
import { ACCOUNT_AUTO_SYNC_ENABLED } from '../core/accountAutoSync.js'
import { markAccountEntryV4, rememberAccountNameV4, lastAccountNameV4,lastAccountEntryWasLoginV4 } from '../core/accountEntryV4.js'
import ProtectedPairHost from './ProtectedPairHost.jsx'
import {readProtectedPairConfig} from '../core/protectedPairConfig.js'
import {enrollProtectedPair,protectedPairEnrollmentAvailable,enrollKeylessPair,keylessPairEnrollmentAvailable,canResumeExistingKeylessPair,attemptResumeExistingKeylessPair} from '../core/protectedPairEnrollment.js'
import {StoreProvider} from '../state/StoreContext.jsx'
import {GUEST_ORIGIN_KEY} from '../core/freshOnboarding.js'
import {isTrialGuest,trialAdoption,trialRegistrationIntent,trialArchive} from '../core/trialGuest.js'
import {STORE_KEY} from '../core/store.js'
import {exportBackup,parseBackup} from '../core/schema.js'
import {CLOUD_KEY,loadCloudState} from '../core/cloudSync.js'
import {ACCOUNT_PARTNER_V2_ENABLED,ACCOUNT_USERNAME_V4_ENABLED,ACCOUNT_PARTNER_SESSION_KEY,ACCOUNT_PARTNER_LEASE_KEY,createAccountPartnerV2} from '../core/accountPartnerV2.js'
import {exportAccountBackup} from '../core/accountScope.js'
import {downloadPersonalAccountBackup} from '../core/accountBackupDownload.js'
import {createPrivateBackup,PRIVATE_BACKUP_V3_ENABLED,PRIVATE_BACKUP_PREFERENCE_KEY} from '../core/privateBackupV3.js'
import {cacheVerifiedOfflineOwner,openOfflineOwnerStorage} from '../core/offlineOwnerCache.js'
import {createFormalBuddyController} from '../core/formalBuddyController.js'
import {createFormalPartnerDraftAdapter,syncFormalPartnerInbox} from '../core/formalPartnerTransport.js'

const PAUSED_LEGACY_FETCH = async () => {
  throw Object.assign(new Error('等待联网恢复搭子同步，本机记录已保存'), { syncRetryable: true })
}
const PAUSED_ROUTE = () => false

function PendingV5ResumeHost({storage,api:injected,onResumed,onFallback,initialPlanIntent}){
  const ready=useRef(false)
  useEffect(()=>{
    let cancelled=false,busy=false
    const check=async()=>{
      if(cancelled||busy||ready.current||navigator.onLine===false||document.visibilityState==='hidden')return
      const editing=document.activeElement?.matches?.('input,textarea,select,[contenteditable=true]')||document.querySelector('[data-editing=true]')
      if(editing)return
      busy=true
      try{
        const result=await attemptResumeExistingKeylessPair({storage,...(injected?{apiFactory:()=>injected}:{})})
        if(cancelled)return
        if(result.status==='resumed'){ready.current=true;onResumed()}
        else if(result.status==='denied'||result.status==='ineligible')onFallback()
      }catch{}
      finally{busy=false}
    }
    void check()
    const timer=setInterval(check,10000)
    window.addEventListener('online',check)
    window.addEventListener('focus',check)
    document.addEventListener('visibilitychange',check)
    return()=>{
      cancelled=true
      clearInterval(timer)
      window.removeEventListener('online',check)
      window.removeEventListener('focus',check)
      document.removeEventListener('visibilitychange',check)
    }
  },[storage,injected,onResumed,onFallback])
  const keylessPair=keylessPairEnrollmentAvailable(storage)
  const service={keylessPair,enabled:true,blocked:true,protectedPair:false,legacyUnknown:false,
    onEnrollPair:keylessPair?args=>enrollKeylessPair({storage,...args}):undefined}
  return <StoreProvider storage={storage} syncFetch={PAUSED_LEGACY_FETCH} syncRouteActive={PAUSED_ROUTE}><App buddyService={service} initialPlanIntent={initialPlanIntent}/></StoreProvider>
}

// Only mounted behind the formal account release gate. The legacy guest store
// and the verified account store are never mounted at the same time.
export default function FormalBuddyHost({storage,enabled=ACCOUNT_PARTNER_V2_ENABLED,api:injected,initialPlanIntent,accountEntry=false,onLegacyRestore}){
 // An existing protected marker, including malformed/unreadable marker, must
 // never fall through to the public room path, even when a flag is disabled.
 const [protectedPair,setProtectedPair]=useState(()=>readProtectedPairConfig(storage).status!=='absent')
 const [pendingV5Resume,setPendingV5Resume]=useState(()=>!protectedPair&&enabled&&canResumeExistingKeylessPair(storage))
 if(protectedPair)return <ProtectedPairHost storage={storage} api={injected}/>
 if(pendingV5Resume)return <PendingV5ResumeHost storage={storage} api={injected} initialPlanIntent={initialPlanIntent} onResumed={()=>setProtectedPair(true)} onFallback={()=>setPendingV5Resume(false)}/>
 if(accountEntry&&!enabled)return <main className="boot"><h2 className="t-head">账号暂不可用</h2><p className="t-sub">原记录保留，请更新后重新打开。</p></main>
 if(!enabled)return <StoreProvider storage={storage}><App initialPlanIntent={initialPlanIntent}/></StoreProvider>
 return <OfflineAwareHost storage={storage} api={injected} initialPlanIntent={initialPlanIntent} accountEntry={accountEntry} onLegacyRestore={onLegacyRestore}/>
}
// A cached private document is merely local data on this same device, not
// remote authentication. Never mount enabled buddy or backup transport here.
function OfflineAwareHost({storage,api,initialPlanIntent,accountEntry,onLegacyRestore}){
 const [offline]=useState(()=>{
   const pending=FRIEND_PRODUCT_STAGE1_ENABLED&&isTrialGuest(storage)&&trialAdoption(storage)
   if(pending&&pending.phase!=='complete')return null
   if(!PRIVATE_BACKUP_V3_ENABLED||navigator.onLine!==false)return null
   try{return openOfflineOwnerStorage({storage,isOffline:()=>navigator.onLine===false})}catch{return null}
 })
 if(!offline)return <EnabledHost storage={storage} api={api} initialPlanIntent={initialPlanIntent} accountEntry={accountEntry} onLegacyRestore={onLegacyRestore}/>
 return <OfflineOwnerApp scope={offline} offlineStartup/>
}
function OfflineOwnerApp({scope,offlineStartup=false}){
 const [online,setOnline]=useState(()=>navigator.onLine!==false)
 useEffect(()=>{
   const refresh=()=>setOnline(navigator.onLine!==false)
   window.addEventListener('online',refresh);window.addEventListener('offline',refresh)
   return()=>{window.removeEventListener('online',refresh);window.removeEventListener('offline',refresh)}
 },[])
 const reconnect=()=>{if(navigator.onLine!==false){scope.freeze();location.reload()}}
 useEffect(()=>{
   // Only new username owners get automatic handoff. Existing offline owners
   // and the old pair retain their exact preexisting behavior.
   if(!scope.accountName)return
   let wanted=offlineStartup, quietSince=0
   const online=()=>{wanted=true;quietSince=0}
   const tick=()=>{
     if(!wanted||navigator.onLine===false||document.visibilityState==='hidden'){quietSince=0;return}
     const focus=document.activeElement
     const editing=focus?.matches?.('input,textarea,select,[contenteditable=true]')||document.querySelector('[role=dialog],[data-editing=true]')
     if(editing){quietSince=0;return}
     if(!quietSince){quietSince=Date.now();return}
     if(Date.now()-quietSince<2000)return
     wanted=false
     scope.freeze();location.reload()
   }
   window.addEventListener('online',online)
   const timer=setInterval(tick,900)
   return()=>{window.removeEventListener('online',online);clearInterval(timer)}
 },[scope,offlineStartup])

 const service={friendTrialAccount:FRIEND_PRODUCT_STAGE1_ENABLED&&Boolean(scope.accountName),enabled:false,account:{userId:scope.ownerId,...(scope.accountName?{accountName:scope.accountName,loginName:scope.accountName}:{})},bindingRequired:false,offlineOwner:true,online,onReconnect:reconnect,onAccountBackup:()=>downloadPersonalAccountBackup(scope.exportBackup()),...(scope.accountName?{autoSync:true,autoSyncStatus:'等待联网'}:{})}
 return <StoreProvider storage={scope} accountSyncV4={Boolean(scope.accountName)}><App buddyService={service} nutritionAccount={{ownerId:scope.ownerId,profileId:scope.profileId}}/></StoreProvider>
}
function safeLegacyCloud(storage){
 // A corrupt/unknown old config is not proof the old room is disconnected.
 try{const raw=storage.getItem(CLOUD_KEY);if(raw!==null){const v=JSON.parse(raw);if(!v||typeof v!=='object'||Array.isArray(v)||typeof v.roomKey!=='string')return null}
 const cfg=loadCloudState(storage);return cfg.roomKey?{roomKey:cfg.roomKey}:{roomKey:''}}catch{return null}
}
export const shouldPollBuddy=(visibility,online)=>visibility!=='hidden'&&online!==false
function EnabledHost({storage,api:injected,initialPlanIntent,accountEntry,onLegacyRestore}){
 // The first-launch choice is consumed by the initial local App instance;
 // a later login or profile-scope remount must not replay onboarding.
 const firstPlanIntent=useRef(initialPlanIntent)
 useEffect(()=>{firstPlanIntent.current=undefined},[])
 const [api]=useState(()=>injected||createAccountPartnerV2({storage,enabled:true}))
 const [controller]=useState(()=>createFormalBuddyController({enabled:true,api,storage,getLegacyCloud:()=>safeLegacyCloud(storage),friendTrial:FRIEND_PRODUCT_STAGE1_ENABLED,friendTrialStage2:FRIEND_TRIAL_STAGE2_ENABLED}))
 const state=useSyncExternalStore(controller.subscribe,controller.snapshot,controller.snapshot)
 const [recordClient]=useState(()=>createFormalPartnerDraftAdapter({api,getScope:()=>controller.snapshot().scope,getPartners:()=>controller.snapshot().partners}))
 const [stage2CapabilityScope,setStage2CapabilityScope]=useState(null)
 const [stage2RecordClient]=useState(()=>createFormalPartnerDraftAdapter({api:{localIdentity:()=>api.localIdentity(),submitLiteRecord:(...args)=>api.submitStage2Buddy(...args)},trainingVersion:owner=>api.stage2BuddyTrainingVersion?.(owner),getScope:()=>controller.snapshot().scope,getPartners:()=>controller.snapshot().partners}))
 useEffect(()=>{
   const scope=state.scope
   setStage2CapabilityScope(null)
   if(!FRIEND_TRIAL_STAGE2_ENABLED||!state.account?.accountName||!scope?.active||scope.ownerId!==scope.profileId||typeof api.stage2BuddyCapability!=='function')return
   let active=true
   api.stage2BuddyCapability(scope.ownerId).then(ok=>{if(active&&ok===true&&scope.active&&controller.snapshot().scope===scope)setStage2CapabilityScope(scope)}).catch(()=>{})
   return()=>{active=false}
 },[state.scope,state.account?.accountName,api,controller])
 const receiveInbox=useCallback(opts=>syncFormalPartnerInbox({...opts,scope:controller.snapshot().scope,api}),[controller,api])
 const [loading,setLoading]=useState(()=>Boolean(api.localIdentity?.()))
 const [error,setError]=useState('')
 const [locked,setLocked]=useState('')
 const [weakNetworkScope,setWeakNetworkScope]=useState(null)
 const [loggingOut,setLoggingOut]=useState(false)
 const [restoreText,setRestoreText]=useState(null)
 const [deviceScopeChanged,setDeviceScopeChanged]=useState(0)
 const [entryPlanIntent,setEntryPlanIntent]=useState(undefined)
 const [bootstrapError,setBootstrapError]=useState('')
 const [bootstrapRetry,setBootstrapRetry]=useState(0)
 const [resumeSettings,setResumeSettings]=useState(null)
 const [trialChoiceBusy,setTrialChoiceBusy]=useState(false)
 const trialGuest=FRIEND_PRODUCT_STAGE1_ENABLED&&isTrialGuest(storage)
 const trialJournal=trialGuest?trialAdoption(storage):null
 const trialIntent=trialGuest?trialRegistrationIntent(storage):null
 const archive=trialGuest?trialArchive(storage):null
 const pendingTrial=trialJournal?.ownerId===state.account?.userId&&trialJournal?.phase!=='complete'&&Boolean(trialJournal)
 const usernameAccount=Boolean(state.account?.accountName)
 const usernameEnabled=ACCOUNT_USERNAME_V4_ENABLED&&ACCOUNT_AUTO_SYNC_ENABLED
 const autoSyncAvailable=usernameEnabled&&typeof api.getAccountSyncPage==='function'&&typeof api.pushAccountSyncBatch==='function'
 const submitTrial=async(name,password,mode)=>{
   if(!autoSyncAvailable)throw Error('账号暂不可用，请稍后重试。')
   setBootstrapError('')
   if(mode==='register')await controller.registerTrial(name,password)
   else await controller.login(name,password)
   setLocked('');setError('')
 }
 useEffect(()=>{
   if(!pendingTrial||trialJournal?.phase==='review'||!state.bindingRequired||!autoSyncAvailable)return
   let cancelled=false
   setBootstrapError('')
   controller.adoptTrial().catch(e=>{if(!cancelled)setBootstrapError(e?.message||'暂未保存到账号，请重试。')})
   return()=>{cancelled=true}
 },[pendingTrial,trialJournal?.phase,state.bindingRequired,state.account?.userId,autoSyncAvailable,bootstrapRetry,controller])
 const submitEntry=async(name,password,mode,intent)=>{
   if(!usernameEnabled||!autoSyncAvailable)throw Error('账号服务暂不可用，请稍后重试。')
   markAccountEntryV4(storage,mode)
   setEntryPlanIntent(mode==='register'?intent:undefined)
   setBootstrapError('')
   try {
     const verified=await (mode==='register'?controller.register(name,password):controller.login(name,password))
     rememberAccountNameV4(storage,verified)
     setLocked('');setError('')
   } catch(error){setEntryPlanIntent(undefined);throw error}
 }
 useEffect(()=>{
   if(!usernameAccount||!state.bindingRequired||!autoSyncAvailable||!accountEntry)return
   let cancelled=false
   setBootstrapError('')
   controller.bootstrapUsername().catch(error=>{if(!cancelled)setBootstrapError(error?.message||'暂时无法核对云端记录。')})
   return()=>{cancelled=true}
 },[usernameAccount,state.bindingRequired,state.account?.userId,autoSyncAvailable,accountEntry,bootstrapRetry,controller])

 // Confirmation, locked, and explicit restore screens are deliberately safe
 // first frames. Their network checks can outlast the APK's OTA watchdog;
 // readiness means a committed UI, not a verified account or writable store.
 const readyAcknowledged=useRef(false)
 const gateVisible=!weakNetworkScope&&Boolean(loggingOut||locked||loading||(state.account&&state.bindingRequired))
 useEffect(()=>{
   if(gateVisible&&!readyAcknowledged.current){
     readyAcknowledged.current=true
     window.EasyProShell?.markReady?.()
   }
 },[gateVisible])
 const mounted=useRef(false)
 const notifyCloudChanged=useCallback(()=>setDeviceScopeChanged(x=>x+1),[])
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
 useEffect(()=>{
  let cancelled=false
  if(!api.localIdentity?.()) {setLoading(false);return}
  if(safeLegacyCloud(storage)?.roomKey!==''){setLocked('保存的账号与旧共享同步状态冲突。为防止误传，已暂停。');setLoading(false);return}
  controller.restore().then(value=>{if(!cancelled&&!value)setLocked('账号登录已失效。请重新登录，个人档案不会被删除。')}).catch(e=>{if(!cancelled){
    // Auth denial and identity mismatch are NOT network failures. Only after
    // a transport outage may same-device verified local data continue offline.
    if(PRIVATE_BACKUP_V3_ENABLED&&(['NETWORK','TIMEOUT'].includes(e?.code)||e?.code==='SERVICE_UNAVAILABLE'&&e.status>=500)){
      try{setWeakNetworkScope(openOfflineOwnerStorage({storage,isOffline:()=>true}));return}catch{}
    }
    setError(e.message);setLocked('暂时无法核对账号，个人档案已保护。')
  }}).finally(()=>{if(!cancelled)setLoading(false)})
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
 useEffect(()=>{
   // Only a real verified account scope can mark that a bound private local
   // archive may later be opened in offline-only mode.
   if(PRIVATE_BACKUP_V3_ENABLED&&state.scope&&navigator.onLine!==false)
     try{cacheVerifiedOfflineOwner({storage,scope:state.scope,accountName:state.account?.accountName})}catch{}
 },[state.scope,storage,state.account?.accountName])
 const [backupStatus,setBackupStatus]=useState('')
 const [backupEnabled,setBackupEnabled]=useState(false)
 const [cloudPreview,setCloudPreview]=useState(null)
 const backupRef=useRef(null)
 const previewRequested=useRef(null)
 const backupAvailable=PRIVATE_BACKUP_V3_ENABLED&&typeof api.getPrivateBackup==='function'&&typeof api.putPrivateBackup==='function'
 // No cloud backup requests simply because a device has a nickname, local
 // profiles or a logged-in buddy account. A distinct opt-in is required.
 const runBackup=useCallback(async()=>{
   const holder=backupRef.current
   if(!holder||!holder.scope.active||!holder.enabled)throw Error('请先开启个人云备份。')
   if(holder.flight)return holder.flight
   const raw=holder.scope.getItem(STORE_KEY)
   const promise=(async()=>{try{
     const result=await holder.client.backup()
     if(backupRef.current!==holder||!holder.enabled)return result
     if(result.status==='conflict'){holder.completedRaw=raw;setBackupStatus('发现另一台设备的不同备份；两份均保留，请先核对。')}
     else {holder.completedRaw=result.matchesCurrent?holder.scope.getItem(STORE_KEY):null;setBackupStatus(result.matchesCurrent?'已备份 · '+new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):'有新记录等待备份')}
     return result
   }catch(e){if(backupRef.current===holder&&holder.enabled)setBackupStatus('备份未完成，原记录仍在本机。');throw e}
   finally{holder.flight=null}})()
   holder.flight=promise;return promise
 },[])
 useEffect(()=>{
   if(usernameAccount||!backupAvailable||!state.scope){backupRef.current=null;setBackupEnabled(false);setBackupStatus('');return}
   const scope=state.scope,holder={scope,enabled:false,completedRaw:null,flight:null}
   holder.client=createPrivateBackup({scope,api,isEnabled:()=>backupRef.current===holder&&holder.enabled})
   try{holder.enabled=scope.getItem(PRIVATE_BACKUP_PREFERENCE_KEY)==='true'}catch{}
   backupRef.current=holder;setBackupEnabled(holder.enabled)
   const check=()=>{
     if(backupRef.current!==holder||!holder.enabled||!scope.active||!shouldPollBuddy(document.visibilityState,navigator.onLine))return
     try{if(scope.getItem(STORE_KEY)!==holder.completedRaw)void runBackup().catch(()=>{})}catch{}
   }
   check();const timer=setInterval(check,15000)
   window.addEventListener('online',check);document.addEventListener('visibilitychange',check)
   return()=>{clearInterval(timer);window.removeEventListener('online',check);document.removeEventListener('visibilitychange',check);if(backupRef.current===holder)backupRef.current=null}
 },[backupAvailable,state.scope,api,runBackup,usernameAccount])
 const toggleBackup=async enabled=>{
   const holder=backupRef.current
   if(!holder||!holder.scope.active)throw Error('账户暂未核验。')
   holder.scope.setItem(PRIVATE_BACKUP_PREFERENCE_KEY,enabled?'true':'false')
   holder.enabled=enabled;setBackupEnabled(enabled)
   if(enabled){holder.completedRaw=null;return runBackup()}
   setBackupStatus('已暂停自动备份，本机和已有云备份保留。')
 }
 useEffect(()=>{
   // Existing identity, missing local account archive. Only a verified account
   // session can preview the same owner's cloud copy. Never auto-restore.
   if(usernameAccount||!backupAvailable||!state.account||!state.bindingRequired||state.backupExists){previewRequested.current=null;setCloudPreview(null);return}
   const owner=state.account.userId
   if(previewRequested.current===owner)return
   previewRequested.current=owner;setCloudPreview({status:'loading'})
   let cancelled=false
   controller.previewCloudBackup().then(value=>{if(!cancelled)setCloudPreview({status:'ready',value})}).catch(()=>{if(!cancelled)setCloudPreview({status:'error'})})
   return()=>{cancelled=true;previewRequested.current=null}
 },[backupAvailable,state.account?.userId,state.bindingRequired,state.backupExists,controller,usernameAccount])
 const logout=async()=>{setResumeSettings(null);setLoggingOut(true);setRestoreText(null);try{await controller.logout();setLocked('');setError('')}catch(e){setLocked('无法确认退出，请重新检查。');setError(e.message)}finally{setLoggingOut(false)}}
 if(weakNetworkScope&&(!trialGuest||!trialJournal||trialJournal?.phase==='complete'))return <OfflineOwnerApp scope={weakNetworkScope}/>
 if(accountEntry&&!loading&&!loggingOut&&(!state.account||locked)){
   if(!usernameEnabled||!autoSyncAvailable)return <main className="page-inner stack"><h1 className="t-title">账号暂不可用</h1><p className="t-sub">本机已有记录保留。请稍后重新打开。</p></main>
   const retry=Boolean(locked||lastAccountNameV4(storage)||lastAccountEntryWasLoginV4(storage))
   return <FreshOnboarding initialLogin={retry} defaultAccountName={lastAccountNameV4(storage)} onRegister={(name,password,intent)=>submitEntry(name,password,'register',intent)}
     onLogin={(name,password)=>submitEntry(name,password,'login')}
     onResetPassword={typeof api.resetPassword==='function'?(name,code,password)=>api.resetPassword(name,code,password):undefined}
     onRestore={!retry?onLegacyRestore:undefined}/>
 }

 if(loggingOut||locked)return <main className="page-inner stack"><h1 className="t-title">{loggingOut?'正在退出账户':'个人档案已暂停'}</h1><p className="t-sub">{locked||'原本记录不会被删除。'}</p>{!loggingOut&&<><button type="button" className="btn btn-primary" onClick={()=>location.reload()}>重新检查</button><button type="button" className="text-btn" onClick={logout}>退出账号，返回之前的本机模式</button></>}{error&&<p role="alert" className="error">{error}</p>}</main>
 if(loading)return <main className="boot"><h2 className="t-head">正在确认账户</h2><p className="t-sub">不会改动本机记录。</p></main>
 if(state.account&&state.bindingRequired){
   if(usernameAccount){
     if(FRIEND_TRIAL_STAGE2_ENABLED&&(trialJournal?.phase==='review'&&pendingTrial||state.trialMergeReview)){
       const choose=async bring=>{if(trialChoiceBusy)return;setTrialChoiceBusy(true);setError('');try{await controller.chooseTrialMerge({bring})}catch(e){setError(e.message)}finally{setTrialChoiceBusy(false)}}
       return <main className="page-inner stack"><h1 className="t-title">带上本机训练记录？</h1><p className="t-sub">原有记录保留，不覆盖账号记录或已有地图。</p><button className="btn btn-primary" disabled={trialChoiceBusy} onClick={()=>choose(true)}>带过去</button><button className="btn btn-ghost" disabled={trialChoiceBusy} onClick={()=>choose(false)}>暂不合并</button>{error&&<p role="alert">{error}</p>}</main>
     }
     if(pendingTrial)return <main className="page-inner stack"><h1 className="t-title">{bootstrapError?'训练记录待保存':'正在保存你的训练记录'}</h1>{bootstrapError&&<><p className="t-sub" role="alert">{bootstrapError}</p><button className="btn btn-primary" onClick={()=>setBootstrapRetry(x=>x+1)}>重试</button>{FRIEND_TRIAL_STAGE2_ENABLED&&trialJournal?.mode==='merge'&&<button className="text-btn" onClick={async()=>{try{await controller.declineFailedTrialMerge();setBootstrapError('')}catch(e){setBootstrapError(e.message)}}}>暂不合并，进入账号</button>}<button className="text-btn" onClick={logout}>稍后再试，返回本机训练</button></>}</main>
     if(trialGuest&&!trialJournal&&!archive&&trialIntent?.accountName===state.account?.accountName)return <main className="page-inner stack"><h1 className="t-title">继续保存本机训练？</h1><p className="t-sub">仅在账号没有训练记录时保存，不覆盖其他记录。</p><button className="btn btn-primary" onClick={async()=>{try{await controller.continueTrialSignup({confirm:true});setError('')}catch(e){setError(e.message)}}}>继续保存本机训练</button><button className="text-btn" onClick={async()=>{try{await controller.restoreExistingUsername();setError('')}catch(e){setError(e.message)}}}>仅恢复账号记录</button><button className="text-btn" onClick={logout}>返回本机训练</button>{error&&<p role="alert">{error}</p>}</main>
     if(trialGuest)return <main className="page-inner stack"><h1 className="t-title">进入已有账号？</h1><p className="t-sub">本机训练不会自动合并或覆盖账号记录。</p><button className="btn btn-primary" onClick={async()=>{try{await controller.restoreExistingUsername();setError('')}catch(e){setError(e.message)}}}>恢复账号记录</button><button className="text-btn" onClick={logout}>返回本机训练</button>{error&&<p role="alert">{error}</p>}</main>
     if(!autoSyncAvailable)return <main className="page-inner stack"><h1 className="t-title">账号档案待核对</h1><p className="t-sub">原有记录保留，请稍后重试。</p><button className="text-btn" onClick={logout}>返回本机训练</button></main>
     if(!accountEntry)return <main className="page-inner stack"><h1 className="t-title">进入个人账号？</h1>
       <p className="t-sub">本机记录保留。无法核对全部记录属于此账号，因此暂不转入。退出登录后仍可继续本机训练。</p>
       <button className="btn btn-primary" type="button" onClick={async()=>{try{await controller.bootstrapUsername({preserveLegacy:true});setError('')}catch(e){setError(e.message)}}}>进入账号</button>
       <button className="btn btn-ghost" type="button" onClick={()=>{try{downloadPersonalAccountBackup(exportBackup(parseBackup(storage.getItem(STORE_KEY))), 'easy-pro-local-training-backup.json');setError('')}catch(e){setError(e?.message||'无法导出，请返回本机训练后导出。')}}}>先导出本机备份</button>
       <button className="text-btn" onClick={logout}>返回本机训练</button>
       <p className="t-cap">如需将旧记录带入账号，请保存备份并联系维护者核对归属。</p>
       {error&&<p className="error" role="alert">{error}</p>}
     </main>
     return <main className="page-inner stack"><h1 className="t-title">{bootstrapError?'未能恢复训练记录':'正在准备训练'}</h1>
       {bootstrapError&&<><p className="t-sub" role="alert">{bootstrapError}</p><button className="btn btn-primary" onClick={()=>setBootstrapRetry(x=>x+1)}>重试</button><button className="text-btn" onClick={logout}>返回登录</button></>}
     </main>
   }

   const raw=storage.getItem(STORE_KEY)
   let exact=null,sets=0
   try{const d=JSON.parse(raw);exact=d.profiles.find(p=>p.id===state.account.legacyProfileId);sets=d.sets.filter(s=>s.profileId===exact?.id).length}catch{}
   const downloadRaw=raw=>{const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='easy-pro-account-recovery.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
   if(state.backupExists)return <main className="page-inner stack"><h1 className="t-title">发现本机个人备份</h1><p className="t-sub">请先恢复或保存原件。不会新建空档案覆盖备份。</p><button type="button" className="btn btn-primary" onClick={()=>{try{const raw=controller.backupOriginal();controller.recoverSnapshot(raw,true);setError('')}catch(e){setError(e.message)}}}>恢复这个个人备份</button><button type="button" className="text-btn" onClick={()=>{try{downloadRaw(controller.backupOriginal())}catch(e){setError(e.message)}}}>保存备份原件</button><button type="button" className="text-btn" onClick={logout}>返回本机模式</button>{error&&<p className="error" role="alert">{error}</p>}</main>
   if(backupAvailable&&cloudPreview?.status==='loading')return <main className="page-inner stack"><h1 className="t-title">正在核对个人备份</h1><p className="t-sub">保留本机原件，不会自动创建或覆盖档案。</p></main>
   if(backupAvailable&&cloudPreview?.status==='ready'&&cloudPreview.value.document)return <main className="page-inner stack"><h1 className="t-title">发现你的云备份</h1><p className="t-sub">已核对当前账号。恢复不会删除原有本机档案。</p><button className="btn btn-primary" onClick={async()=>{try{await controller.restoreCloudBackup(cloudPreview.value,true);setError('')}catch(e){setError(e.message)}}}>恢复个人云备份</button><button className="text-btn" onClick={logout}>返回原本的本机训练</button>{error&&<p role="alert" className="error">{error}</p>}</main>
   if(backupAvailable&&(!cloudPreview||cloudPreview.status==='error'))return <main className="page-inner stack"><h1 className="t-title">暂时无法核对个人云备份</h1><p className="t-sub">为避免重复建档，先保留原有本机记录。</p><button className="btn btn-primary" onClick={()=>location.reload()}>重新检查</button><button className="text-btn" onClick={logout}>返回本机训练</button></main>
   const originRaw=backupAvailable?storage.getItem(GUEST_ORIGIN_KEY):null
   let guestName=''
   if(originRaw&&cloudPreview?.value?.revision==='0'){
     try{const d=JSON.parse(raw),marker=JSON.parse(originRaw);if(d.profiles?.length===1&&d.profiles[0].id===marker.profileId&&state.account.userId===state.account.legacyProfileId)guestName=d.profiles[0].name}catch{}
   }
   return <main className="page-inner stack"><h1 className="t-title">确认自己的训练档案</h1><p className="t-sub">已登录 {state.account.displayName}。旧档案仍留在本机；只会导入编号一致、可核对的训练数据，不会转入他人资料。</p>
     {guestName&&<button type="button" className="btn btn-primary" onClick={async()=>{try{await controller.adoptGuest({expectedGuestRaw:raw,expectedOriginRaw:originRaw,consent:true});setError('')}catch(e){setError(e.message)}}}>将「{guestName}」的本机训练复制到此账号</button>}
     {exact&&<button type="button" className="btn btn-primary" onClick={()=>{try{controller.bind({confirm:true,copyExactClaim:true,expectedLegacyRaw:raw});setError('')}catch(e){setError(e.message)}}}>复制已核对的 {sets} 组记录</button>}
     {!exact&&<p className="t-sub">暂未找到能按正式档案编号核对的本机记录。不会按姓名自动认领。</p>}
     <button type="button" className={exact?'btn btn-ghost':'btn btn-primary'} onClick={()=>{try{controller.bind({confirm:true,copyExactClaim:false,expectedLegacyRaw:raw,generic:backupAvailable});setError('')}catch(e){setError(e.message)}}}>{exact||guestName?'使用空白个人档案（原记录保留）':'开启个人训练档案'}</button>
     <label className="field"><span>或从已导出的个人备份恢复</span><input type="file" accept=".json,application/json" onChange={async e=>{try{const f=e.target.files?.[0];if(f&&f.size<20*1024*1024)setRestoreText(await f.text());else setError('请选择有效的个人备份文件。')}catch(e){setError(e.message)}}}/></label>
     {restoreText&&<button type="button" className="btn btn-ghost" onClick={()=>{try{controller.restoreBackup(restoreText,true);setRestoreText(null);setError('')}catch(e){setError(e.message)}}}>确认恢复同一账户备份</button>}
     <button type="button" className="text-btn" onClick={logout}>返回原本的本机训练</button>{error&&<p role="alert" className="error">{error}</p>}
   </main>
 }
 const scoped=state.scope
 const legacyState=safeLegacyCloud(storage)
 const blocked=legacyState?.roomKey!==''
 const canAdoptTrialNow=()=>Boolean(FRIEND_PRODUCT_STAGE1_ENABLED&&isTrialGuest(storage)&&!trialArchive(storage)&&trialAdoption(storage)?.phase!=='complete')
 const trialLocal=trialGuest&&!state.account&&!archive&&trialJournal?.phase!=='complete'
 const stage2Mode=FRIEND_TRIAL_STAGE2_ENABLED&&usernameAccount&&scoped?.ownerId===scoped?.profileId
 const stage2Cap=stage2Mode&&scoped?.active&&stage2CapabilityScope===scoped
 const stage2Action=fn=>async(...args)=>{
   if(!stage2Cap||controller.snapshot().scope!==scoped||!scoped.active)throw Error('训练搭子暂不可用。')
   const result=await fn(...args,scoped.ownerId)
   if(!scoped.active||controller.snapshot().scope!==scoped)throw Error('账号已变化，请重新核对。')
   return result
 }
 const keylessPair=!state.account&&keylessPairEnrollmentAvailable(storage)
 const service={stage2Buddy:stage2Mode,stage2Cap,keylessPair,
   onCreateBuddyCode:stage2Cap?stage2Action(()=>api.createStage2BuddyCode(scoped.ownerId)):undefined,
   onCancelBuddyCode:stage2Cap?stage2Action(()=>api.cancelStage2BuddyCode(scoped.ownerId)):undefined,
   onClaimBuddyCode:stage2Cap?stage2Action(async code=>{const result=await api.claimStage2BuddyCode(code,scoped.ownerId);await controller.refresh();return result}):undefined,
   onBuddyToday:stage2Cap?stage2Action((peer,owner)=>api.stage2BuddyToday(peer,owner)):undefined,
   onEditBuddySet:stage2Cap?stage2Action((...args)=>api.editStage2Buddy(...args)):undefined,
friendTrialGuest:trialLocal,friendTrialAccount:FRIEND_PRODUCT_STAGE1_ENABLED&&Boolean(scoped)&&usernameAccount,
   enabled:true,blocked,legacyUnknown:legacyState===null,account:state.account,partners:state.partners,links:state.links,bindingRequired:state.bindingRequired,
   resumeSettings:scoped&&state.account&&!state.bindingRequired?resumeSettings:null,
   onResumeSettingsConsumed:()=>setResumeSettings(null),
   localArchiveOnly:!state.account&&!blocked&&!trialLocal&&storage.getItem(STORE_KEY)!==null,
   settingsAccountName:archive?.accountName||trialJournal?.accountName||trialIntent?.accountName,
   onResetPassword:usernameEnabled&&typeof api.resetPassword==='function'?(name,code,password)=>api.resetPassword(name,code,password):undefined,
   onSettingsAuthenticate:async(origin,mode,name,password)=>{
     if(!['backup','buddies'].includes(origin)||!['login','register'].includes(mode)||state.account)throw Error('账号状态已变化，请重新打开。')
     setResumeSettings(origin)
     try{if(canAdoptTrialNow())await submitTrial(name,password,mode);else await (mode==='register'?controller.register(name,password):controller.login(name,password))}
     catch(e){setResumeSettings(null);throw e}
   },
   onRenameAccount:backupAvailable&&scoped?name=>controller.renameAccount(name):undefined,
   onLogin:(a,p)=>canAdoptTrialNow()?submitTrial(a,p,'login'):controller.login(a,p),onRegister:typeof api.register==='function'&&!(trialGuest&&(archive||trialJournal?.phase==='complete'))?((a,p)=>canAdoptTrialNow()?submitTrial(a,p,'register'):controller.register(a,p)):undefined,onInvite:stage2Mode?undefined:n=>controller.invite(n),onUpgrade:stage2Mode?undefined:p=>controller.upgrade(p),onRespond:stage2Mode?undefined:(l,a)=>controller.respond(l,a),onCancel:stage2Mode?undefined:l=>controller.cancel(l),onCloseBuddy:p=>controller.closeBuddy(p),
   recordClient:scoped?(stage2Mode?(stage2Cap?stage2RecordClient:null):recordClient):null,onInbox:scoped?receiveInbox:null, onAccountBackup:scoped?()=>downloadPersonalAccountBackup(exportAccountBackup({scope:scoped})):undefined, onLogout:logout,onLegacyScopeChanged:notifyCloudChanged,
   usernameEnabled:autoSyncAvailable,backupV3Available:!usernameAccount&&backupAvailable,backupV3Enabled:backupEnabled,backupV3Status:backupStatus,onEnableBackup:()=>toggleBackup(true),onDisableBackup:()=>toggleBackup(false),onBackupNow:runBackup,
   onEnrollPair:keylessPair?args=>enrollKeylessPair({storage,...args}):!state.account&&protectedPairEnrollmentAvailable(storage)?args=>enrollProtectedPair({storage,...args}):undefined,
   guestArchive:!state.account&&(storage.getItem('easy-pro-lite-v3-guest-adopted-owner')!==null||trialJournal?.phase==='complete'||Boolean(archive)),
   warning:error, _deviceScopeChanged:deviceScopeChanged}
 if(usernameAccount&&!autoSyncAvailable)return <main className="page-inner stack"><h1 className="t-title">账号暂不可用</h1><p className="t-sub">原记录保留，自动同步服务暂未验证。</p></main>
 return <StoreProvider key={scoped?.ownerId||'legacy-local'} storage={scoped||storage} accountSyncV4={Boolean(scoped&&usernameAccount)}>{scoped&&usernameAccount?
   <AccountCloudBridge scope={scoped} api={api} service={service} initialPlanIntent={entryPlanIntent}/>:
   <App buddyService={service} nutritionAccount={scoped?{ownerId:scoped.ownerId,profileId:scoped.profileId}:undefined} initialPlanIntent={scoped?undefined:firstPlanIntent.current}/>}</StoreProvider>
}
