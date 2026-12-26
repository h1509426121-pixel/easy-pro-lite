import {useCallback,useEffect,useRef,useState} from 'react'
import {useStore} from '../state/StoreContext.jsx'
import {createAccountAutoSync} from '../core/accountAutoSync.js'
import App from '../App.jsx'

// Only mounted under a verified, account-scoped StoreProvider. All remote
// application uses the provider's exact current-reference + disk CAS commit.
export default function AccountCloudBridge({scope,api,service,initialPlanIntent}){
 const {document:trainingDocument,getCurrentDocument,commit,device}=useStore()
 const [status,setStatus]=useState('等待同步')
 const [warning,setWarning]=useState('')
 const engine=useRef(null), active=useRef(false), paused=useRef(false)
 paused.current=device.accountSyncPaused===true
 const run=useCallback(async()=>{
   const current=engine.current
   if(!current||!active.current||paused.current||!scope.active)return {status:'pending'}
   if(navigator.onLine===false){setStatus('等待联网');return {status:'pending'}}
   if(document.visibilityState==='hidden')return {status:'pending'}
   try{
     const result=await current.sync()
     if(engine.current!==current||!active.current)return result
     if(result.status==='synced'){setStatus('已同步');setWarning('')}
     else if(result.status==='conflict'){setStatus('待核对');setWarning('部分记录需要核对，原记录已保留。')}
     else {setStatus('等待同步')}
     return result
   }catch(error){
     if(engine.current===current&&active.current){setStatus('未同步');setWarning('训练记录尚未同步，已保存在本机。')}
     throw error
   }
 },[scope])
 useEffect(()=>{
   active.current=true
   const local=createAccountAutoSync({scope,api,getDocument:getCurrentDocument,
      commitDocument:(next,expectedDocument)=>active.current&&scope.active&&commit(next,{fromSync:true,expectedDocument}),
      isEnabled:()=>active.current&&engine.current===local&&scope.active&&!paused.current})
   engine.current=local
   const wake=()=>{if(navigator.onLine!==false&&document.visibilityState!=='hidden')void run().catch(()=>{})}
   const offline=()=>{setStatus('等待联网')}
   wake()
   const timer=setInterval(wake,15000)
   window.addEventListener('online',wake);window.addEventListener('offline',offline)
   document.addEventListener('visibilitychange',wake)
   return()=>{active.current=false;engine.current=null;local.stop();clearInterval(timer);window.removeEventListener('online',wake);window.removeEventListener('offline',offline);document.removeEventListener('visibilitychange',wake)}
 },[scope,api,getCurrentDocument,commit,run])
 useEffect(()=>{
   if(paused.current){setStatus('待核对');setWarning('恢复后的记录需核对再同步。');return}
   const timer=setTimeout(()=>void run().catch(()=>{}),800)
   return()=>clearTimeout(timer)
 },[trainingDocument,device.accountSyncPaused,run])
 const onLogout=async()=>{
   const result=await run()
   if(result.status!=='synced')throw Error('还有记录未同步，请联网核对后再退出。')
   await service.onLogout?.()
 }
 return <App initialPlanIntent={initialPlanIntent} buddyService={{...service,autoSync:true,autoSyncStatus:status,autoSyncWarning:warning,onAutoSyncNow:run,onLogout}}/>
}
