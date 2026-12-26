import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import PartnerRecordSheet from '../src/components/PartnerRecordSheet.jsx'
import {useLayerStack} from '../src/hooks/useLayerStack.js'
import '../src/styles.css'
const owner='11000000-0000-4000-8000-000000000001'
const helper='11000000-0000-4000-8000-000000000002'
const plan=new URLSearchParams(location.search)
if(plan.get('dark')) document.documentElement.dataset.theme='dark'
const buddy={id:owner,name:'甲',allow:true}
window.calls=[];let wait=null
window.resolveNext=()=>{if(wait){wait();wait=null}}
const ack={owner_id:owner,entry_id:'lite-partner:33000000-0000-4000-8000-000000000001',duplicate:false}
const client={
 getDraftScope:()=>helper,
 loadDraft:()=>JSON.parse(localStorage.getItem('partner-matrix-pending')||'null'),
 saveDraft:(_owner,p)=>{localStorage.setItem('partner-matrix-pending',JSON.stringify(p));return true},
 clearDraft:()=>{localStorage.removeItem('partner-matrix-pending');return true},
 submit:async(...args)=>{
  const first=window.calls.length===0; const same=window.calls.some(x=>x[1]===args[1]);window.calls.push(args)
  if(first&&plan.get('failure'))throw new Error('simulated-ack-lost')
  if(first&&plan.get('busy'))await new Promise(resolve=>wait=resolve)
  return {...ack,duplicate:same}
 }
}
function Harness(){
 const layers=useLayerStack()
 return <main style={{padding:16}}><button className="btn" onClick={()=>layers.open('partner-record')}>开始代记</button>
 {layers.isMounted('partner-record')&&<PartnerRecordSheet buddy={buddy} client={client} open={layers.isOpen('partner-record')} onClose={()=>layers.close('partner-record')} layers={layers}/>}</main>
}
createRoot(document.getElementById('root')).render(<Harness/>)
