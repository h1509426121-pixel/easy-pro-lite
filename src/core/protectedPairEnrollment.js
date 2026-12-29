// Explicit, one-time enrollment of an existing first-party legacy space.
// Never establish membership: the server's authenticated pair pull is the
// proof. Login and verification use memory-only credentials until the durable
// routing marker is confirmed. Training/cloud source bytes are never written.
import { createAccountPartnerV2, ACCOUNT_PARTNER_SESSION_KEY as SESSION, ACCOUNT_PARTNER_LEASE_KEY as LEASE } from './accountPartnerV2.js'
import { PROTECTED_PAIR_CONFIG_KEY, readProtectedPairConfig } from './protectedPairConfig.js'
import { STORE_KEY } from './store.js'
import { CLOUD_KEY } from './cloudSync.js'
import { safePublicKey } from './cloudConfig.js'
import { TRAINING_ARRAYS, validateDocument } from './schema.js'

export const PROTECTED_PAIR_ENROLLMENT_ENABLED = import.meta.env?.VITE_EASY_PROTECTED_PAIR_V3 === 'true'
const FORMAT='easy-pro-v3-protected-pair'
const ENDPOINT='https://imamiqvdqyhhxbzabnao.supabase.co'
const validId=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s)
const opaque=s=>typeof s==='string'&&s.length>0&&s.length<=65536&&!/\s/u.test(s)
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const fail=(message,code='ENROLLMENT_FAILED')=>{throw Object.assign(Error(message),{code})}
const blocked=()=>fail('身份接入尚未完整保存。旧房间不会自动接回，本机训练原件保持不变。请重新打开软件并核对本人账号。','ENROLLMENT_BLOCKED')
const changed=()=>fail('本机记录、同步进度或身份状态刚刚变化，未接入。请重新确认后重试。')
const unavailable=()=>fail('当前没有可安全接入的原有双人同步。原本机记录保持不变。')
const parse=raw=>{try{return JSON.parse(raw)}catch{unavailable()}}
function memoryStorage(){
 const map=new Map()
 return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k),clear:()=>map.clear()}
}
function sessionMatches(raw,lease,ownerId,{requireFresh=false}={}){
 try{
  const s=JSON.parse(raw)
  return object(s)&&s.tenant===ENDPOINT&&s.user_id===ownerId&&opaque(lease)&&s.lease===lease&&
    opaque(s.access_token)&&opaque(s.refresh_token)&&s.must_change_password===false&&Number.isSafeInteger(s.expires_at)&&
    (!requireFresh||s.expires_at>Math.floor(Date.now()/1000))
 }catch{return false}
}
// Routing evidence only, not an authenticated session: the prior attempt may
// have written a new lease and failed to write its session, leaving an old
// same-owner session with no matching lease. Never use these stale bytes for
// login, requests, or member identity. They only allow an explicit fresh
// verification to replace that same protected owner's existing local cache.
function sessionBelongsToProtectedOwner(raw,ownerId){
 try{const s=JSON.parse(raw);return object(s)&&s.tenant===ENDPOINT&&s.user_id===ownerId}catch{return false}
}
function enrollmentSource(storage){
 const docRaw=storage.getItem(STORE_KEY),cloudRaw=storage.getItem(CLOUD_KEY),markerRaw=storage.getItem(PROTECTED_PAIR_CONFIG_KEY)
 const sessionRaw=storage.getItem(SESSION),lease=storage.getItem(LEASE)
 if(typeof docRaw!=='string'||typeof cloudRaw!=='string')unavailable()
 const doc=parse(docRaw),cloud=parse(cloudRaw)
 if(validateDocument(doc)||!TRAINING_ARRAYS.every(k=>Array.isArray(doc[k]))||!doc.profiles.length)unavailable()
 const cursor=cloud?.cursor??0
 if(!object(cloud)||typeof cloud.endpoint!=='string'||cloud.endpoint.replace(/\/+$/,'')!==ENDPOINT||
    typeof cloud.roomKey!=='string'||!/^[\x21-\x7e]{8,128}$/.test(cloud.roomKey)||(cloud.offline!==undefined&&cloud.offline!==false)||
    (cloud.anonKey!==undefined&&cloud.anonKey!==''&&!safePublicKey(cloud.anonKey))||
    !Number.isSafeInteger(cursor)||cursor<0)unavailable()
 const marker=readProtectedPairConfig(storage)
 if(markerRaw!==null&&marker.status!=='ready')blocked()
 if(markerRaw===null&&marker.status!=='absent')blocked()
 // Never interrupt an existing formal session to claim an old shared space.
 // A retry after marker-first persistence may replace only that same verified owner.
 if(sessionRaw!==null&&(!marker.config||!sessionBelongsToProtectedOwner(sessionRaw,marker.config.ownerId)))blocked()
 return {docRaw,cloudRaw,markerRaw,sessionRaw,lease,roomKey:cloud.roomKey,cursor,ownerId:marker.config?.ownerId??null}
}
export function protectedPairEnrollmentAvailable(storage,enabled=PROTECTED_PAIR_ENROLLMENT_ENABLED){
 if(enabled!==true)return false
 try {
  const source=enrollmentSource(storage)
  // Already-enrolled with a valid cached session needs no routine entry.
  // Explicit re-verification is available in protected settings even if the
  // server has since revoked/expired that session; never auto-login.
  return Boolean(source.roomKey)
 }catch{return false}
}

/** apiFactory receives a NEW in-memory storage object. Actual storage receives
 * only the final marker then the verified lease/session bytes, synchronously,
 * after membership proof and the exact source/current identity fences. */
export async function enrollProtectedPair({storage,apiFactory=createAccountPartnerV2,account,password,consent,enabled=PROTECTED_PAIR_ENROLLMENT_ENABLED}={}){
 const input=typeof account==='string'?account.trim():''
 if(enabled!==true||consent!==true||!(/^[0-9]{11}$/.test(input)||/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(input))||
    typeof password!=='string'||!password.length||password.length>1024)fail('请使用自己的已有账号，确认后再接入。')
 const source=enrollmentSource(storage)
 const sourceStable=()=>storage.getItem(STORE_KEY)===source.docRaw&&storage.getItem(CLOUD_KEY)===source.cloudRaw&&
   storage.getItem(PROTECTED_PAIR_CONFIG_KEY)===source.markerRaw&&storage.getItem(SESSION)===source.sessionRaw&&storage.getItem(LEASE)===source.lease
 const transient=memoryStorage()
 const api=apiFactory({storage:transient,enabled:true})
 let markerCommitted=false,sessionRaw=null,leaseRaw=null,sessionWritten=false,leaseWritten=false
 try{
  const me=await api.login(input,password)
  const owner=me?.user_id
  if(!validId(owner)||me.must_change_password!==false||me.active===false||me.is_anonymous===true||
      api.localIdentity()!==owner||(source.ownerId&&source.ownerId!==owner))fail('个人账号无法核对为当前双人同步的成员，未接入。')
  if(!sourceStable())changed()
  // Authorization-only evidence. The returned rows are intentionally discarded.
  if(!Array.isArray(await api.pairPull(source.roomKey,source.cursor,owner))||api.localIdentity()!==owner)
    fail('无法确认双人同步成员资格，未接入。')
  if(!sourceStable())changed()
  // Authentication can refresh during pairPull; transfer only the final,
  // verified session that still matches the same owner and its lease.
  leaseRaw=transient.getItem(LEASE);sessionRaw=transient.getItem(SESSION)
  if(!sessionMatches(sessionRaw,leaseRaw,owner,{requireFresh:true}))fail('账号验证未完整完成，未接入。')
  const markerRaw=JSON.stringify({format:FORMAT,ownerId:owner,roomKey:source.roomKey,endpoint:ENDPOINT})
  if(!sourceStable())changed()
  // Crash boundary: a visible marker selects the protected, local-first
  // host even if the following auth transfer fails. Never undo this marker.
  if(source.markerRaw===null)storage.setItem(PROTECTED_PAIR_CONFIG_KEY,markerRaw)
  markerCommitted=true
  const actual=readProtectedPairConfig(storage)
  if(storage.getItem(PROTECTED_PAIR_CONFIG_KEY)!==(source.markerRaw??markerRaw)||actual.status!=='ready'||actual.config.ownerId!==owner||
      storage.getItem(STORE_KEY)!==source.docRaw||storage.getItem(CLOUD_KEY)!==source.cloudRaw||
      storage.getItem(SESSION)!==source.sessionRaw||storage.getItem(LEASE)!==source.lease)blocked()
  if(leaseRaw!==source.lease){leaseWritten=true;storage.setItem(LEASE,leaseRaw)}
  if(storage.getItem(LEASE)!==leaseRaw||storage.getItem(SESSION)!==source.sessionRaw)blocked()
  if(sessionRaw!==source.sessionRaw){sessionWritten=true;storage.setItem(SESSION,sessionRaw)}
  if(storage.getItem(SESSION)!==sessionRaw||storage.getItem(LEASE)!==leaseRaw||
      storage.getItem(PROTECTED_PAIR_CONFIG_KEY)!==(source.markerRaw??markerRaw)||storage.getItem(STORE_KEY)!==source.docRaw||
      storage.getItem(CLOUD_KEY)!==source.cloudRaw)blocked()
  // The active token has now been transferred; remove only memory copies.
  // Logging this session out would revoke the newly enrolled device.
  transient.clear()
  return {status:'ready',ownerId:owner}
 }catch(error){
  let uncertain=markerCommitted
  // If a failing write partially persisted the marker, leave the protected
  // route selected. Only remove exact auth bytes this attempt wrote; never
  // undo the marker or replace potentially foreign credentials.
  try{
    if(storage.getItem(PROTECTED_PAIR_CONFIG_KEY)!==source.markerRaw)uncertain=true
    if(sessionWritten&&storage.getItem(SESSION)===sessionRaw){storage.removeItem(SESSION);if(storage.getItem(SESSION)!==null)uncertain=true}
    if(leaseWritten&&storage.getItem(LEASE)===leaseRaw){storage.removeItem(LEASE);if(storage.getItem(LEASE)!==null)uncertain=true}
  }catch{uncertain=true}
  try{
    if(transient.getItem(SESSION)!==null){const outcome=await api.logout();if(outcome?.remoteRevoked!==true||transient.getItem(SESSION)!==null)uncertain=true}
  }catch{uncertain=true}
  transient.clear()
  if(uncertain)blocked()
  // Do not propagate raw transport errors which could contain credentials.
  if(error?.code==='ENROLLMENT_FAILED')throw error
  fail('无法确认双人同步成员资格或网络连接，未接入。原记录保持不变。')
 }
}

// Account-only migration follows the existing protected marker/lease fence,
// but the opaque route is a public pair ID, never the historical shared key.
export const KEYLESS_PAIR_ENABLED=import.meta.env?.VITE_EASY_KEYLESS_PAIR_V5==='true'
const keylessRoute=pairId=>'pair-v5:'+pairId
const keylessSource=storage=>{
  const docRaw=storage.getItem(STORE_KEY),cloudRaw=storage.getItem(CLOUD_KEY),markerRaw=storage.getItem(PROTECTED_PAIR_CONFIG_KEY),sessionRaw=storage.getItem(SESSION),lease=storage.getItem(LEASE)
  if(typeof docRaw!=='string')unavailable()
  const doc=parse(docRaw),cloud=cloudRaw===null?{}:parse(cloudRaw)
  if(validateDocument(doc)||!TRAINING_ARRAYS.every(k=>Array.isArray(doc[k]))||doc.profiles.length!==2||!object(cloud))unavailable()
  const ids=doc.profiles.map(p=>p.id).sort()
  if(new Set(ids).size!==2||ids.some(id=>typeof id!=='string'||!id))unavailable()
  let marker=null
  if(markerRaw!==null){
    marker=parse(markerRaw)
    if(!object(marker)||marker.format!==FORMAT||marker.endpoint!==ENDPOINT||!validId(marker.ownerId)||
       typeof marker.roomKey!=='string'||!marker.roomKey.startsWith('pair-v5:')||!validId(marker.roomKey.slice(8)))blocked()
  }
  if(sessionRaw!==null&&(!marker||!sessionBelongsToProtectedOwner(sessionRaw,marker.ownerId)))blocked()
  return {docRaw,cloudRaw,markerRaw,sessionRaw,lease,marker,cloud,ids}
}
export function keylessPairEnrollmentAvailable(storage,enabled=KEYLESS_PAIR_ENABLED){
  if(!enabled)return false
  try{keylessSource(storage);return true}catch{return false}
}
export async function enrollKeylessPair({storage,apiFactory=createAccountPartnerV2,account,password,consent,enabled=KEYLESS_PAIR_ENABLED}={}){
  const input=typeof account==='string'?account.trim():''
  if(!enabled||consent!==true||!input||typeof password!=='string'||!password.length||password.length>1024)
    fail('请使用自己的已有账号，确认后接入原双人空间。')
  const src=keylessSource(storage)
  const stable=()=>storage.getItem(STORE_KEY)===src.docRaw&&storage.getItem(CLOUD_KEY)===src.cloudRaw&&
    storage.getItem(PROTECTED_PAIR_CONFIG_KEY)===src.markerRaw&&storage.getItem(SESSION)===src.sessionRaw&&storage.getItem(LEASE)===src.lease
  const ephemeral=memoryStorage()
  const api=apiFactory({storage:ephemeral,enabled:true})
  let markerCommitted=false,sessionRaw=null,leaseRaw=null,sessionWritten=false,leaseWritten=false
  try{
    const me=await api.login(input,password),owner=me?.user_id
    if(!validId(owner)||me.must_change_password!==false||me.active===false||me.is_anonymous===true||
      api.localIdentity()!==owner||(src.marker&&src.marker.ownerId!==owner))unavailable()
    const info=await api.keylessPairInfo(owner)
    const samePair=value=>validId(value?.pair_id)&&Array.isArray(value?.profile_ids)&&value.profile_ids.length===2&&
      JSON.stringify([...value.profile_ids].sort())===JSON.stringify(src.ids)&&src.ids.includes(value.own_profile_id)
    if(!samePair(info)||!stable())unavailable()
    const route=keylessRoute(info.pair_id)
    if(src.marker&&src.marker.roomKey!==route)unavailable()
    const joined=await api.keylessPairJoin(src.ids,owner)
    if(!samePair(joined)||joined.pair_id!==info.pair_id||joined.own_profile_id!==info.own_profile_id||joined.consented!==true||api.localIdentity()!==owner||!stable())unavailable()
    if(!Array.isArray(await api.pairPull(route,0,owner))||api.localIdentity()!==owner||!stable())unavailable()
    leaseRaw=ephemeral.getItem(LEASE);sessionRaw=ephemeral.getItem(SESSION)
    if(!sessionMatches(sessionRaw,leaseRaw,owner,{requireFresh:true}))unavailable()
    const markerRaw=JSON.stringify({format:FORMAT,ownerId:owner,roomKey:route,endpoint:ENDPOINT})
    // Always full-pull through verified account route. Preserve local training
    // and stamp evidence; there is never a fallback to the prior public key.
    const cloudRaw=JSON.stringify({endpoint:ENDPOINT,anonKey:'',roomKey:route,offline:false,cursor:0,lastPushAt:'',stamps:object(src.cloud.stamps)?src.cloud.stamps:{}})
    if(src.markerRaw===null)storage.setItem(PROTECTED_PAIR_CONFIG_KEY,markerRaw)
    markerCommitted=true
    if(storage.getItem(PROTECTED_PAIR_CONFIG_KEY)!==(src.markerRaw??markerRaw)||storage.getItem(STORE_KEY)!==src.docRaw||
       storage.getItem(CLOUD_KEY)!==src.cloudRaw||storage.getItem(SESSION)!==src.sessionRaw||storage.getItem(LEASE)!==src.lease)blocked()
    storage.setItem(CLOUD_KEY,cloudRaw)
    const actual=readProtectedPairConfig(storage)
    if(storage.getItem(CLOUD_KEY)!==cloudRaw||actual.status!=='ready'||actual.config.roomKey!==route||
        storage.getItem(STORE_KEY)!==src.docRaw)blocked()
    if(leaseRaw!==src.lease){leaseWritten=true;storage.setItem(LEASE,leaseRaw)}
    if(storage.getItem(LEASE)!==leaseRaw||storage.getItem(SESSION)!==src.sessionRaw)blocked()
    if(sessionRaw!==src.sessionRaw){sessionWritten=true;storage.setItem(SESSION,sessionRaw)}
    if(storage.getItem(SESSION)!==sessionRaw||storage.getItem(LEASE)!==leaseRaw||storage.getItem(CLOUD_KEY)!==cloudRaw||
       storage.getItem(PROTECTED_PAIR_CONFIG_KEY)!==(src.markerRaw??markerRaw)||storage.getItem(STORE_KEY)!==src.docRaw)blocked()
    ephemeral.clear()
    return {status:'ready',ownerId:owner}
  }catch(error){
    let uncertain=markerCommitted
    try{
      if(storage.getItem(PROTECTED_PAIR_CONFIG_KEY)!==src.markerRaw)uncertain=true
      if(sessionWritten&&storage.getItem(SESSION)===sessionRaw){storage.removeItem(SESSION);if(storage.getItem(SESSION)!==null)uncertain=true}
      if(leaseWritten&&storage.getItem(LEASE)===leaseRaw){storage.removeItem(LEASE);if(storage.getItem(LEASE)!==null)uncertain=true}
    }catch{uncertain=true}
    try{if(ephemeral.getItem(SESSION)!==null)await api.logout()}catch{}
    ephemeral.clear()
    if(uncertain)blocked()
    fail('未能确认原双人账号及档案，原记录保留。')
  }
}

// Automatic continuation of an already authenticated, pre-reviewed original
// shared archive. Local names/IDs and the legacy room secret are NOT proof of
// identity. A missing/revoked device session never grants remote access.
export function canResumeExistingKeylessPair(storage,enabled=KEYLESS_PAIR_ENABLED){
 if(!enabled)return false
 try{
   const raw=storage.getItem(SESSION),lease=storage.getItem(LEASE),doc=parse(storage.getItem(STORE_KEY))
   const owner=raw&&parse(raw)?.user_id
   return storage.getItem(PROTECTED_PAIR_CONFIG_KEY)===null&&validId(owner)&&sessionMatches(raw,lease,owner)&&
     !validateDocument(doc)&&doc.profiles.length===2&&new Set(doc.profiles.map(p=>p.id)).size===2
 }catch{return false}
}
const retryableResumeError = error =>
  error?.name === 'TypeError' || error?.name === 'NetworkError' || error?.name === 'TimeoutError'
  || ['NETWORK', 'TIMEOUT', 'RATE_LIMITED'].includes(error?.code)
  || (error?.code === 'SERVICE_UNAVAILABLE' && Number(error?.status) >= 500)
  || (typeof navigator !== 'undefined' && navigator.onLine === false)

export async function attemptResumeExistingKeylessPair({storage,apiFactory=createAccountPartnerV2,enabled=KEYLESS_PAIR_ENABLED}={}){
 if(!canResumeExistingKeylessPair(storage,enabled))return {status:'ineligible'}
 try{
   const docRaw=storage.getItem(STORE_KEY),cloudRaw=storage.getItem(CLOUD_KEY),lease=storage.getItem(LEASE)
   if(storage.getItem(PROTECTED_PAIR_CONFIG_KEY)!==null||!docRaw||!lease)return {status:'ineligible'}
   const doc=parse(docRaw),cloud=cloudRaw===null?{}:parse(cloudRaw)
   if(validateDocument(doc)||!TRAINING_ARRAYS.every(k=>Array.isArray(doc[k]))||doc.profiles.length!==2||!object(cloud))return {status:'ineligible'}
   const ids=doc.profiles.map(p=>p.id).sort()
   if(new Set(ids).size!==2||ids.some(id=>typeof id!=='string'||!id))return {status:'ineligible'}
   const api=apiFactory({storage,enabled:true,timeoutMs:5000}),owner=api.localIdentity()
   if(!validId(owner)||!sessionMatches(storage.getItem(SESSION),lease,owner))return {status:'denied'}
   const authStable=()=>storage.getItem(PROTECTED_PAIR_CONFIG_KEY)===null&&storage.getItem(LEASE)===lease&&
     sessionMatches(storage.getItem(SESSION),lease,owner,{requireFresh:true})&&api.localIdentity()===owner
   const stable=()=>storage.getItem(STORE_KEY)===docRaw&&storage.getItem(CLOUD_KEY)===cloudRaw&&authStable()
   const raceOutcome=()=>authStable()?{status:'retry'}:{status:'denied'}
   const me=await api.restore()
   if(me?.user_id!==owner||me.active===false||me.must_change_password!==false||me.is_anonymous===true) return {status:'denied'}
   if(!stable())return raceOutcome()
   const info=await api.keylessPairInfo(owner)
   const samePair=v=>validId(v?.pair_id)&&Array.isArray(v.profile_ids)&&v.profile_ids.length===2&&
     JSON.stringify([...v.profile_ids].sort())===JSON.stringify(ids)&&ids.includes(v.own_profile_id)
   if(!samePair(info))return {status:'denied'}
   if(!stable())return raceOutcome()
   const route=keylessRoute(info.pair_id)
   const joined=info.consented===true?info:await api.keylessPairJoin(ids,owner)
   if(!samePair(joined)||joined.pair_id!==info.pair_id||joined.own_profile_id!==info.own_profile_id||joined.consented!==true)return {status:'denied'}
   if(!stable())return raceOutcome()
   if(!Array.isArray(await api.pairPull(route,0,owner)))return {status:'denied'}
   if(!stable())return raceOutcome()
   const markerRaw=JSON.stringify({format:FORMAT,ownerId:owner,roomKey:route,endpoint:ENDPOINT})
   const nextCloud=JSON.stringify({endpoint:ENDPOINT,anonKey:'',roomKey:route,offline:false,cursor:0,lastPushAt:'',stamps:object(cloud.stamps)?cloud.stamps:{}})
   storage.setItem(PROTECTED_PAIR_CONFIG_KEY,markerRaw)
   if(storage.getItem(PROTECTED_PAIR_CONFIG_KEY)!==markerRaw||storage.getItem(STORE_KEY)!==docRaw||storage.getItem(CLOUD_KEY)!==cloudRaw||
      storage.getItem(LEASE)!==lease||api.localIdentity()!==owner)return {status:'denied'}
   storage.setItem(CLOUD_KEY,nextCloud)
   return storage.getItem(CLOUD_KEY)===nextCloud&&readProtectedPairConfig(storage).status==='ready'
     ? {status:'resumed'} : {status:'denied'}
 }catch(error){
   return retryableResumeError(error) ? {status:'retry',error} : {status:'denied',error}
 }
}

export async function resumeExistingKeylessPair(options={}){
 return (await attemptResumeExistingKeylessPair(options)).status==='resumed'
}
