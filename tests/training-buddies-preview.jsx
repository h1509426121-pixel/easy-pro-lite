import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import TrainingBuddies from '../src/components/TrainingBuddies.jsx'
import App from '../src/App.jsx'
import {StoreProvider} from '../src/state/StoreContext.jsx'
import '../src/styles.css'
const q=new URLSearchParams(location.search)
if(q.get('theme')==='dark')document.documentElement.dataset.theme='dark'
function Preview(){
 const [me,setMe]=useState(q.get('state')==='login'?null:{userId:'synthetic-account',displayName:'甲'})
 const [partners,setPartners]=useState(q.get('state')==='empty'?[]:[{id:'synthetic-yu',name:'乙',allow:true,allowForMe:true}])
 const [links,setLinks]=useState(q.get('state')==='incoming'?[{id:'synthetic-request',incoming:true,otherName:'新搭子',mutual:true}]:[])
 const [record,setRecord]=useState('')
 const service={enabled:true,account:me,partners,links,blocked:q.get('state')==='blocked',onLogin:async()=>setMe({userId:'synthetic-account',displayName:'甲'}),onRecord:p=>setRecord(p.name),onInvite:async()=>setLinks([{id:'fake-out',incoming:false,mutual:true}]),onCancel:async()=>setLinks([]),onRespond:async(l,accept)=>{setLinks([]);if(accept)setPartners(p=>[...p,{id:'new',name:l.otherName,allow:true,allowForMe:true}])},onCloseBuddy:async(p)=>setPartners(x=>x.filter(y=>y.id!==p.id))}
 return <main className="drawer-body stack" style={{maxWidth:480,margin:'0 auto',paddingTop:24}}><header className="sheet-head"><h2 className="t-head">训练人</h2></header><section className="group"><ul className="list-group"><li><div className="list-row list-row--passive"><span className="avatar">甲</span><span className="list-main"><span className="list-title">何 <span className="tag">当前</span></span><span className="t-sub">本机训练人</span></span></div></li></ul></section><TrainingBuddies service={service}/>{record&&<p role="status">为{record}记组（模拟）</p>}</main>
}
const service={enabled:true,account:{userId:'synthetic-account',displayName:'甲'},partners:[{id:'synthetic-yu',name:'乙',allow:true,allowForMe:true}],links:[],onRecord:()=>{},onCloseBuddy:()=>{},onInvite:()=>{}}
createRoot(document.getElementById('root')).render(q.get('state')==='app' ? <StoreProvider><App buddyService={service}/></StoreProvider>:<Preview/>);
