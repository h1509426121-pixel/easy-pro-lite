import { normalizeCloudEndpoint } from './cloudConfig.js'
// Per-install proof: only a newly generated cryptographic token authenticates
// an approved device. The displayed short code is never a login credential.
export const DEVICE_RECOVERY_ENABLED=import.meta.env?.VITE_EASY_DEVICE_RECOVERY_V6==='true'
const TARGET_ROSTER=import.meta.env?.VITE_EASY_DEVICE_RECOVERY_ROSTER||''
export const DEVICE_RECOVERY_KEY='easy-pro-device-recovery-v6'
const ENDPOINT='https://imamiqvdqyhhxbzabnao.supabase.co'
const sameEndpoint=value=>normalizeCloudEndpoint(value)===ENDPOINT
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
export const isDeviceToken=s=>typeof s==='string'&&/^epd6_[a-f0-9]{64}$/.test(s)
const profileIds=doc=>{
 const ids=doc?.profiles?.map(x=>x?.id)
 return Array.isArray(ids)&&ids.length===2&&ids.every(x=>typeof x==='string'&&x.length>0&&x.length<=250)&&new Set(ids).size===2?ids.sort():null
}
const digest=async (s,crypto)=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))
const parse=raw=>{try{return JSON.parse(raw)}catch{return null}}
const persist=(storage,value)=>{
 const raw=JSON.stringify(value);storage.setItem(DEVICE_RECOVERY_KEY,raw)
 if(storage.getItem(DEVICE_RECOVERY_KEY)!==raw)throw Error('设备保存失败')
}
export function disableDeviceRecovery(storage){
 persist(storage,{disabled:true})
}
async function rpc(config,name,body,fetchImpl){
 if(!sameEndpoint(config?.endpoint)||typeof config?.anonKey!=='string'||!config.anonKey)throw Error('设备网络不可用')
 const controller=new AbortController()
 const timeout=setTimeout(()=>controller.abort(),6000)
 try{
  const response=await fetchImpl(ENDPOINT+'/rest/v1/rpc/'+name,{method:'POST',redirect:'error',credentials:'omit',headers:{'Content-Type':'application/json',apikey:config.anonKey,Authorization:'Bearer '+config.anonKey},body:JSON.stringify(body),signal:controller.signal})
  if(!response.ok)throw Error('设备恢复暂不可用')
  return await response.json()
 }finally{clearTimeout(timeout)}
}
export async function checkDeviceRecovery({storage,config,document,cryptoImpl=globalThis.crypto,fetchImpl=globalThis.fetch,enabled=DEVICE_RECOVERY_ENABLED,expectedRoster=TARGET_ROSTER}){
 if(!enabled||!sameEndpoint(config?.endpoint)||!config?.anonKey||isDeviceToken(config.roomKey))return null
 const ids=profileIds(document)
 if(!ids||!(/^[a-f0-9]{64}$/.test(expectedRoster))||await digest(JSON.stringify(ids),cryptoImpl)!==expectedRoster)return null
 const raw=storage.getItem(DEVICE_RECOVERY_KEY)
 let state=raw?parse(raw):null
 if(raw!==null&&(!state||state.disabled===true||!isDeviceToken(state.token)||JSON.stringify(ids)!==JSON.stringify(state.ids)))return null
 if(!state){
   const token='epd6_'+hex(cryptoImpl.getRandomValues(new Uint8Array(32)))
   state={token,ids,requested:false};persist(storage,state)
 }
 const same=()=>{const live=parse(storage.getItem(DEVICE_RECOVERY_KEY));return live?.disabled!==true&&live?.token===state.token&&JSON.stringify(live.ids)===JSON.stringify(ids)}
 const request=async()=>{
  const result=await rpc(config,'easy_v6_device_request',{p_device_hash:await digest(state.token,cryptoImpl),p_profile_ids:ids,p_prior_hash:config.roomKey?await digest(config.roomKey,cryptoImpl):null},fetchImpl)
  if(same()){state={...state,requested:true};persist(storage,state)}
  return result
 }
 const status=()=>rpc(config,'easy_v6_device_status',{p_token:state.token},fetchImpl)
 let result=state.requested?await status():await request()
 if(!same())return null
 if(['expired','unknown'].includes(result?.state)){result=await request();if(!same())return null}
 // Even if the hash-only request reports approved, prove possession with
 // the device secret before persisting a new data route.
 if(result?.state==='approved'){
  result=await status()
  if(!same()||result?.state!=='approved')return null
  return {state:'approved',config:{...config,endpoint:ENDPOINT,roomKey:state.token,offline:false,cursor:0,lastPushAt:'',stamps:config.stamps||{}}}
 }
 if(result?.state==='pending'&&/^[a-f0-9]{12}$/.test(result.code)&&typeof result.expires_at==='string')return {state:'pending',code:result.code}
 return null
}
export function reportDeviceReady(config,cursor,fetchImpl=globalThis.fetch){
 if(!isDeviceToken(config.roomKey))return Promise.resolve(false)
 return rpc(config,'easy_v6_device_ready',{p_token:config.roomKey,p_cursor:cursor},fetchImpl)
}
export function revokeDevice(config,fetchImpl=globalThis.fetch){
 if(!isDeviceToken(config.roomKey))return Promise.resolve(false)
 return rpc(config,'easy_v6_device_revoke',{p_token:config.roomKey},fetchImpl)
}
