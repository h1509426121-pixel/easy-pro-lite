import {useCallback,useEffect,useRef,useState} from 'react'
import {useStore} from '../state/StoreContext.jsx'
import {prepareEmergencyAccountRestore,confirmEmergencyAccountRestore} from '../core/accountScope.js'
import {createAccountAutoSync} from '../core/accountAutoSync.js'
import App from '../App.jsx'
import {createNutritionSync,NUTRITION_SYNC_AVAILABLE} from '../core/nutritionSync.js'
import {nutritionStore} from '../core/nutritionStore.js'

// Only mounted under a verified, account-scoped StoreProvider. All remote
// application uses the provider's exact current-reference + disk CAS commit.
export default function AccountCloudBridge({scope,api,service,initialPlanIntent}){
 const {document:trainingDocument,getCurrentDocument,commit,device,updateDevice}=useStore()
 const [status,setStatus]=useState('等待同步')
 const [warning,setWarning]=useState('')
 const engine=useRef(null), active=useRef(false), paused=useRef(false), manual=useRef(0), deferred=useRef(false)
 paused.current=device.accountSyncPaused===true
 const autoSafe=()=>!document.querySelector('[data-editing=true],[role=dialog]')
 const run=useCallback(async({explicit=false}={})=>{
   const current=engine.current
   if(!current||!active.current||paused.current||!scope.active)return {status:'pending'}
   if(navigator.onLine===false){setStatus('等待联网');return {status:'pending'}}
   if(document.visibilityState==='hidden')return {status:'pending'}
   if(explicit)manual.current++
   try{
     const result=await current.sync()
     if(engine.current!==current||!active.current)return result
     if(result.status==='synced'){setStatus('已同步');setWarning('')}
     else if(result.status==='conflict'){setStatus('待核对');setWarning('部分记录需要核对，原记录已保留。')}
     else {setStatus('等待同步')}
     return result
   }catch(error){
     if(deferred.current){deferred.current=false;setStatus('等待同步');return {status:'pending'}}
     if(engine.current===current&&active.current){setStatus('未同步');setWarning('训练记录尚未同步，已保存在本机。')}
     throw error
   }finally{if(explicit)manual.current--}
 },[scope])
 useEffect(()=>{
   active.current=true
   const local=createAccountAutoSync({scope,api,getDocument:getCurrentDocument,
      commitDocument:(next,expectedDocument)=>{
        if(!active.current||!scope.active)return false
        if(!manual.current&&!autoSafe()){deferred.current=true;return false}
        return commit(next,{fromSync:true,expectedDocument})
      },
      isEnabled:()=>active.current&&engine.current===local&&scope.active&&!paused.current})
   engine.current=local
   const wake=()=>{if(navigator.onLine!==false&&document.visibilityState!=='hidden'&&autoSafe())void run().catch(()=>{})}
   const offline=()=>{setStatus('等待联网')}
   wake()
   const timer=setInterval(wake,15000)
   window.addEventListener('online',wake);window.addEventListener('offline',offline)
   document.addEventListener('visibilitychange',wake)
   return()=>{active.current=false;engine.current=null;local.stop();clearInterval(timer);window.removeEventListener('online',wake);window.removeEventListener('offline',offline);document.removeEventListener('visibilitychange',wake)}
 },[scope,api,getCurrentDocument,commit,run])
 useEffect(()=>{
   if(paused.current){setStatus('待核对');setWarning('恢复后的记录需核对再同步。');return}
   const timer=setTimeout(()=>{if(autoSafe())void run().catch(()=>{})},800)
   return()=>clearTimeout(timer)
 },[trainingDocument,device.accountSyncPaused,run])
 // Separate opt-in nutrition sync. Does not change or pause training sync.
 const [nutritionStatus,setNutritionStatus]=useState('仅本机')
 const nutritionEngine=useRef(null)
 const runNutrition=useCallback(async()=>{
   const current=nutritionEngine.current
   if(!current||!scope.active)return
   if(navigator.onLine===false){setNutritionStatus('等待联网');return}
   if(document.visibilityState==='hidden')return
   try{
     const result=await current.run()
     if(nutritionEngine.current===current&&scope.active)setNutritionStatus(result==='synced'?'已同步':result==='disabled'?'仅本机':'等待同步')
   }catch{if(nutritionEngine.current===current&&scope.active)setNutritionStatus('未同步 · 本机已保留')}
 },[scope])
 useEffect(()=>{
   if(!NUTRITION_SYNC_AVAILABLE||typeof api.pullNutrition!=='function'||typeof api.pushNutrition!=='function')return
   let active=true
   const local=createNutritionSync({store:nutritionStore,scope,api,isActive:()=>active&&scope.active})
   nutritionEngine.current=local
   const wake=()=>void runNutrition()
   wake()
   const timer=setInterval(wake,15000)
   window.addEventListener('online',wake);document.addEventListener('visibilitychange',wake);document.addEventListener('resume',wake)
   return()=>{active=false;nutritionEngine.current=null;clearInterval(timer);window.removeEventListener('online',wake);document.removeEventListener('visibilitychange',wake);document.removeEventListener('resume',wake)}
 },[scope,api,runNutrition])
 const recoveryCall=async(method,...args)=>{
   const current=engine.current
   if(!current||!active.current||!scope.active||typeof current[method]!=='function')throw Error('恢复功能暂不可用。')
   const mutating=method==='restoreDeletedRow'||method==='resolveConflict'
   if(mutating)manual.current++
   let result
   try{result=await current[method](...args)}finally{if(mutating)manual.current--}
   if(engine.current!==current||!active.current)throw Error('账号状态已变化，请重新打开。')
   if(result?.status==='synced'){setStatus('已同步');setWarning('')}
   else if(result?.status==='conflict'){setStatus('待核对');setWarning('部分记录需要核对，原记录已保留。')}
   return result
 }
 const resumeSync=async()=>{
   if(!paused.current)return run({explicit:true})
   if(!updateDevice({accountSyncPaused:false}))throw Error('未能恢复同步，请重试。')
   paused.current=false
   setStatus('等待同步');setWarning('')
   return run({explicit:true})
 }
 const previewAccountRestore=text=>prepareEmergencyAccountRestore({scope,text,current:getCurrentDocument()})
 const applyAccountRestore=preview=>{
   const current=getCurrentDocument()
   // Preview is tied to the verified scope and exact on-disk document. Do
   // not pause or write if it is stale, forged, or contains no additions.
   const next=confirmEmergencyAccountRestore({scope,preview,consent:true,current})
   if(!preview.summary.added)return false
   if(!paused.current&&!updateDevice({accountSyncPaused:true}))throw Error('未能暂停同步，原记录保留。')
   paused.current=true
   // AccountSync's in-flight requests now fail their enabled check. The
   // provider CAS defends any update that raced the preview. Preserve
   // imported IDs, timestamps and current tombstones rather than restamp.
   let error=''
   if(!commit(next,{fromSync:true,expectedDocument:current,onError:e=>{error=e}}))throw Error(error||'未能保存备份，原记录保留。')
   setStatus('待核对');setWarning('恢复后的记录需核对再同步。')
   return true
 }
 const onLogout=async()=>{
   // Finish the exact current document, including an inbox commit arriving
   // during the first sync. After the final synchronous check, controller.logout
   // freezes the scope synchronously before its network await.
   for(let i=0;i<3;i++){
     const before=getCurrentDocument(),raw=JSON.stringify(before)
     const result=await run({explicit:true})
     if(result.status!=='synced')break
     if(getCurrentDocument()===before&&JSON.stringify(before)===raw){await service.onLogout?.();return}
   }
   throw Error('还有记录未同步，请联网核对后再退出。')
 }
 return <App initialPlanIntent={initialPlanIntent} nutritionAccount={{ownerId:scope.ownerId,profileId:scope.profileId,available:NUTRITION_SYNC_AVAILABLE&&typeof api.pullNutrition==='function'&&typeof api.pushNutrition==='function',status:nutritionStatus,run:runNutrition}} buddyService={{...service,autoSync:true,autoSyncStatus:status,autoSyncWarning:warning,autoSyncPaused:device.accountSyncPaused===true,onResumeAutoSync:resumeSync,onAutoSyncNow:()=>run({explicit:true}),onListRecoverable:typeof api.getAccountSyncRecoverable==='function'?after=>recoveryCall('listRecoverable',after):undefined,onRestoreDeleted:entry=>recoveryCall('restoreDeletedRow',entry),onListConflicts:()=>recoveryCall('listConflicts'),onReviewConflict:entry=>recoveryCall('reviewConflict',entry),onResolveConflict:(entry,choice)=>recoveryCall('resolveConflict',entry,choice),onPreviewAccountRestore:scope.ownerId===scope.profileId?previewAccountRestore:undefined,onRestoreAccountBackup:scope.ownerId===scope.profileId?applyAccountRestore:undefined,onLogout}}/>
}
