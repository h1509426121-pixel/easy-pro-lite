import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import App from '../src/App.jsx'
import {StoreProvider} from '../src/state/StoreContext.jsx'
import {newAccountDocumentV4} from '../src/core/accountEntryV4.js'
import {STORE_KEY,DEVICE_KEY} from '../src/core/store.js'
import {localDate} from '../src/core/date.js'
import '../src/styles.css'
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002',C='00000000-0000-4000-8000-000000000003'
const day=localDate(),entry='lite-partner:00000000-0000-4000-8000-000000000004'
const own=newAccountDocumentV4(A,'我的账号')
localStorage.setItem(STORE_KEY,JSON.stringify(own))
localStorage.setItem(DEVICE_KEY,JSON.stringify({defaultProfileId:A,lastProfileId:A,theme:'system',subs:{}}))
const unitsTest=new URLSearchParams(location.search).has('units')
const trainingVersion=new URLSearchParams(location.search).has('v1')?1:2
const slot=movementId=>JSON.stringify(['scheme:default:'+B,new Date(day+'T12:00:00Z').getUTCDay()||7,movementId])
const examples=[
 {movementId:'preset:hack-squat',name:'哈克深蹲',weight:20,reps:10,mode:'plates',equipmentId:'eq-a',perSide:false},
 {movementId:'preset:plank',name:'平板支撑',weight:null,reps:40,mode:'body',equipmentId:'',perSide:false},
 {movementId:'preset:farmers-walk',name:'农夫行走',weight:12,reps:30,mode:'dumbbell',equipmentId:'',perSide:false},
 {movementId:'preset:dumbbell-row',name:'哑铃划船',weight:10,reps:8,mode:'dumbbell',equipmentId:'',perSide:true},
 {movementId:'preset:assisted-pull-up',name:'助力引体向上',weight:25,reps:6,mode:'assisted',equipmentId:'',perSide:false},
 {movementId:'preset:bench-press',name:'平板杠铃卧推',weight:null,reps:10,mode:'bar',equipmentId:'',perSide:false},
 {movementId:'preset:hang',name:'悬垂',weight:null,reps:null,mode:'body',equipmentId:'',perSide:false},
]
window.events=[];let pending=null,mine=unitsTest?examples.map((row,i)=>({...row,id:'lite-partner:00000000-0000-4000-8000-0000000000'+String(i+10),revision:'1'})):[]
const client={getDraftScope:()=>A,getTrainingVersion:()=>trainingVersion,loadDraft:()=>pending,saveDraft:(_,v)=>{pending=v;return true},clearDraft:()=>{pending=null;return true},
 submit:async(owner,clientId,data,actor)=>{window.events.push({type:'submit',owner,actor,data});mine=[{id:entry,revision:'1',movementId:data.movementId,name:data.movementName,weight:data.weight,reps:data.reps,mode:data.mode,equipmentId:data.equipmentId,perSide:data.perSide}];return {owner_id:owner,entry_id:entry,duplicate:false}},listDrafts:()=>[]}
function Harness(){
 const [allow,setAllow]=useState(true)
 window.revoke=()=>setAllow(false)
 const stage2Cap=!new URLSearchParams(location.search).has('disabled')
 const service={stage2Buddy:true,stage2Cap,enabled:true,account:{userId:A,accountName:'我的账号'},
  partners:allow?[{id:B,name:'搭子乙',allow:true,allowForMe:true},{id:C,name:'未授权人',allow:false,allowForMe:true}]:[],
  recordClient:stage2Cap?client:null,
  onBuddyToday:stage2Cap?async owner=>{window.events.push({type:'read',owner});return {day,trainingVersion,plan:unitsTest?examples.filter(row=>row.weight!==null).map(({movementId,name,weight,reps,mode,equipmentId,perSide})=>({movementId,name,target:'3组',planSlotId:slot(movementId),previous:{weight,reps,mode,equipmentId,perSide,loadContext:equipmentId?null:mode==='dumbbell'?'standard-free-weight':'machine:助力器械'}})):[{movementId:'preset:bench-press',name:'平板杠铃卧推',target:'3组',planSlotId:slot('preset:bench-press'),previous:{weight:trainingVersion===2?40:99,reps:8,mode:'total',equipmentId:'',perSide:false,loadContext:'standard-free-weight'}}],mine}}:undefined,
  onEditBuddySet:stage2Cap?async(owner,id,revision,clientId,w,r)=>{window.events.push({type:'edit',owner,id,revision,w,r});mine=mine.map(row=>row.id===id?({...row,revision:'2',weight:w,reps:r}):row);return {owner_id:owner,entry_id:id,revision:'2',duplicate:false}}:undefined,
  onCreateBuddyCode:stage2Cap?async()=>({code:'ABCDEF0123456789ABCDEF0123456789',expires_at:'2026-12-27T12:00:00Z'}):undefined,
  onClaimBuddyCode:stage2Cap?async code=>{window.events.push({type:'claim',code});return {status:'accepted'}}:undefined,
  onCancelBuddyCode:stage2Cap?async()=>true:undefined,
 }
 return <StoreProvider><App buddyService={service}/></StoreProvider>
}
createRoot(document.getElementById('root')).render(<Harness/>)
