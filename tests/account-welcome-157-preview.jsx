import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import FreshOnboarding from '../src/components/FreshOnboarding.jsx'
import Chrome from '../src/components/Chrome.jsx'
import { StoreProvider } from '../src/state/StoreContext.jsx'
import { emptyDocument } from '../src/core/schema.js'
import { STORE_KEY } from '../src/core/store.js'
import '../src/styles.css'
const wait = () => new Promise(resolve=>setTimeout(resolve,120))
let calls = 0
function Harness(){
  const [result,setResult]=useState(null)
  if(result) {
    const memory=new Map([[STORE_KEY,JSON.stringify({...emptyDocument(),profiles:[{id:'owner',name:'可编辑昵称'}]})]])
    const storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,String(v)),removeItem:k=>memory.delete(k)}
    return <StoreProvider storage={storage}><Chrome tab="training" accountOwnerId="owner" accountName={result.name} onOpenSettings={()=>{}}>
      <p role="status">{result.kind}：{result.name}：{result.intent??''}</p>
    </Chrome></StoreProvider>
  }
  const authenticate=async(kind,name,password,intent)=>{
    calls++
    window.syntheticCallCount=calls
    await wait()
    if(name==='已占用') throw Error('账号名已被使用')
    if(password!=='synthetic-password') throw Error('请检查账号和密码')
    setResult({kind,name,intent})
  }
  return <FreshOnboarding onRegister={(name,pw,intent)=>authenticate('注册',name,pw,intent)}
    onLogin={(name,pw)=>authenticate('登录',name,pw)}
    onResetPassword={async(name,code,pw)=>{
      await wait()
      if (name!=='hanyu'||code!=='r4.'+'a'.repeat(64)||pw!=='synthetic-password') throw Error('重置未完成')
      window.syntheticResetCount=(window.syntheticResetCount||0)+1
    }}
    onRestore={async()=>{throw Error('测试环境不恢复实际记录')}}/>
}
createRoot(document.querySelector('#root')).render(<Harness/>)
