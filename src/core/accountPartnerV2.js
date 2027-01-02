// Formal Easy account transport only. It never reuses passphrase-room credentials,
// creates accounts, writes an account document, or merges received sets into Lite.
// All methods are opt-in behind the build flag; adoption requires a separate review.
import { normalizeAccountName } from './accountName.js'
import { FRIEND_TRIAL_CONFIG } from './friendTrialConfig.js'
import {validBuddyTrainingSet,hasBuddyTrainingIntent,validBuddyPlanSlot,validBuddyPrior} from './buddyTrainingV2.js'

const ORIGIN = FRIEND_TRIAL_CONFIG.enabled ? FRIEND_TRIAL_CONFIG.origin : 'https://imamiqvdqyhhxbzabnao.supabase.co'
const PUBLIC_KEY = FRIEND_TRIAL_CONFIG.enabled ? FRIEND_TRIAL_CONFIG.key : 'sb_publishable_fHXqlbBUM2WFbl2mHdja6w_AqmoT0bW'
export const ACCOUNT_PARTNER_SESSION_KEY = 'easy-pro-v2-account-auth-v1'
export const ACCOUNT_PARTNER_LEASE_KEY = 'easy-pro-v2-account-lease-v1'
export const ACCOUNT_PARTNER_V2_ENABLED = import.meta.env?.VITE_EASY_ACCOUNT_PARTNER_V2 === 'true'
export const ACCOUNT_USERNAME_V4_ENABLED = import.meta.env?.VITE_EASY_ACCOUNT_USERNAME_V4 === 'true'

const MAP = x => x !== null && typeof x === 'object' && !Array.isArray(x) && Object.getPrototypeOf(x) === Object.prototype
const UID = x => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)
const id = x => UID(x) ? x.toLowerCase() : null
const sameID = (a,b) => id(a) !== null && id(a) === id(b)
const safeString = (value,max,allowEmpty=false) => typeof value === 'string' && (allowEmpty || value.trim().length>0) && Array.from(value).length<=max && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)
const opaque = x => typeof x === 'string' && x.length>0 && x.length<=65536 && !/\s/.test(x)
const email = x => typeof x === 'string' && x.length<=320 && /^[^\s@<>]+@[^\s@<>]+$/.test(x) ? x.toLowerCase() : null
const day = x => typeof x==='string' && !x.startsWith('0000-') && /^\d{4}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x+'T00:00:00Z')) && new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x
const date = x => typeof x==='string' && /^\d{4}-\d{2}-\d{2}T/.test(x) && Number.isFinite(Date.parse(x))
const seq = x => Number.isSafeInteger(x) && x>=0
const only = (value, allowed) => MAP(value) && Object.keys(value).every(k=>allowed.includes(k))
const ERROR = Object.freeze({
  FEATURE_DISABLED:'训练搭子暂未启用。', INVALID_INPUT:'输入不正确，请检查后重试。',
  INVALID_RECORD:'训练记录格式不正确，未发送。', INVALID_RESPONSE:'账户服务返回了异常内容，本机记录未受影响。',
  IDENTITY_MISMATCH:'账户身份校验失败，请重新登录。', OWNER_MISMATCH:'记录所属账号不一致，已停止处理。',
  SESSION_REQUIRED:'请先登录正式账户。', SESSION_CHANGED:'登录状态发生变化，请重新确认当前账号。',
  STORAGE_DENIED:'本机无法安全保存登录状态，请检查存储权限。',
  TIMEOUT:'网络较慢，操作超时，请重试。', NETWORK:'网络连接失败，请稍后重试。',
  SERVICE_UNAVAILABLE:'账户服务暂时不可用，请稍后重试。', SYNC_HEAD_CHANGED:'另一台设备有新记录，正在重新同步。', RPC_UNAVAILABLE:'账户服务接口暂不可用。',
  INVALID_CREDENTIALS:'账号或密码不正确。', ACCOUNT_REQUIRED:'账户尚未激活或需要更换密码。',
  ACCOUNT_NOT_FOUND:'没有找到这个账号。', ACCOUNT_NAME_TAKEN:'这个账号名已经使用，请换一个名字或前往登录。', WEAK_PASSWORD:'密码至少 8 个字符。', INVALID_RESET_CODE:'重置码无效或已过期。', RESET_PENDING:'重置暂未完成，请联系维护者核对，原记录保留。', INVALID_TARGET:'不能邀请自己。',
  ALREADY_LINKED:'你们已经是搭子了。', TOO_MANY_REQUESTS:'邀请过多，请稍后重试。',
  INVALID_REQUEST:'邀请已失效或已处理。', PARTNER_NOT_AUTHORIZED:'对方还没有授权你代记。',
  RATE_LIMITED:'操作过于频繁，请稍后重试。',
  STAGE2_PLAN_CHANGED:'对方的今日计划已变化，本组尚未保存。',
  STAGE2_TODAY_ONLY:'只能代记今日训练，本组尚未保存。',
  INVALID_LITE_LOAD_CONTEXT:'器械或计重方式需要核对，本组尚未保存。',
  INVALID_LITE_EQUIPMENT:'器械与对方的计划不一致，本组尚未保存。',
})
const fail = (code,status=0) => Object.assign(new Error(ERROR[code] || ERROR.SERVICE_UNAVAILABLE),{code,status})
const assert = (condition,code='INVALID_RESPONSE') => { if(!condition) throw fail(code) }
const requireUID = x => { assert(UID(x),'INVALID_INPUT'); return id(x) }
// GoTrue marks anonymous users explicitly. Older responses may omit the field;
// never let a true or malformed explicit marker become a formal session.
const requireNonAnonymous = user => assert(user?.is_anonymous===undefined||user.is_anonymous===false,'ACCOUNT_REQUIRED')

function errorFrom(status,body) {
  const reported=[body?.code,body?.error_code,body?.message,body?.error].filter(x=>typeof x==='string')
  // Explicit account/service error codes are more informative than a generic
  // HTTP 404. Preserve PostgREST's schema-cache miss as an RPC problem.
  if(reported.includes('PGRST202'))return fail('RPC_UNAVAILABLE',status)
  if(reported.includes('ACCOUNT_NOT_FOUND'))return fail('ACCOUNT_NOT_FOUND',status)
  if(status===404)return fail('RPC_UNAVAILABLE',status)
  if(status===429)return fail('RATE_LIMITED',status)
  for(const code of ['ACCOUNT_REQUIRED','ACCOUNT_NOT_FOUND','ACCOUNT_NAME_TAKEN','WEAK_PASSWORD','INVALID_RESET_CODE','RESET_PENDING','INVALID_INPUT','SYNC_HEAD_CHANGED','STAGE2_PLAN_CHANGED','STAGE2_TODAY_ONLY','INVALID_LITE_LOAD_CONTEXT','INVALID_LITE_EQUIPMENT','INVALID_TARGET','ALREADY_LINKED','TOO_MANY_REQUESTS','INVALID_REQUEST','PARTNER_NOT_AUTHORIZED']) {
    if(reported.includes(code))return fail(code,status)
  }
  if(reported.includes('invalid_credentials')||reported.includes('Invalid login credentials'))return fail('INVALID_CREDENTIALS',status)
  if(status===401||status===403)return fail('SESSION_REQUIRED',status)
  return fail('SERVICE_UNAVAILABLE',status)
}

const SET_FIELDS = ['w','r','sec','min','speed','incline','level','m','rir','rpe','note','type','done','t','sides','id']
const SIMPLE_SET_FIELDS = SET_FIELDS.filter(k=>k!=='sides')
function validSet(s,side=false) {
  if(!only(s,side?SIMPLE_SET_FIELDS:SET_FIELDS))return false
  for(const [k,v] of Object.entries(s)) {
    if(k==='sides') {
      if(v!==null && (!only(v,['L','R']) || Object.values(v).some(row=>!validSet(row,true))))return false
    } else if(v===null) continue
    else if(k==='note'||k==='type'||k==='id') { if(!safeString(v,k==='note'?4000:250,true))return false }
    else if(k==='done') {if(typeof v!=='boolean')return false}
    else if(typeof v!=='number'||!Number.isFinite(v))return false
  }
  return true
}
export function validAccountPartnerRecord(rec) {
  if(!only(rec,['id','payload'])||!safeString(rec.id,250)||!only(rec.payload,['kind','sessionId','d','start','exId','set']))return false
  const p=rec.payload
  if(p.kind!=='set'||!safeString(p.sessionId,1000)||!safeString(p.exId,1000)||!day(p.d)||!validSet(p.set))return false
  if(p.start!==undefined&&(!Number.isFinite(p.start)||p.start<0))return false
  return new TextEncoder().encode(JSON.stringify(p)).length<=65000
}
// Secure UUID is generated once, at creation. A retry must reuse the same record ID and payload.
export function createAccountPartnerRecordId() {
  if(typeof globalThis.crypto?.randomUUID==='function') return 'lite-pr-'+globalThis.crypto.randomUUID()
  // Android WebView can be an insecure context. getRandomValues is still available there.
  if(typeof globalThis.crypto?.getRandomValues!=='function')throw fail('SERVICE_UNAVAILABLE')
  const bytes=globalThis.crypto.getRandomValues(new Uint8Array(16))
  return 'lite-pr-'+Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('')
}

const LITE_FIELDS=['day','movementId','movementName','equipmentId','mode','weight','reps','perSide','note']
const noControls=x=>!/[\u0000-\u001F\u007F-\u009F]/.test(x)
const LITE_MODES=['total','plates','dumbbell','assisted','bar','body']
export function validLitePartnerSet(set) {
  return only(set,LITE_FIELDS)&&Object.keys(set).length===LITE_FIELDS.length&&day(set.day)
    &&safeString(set.movementId,160)&&noControls(set.movementId)&&safeString(set.movementName,100,true)&&noControls(set.movementName)&&safeString(set.equipmentId,100,true)&&noControls(set.equipmentId)
    &&LITE_MODES.includes(set.mode)&&(set.weight===null||(Number.isFinite(set.weight)&&set.weight>=0))
    &&(set.reps===null||(Number.isSafeInteger(set.reps)&&set.reps>=0))
    &&(set.weight!==null||set.reps!==null)&&(!['bar','body'].includes(set.mode)||set.weight===null)
    &&typeof set.perSide==='boolean'&&safeString(set.note,1000,true)&&!/[\u0080-\u009F]/.test(set.note)&&new TextEncoder().encode(JSON.stringify(set)).length<=8100
}
const validLiteID=x=>typeof x==='string'&&x.startsWith('lite-partner:')&&UID(x.slice(13))&&x===x.toLowerCase()
const utcDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x
const validCursor=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n
function mutualAck(data,owner) {
  assert(MAP(data)&&sameID(data.owner_id,owner),'OWNER_MISMATCH')
  assert(['pending','already_mutual','not_found','rate_limited'].includes(data.status)&&typeof data.reused==='boolean')
  if(data.status==='pending') assert(UID(data.request_id)&&['outgoing','incoming'].includes(data.direction)&&date(data.expires_at))
  else assert(data.request_id===null&&data.direction===null&&data.expires_at===null)
  return {owner_id:id(data.owner_id),request_id:data.request_id===null?null:id(data.request_id),status:data.status,direction:data.direction,expires_at:data.expires_at,reused:data.reused}
}

const SYNC_KINDS=['profile','movement','set','activity','sport','body','scheme','correction']
const validSyncItem=row=>MAP(row)&&SYNC_KINDS.includes(row.kind)&&safeString(row.id,1024)&&noControls(row.id)&&MAP(row.value)&&typeof row.deleted==='boolean'
const validAccountSyncRow=row=>only(row,['kind','id','revision','value','deleted'])&&validSyncItem(row)&&validCursor(row.revision)&&row.revision!=='0'
const validAccountSyncChange=row=>only(row,['kind','id','expected','value','deleted'])&&validSyncItem(row)&&validCursor(row.expected)
export function createAccountPartnerV2({storage,fetchImpl,enabled=ACCOUNT_PARTNER_V2_ENABLED,usernameEnabled=ACCOUNT_USERNAME_V4_ENABLED,now=Date.now,timeoutMs=25000}={}) {
  const getStorage=()=>storage??globalThis.localStorage
  const doFetch=fetchImpl??globalThis.fetch?.bind(globalThis)
  let epoch=0, transitioning=false, storageBlocked=false, refreshFlight=null, readyFlight=null,stage2Lease=null
  const assertEnabled=()=>assert(enabled===true,'FEATURE_DISABLED')
  function readRaw() {
    try{return getStorage().getItem(ACCOUNT_PARTNER_SESSION_KEY)}catch{throw fail('STORAGE_DENIED')}
  }
  function readLease() {
    try{return getStorage().getItem(ACCOUNT_PARTNER_LEASE_KEY)}catch{throw fail('STORAGE_DENIED')}
  }
  function replaceLease() {
    const lease=createAccountPartnerRecordId()
    try {
      const s=getStorage();s.setItem(ACCOUNT_PARTNER_LEASE_KEY,lease)
      assert(s.getItem(ACCOUNT_PARTNER_LEASE_KEY)===lease,'STORAGE_DENIED')
    } catch {storageBlocked=true;throw fail('STORAGE_DENIED')}
    return lease
  }
  // Read-back is mandatory, including deletion; never pretend a lost write was persisted.
  // Lease changes are durable so a second instance can invalidate operations waiting
  // while the token storage is still empty. A stale token write cannot become usable:
  // its embedded lease must match the separately stored current lease.
  function writeRaw(raw,lease) {
    if(readLease()!==lease)throw fail('SESSION_CHANGED')
    try {
      const s=getStorage()
      if(raw===null)s.removeItem(ACCOUNT_PARTNER_SESSION_KEY);else s.setItem(ACCOUNT_PARTNER_SESSION_KEY,raw)
      assert(s.getItem(ACCOUNT_PARTNER_SESSION_KEY)===raw,'STORAGE_DENIED')
    } catch {storageBlocked=true;throw fail('STORAGE_DENIED')}
    if(readLease()!==lease)throw fail('SESSION_CHANGED')
  }
  function decode(raw,lease) {
    if(raw===null)return null
    let s;try{s=JSON.parse(raw)}catch{throw fail('SESSION_REQUIRED')}
    if(!MAP(s)||s.tenant!==ORIGIN||typeof lease!=='string'||s.lease!==lease||!UID(s.user_id)||!opaque(s.access_token)||!opaque(s.refresh_token)||!Number.isSafeInteger(s.expires_at))throw fail('SESSION_REQUIRED')
    return s
  }
  function guard(c) {
    if(epoch!==c.epoch||storageBlocked||readLease()!==c.lease||readRaw()!==c.raw)throw fail('SESSION_CHANGED')
  }
  function capture(expectedOwner) {
    assertEnabled()
    assert(!transitioning&&!storageBlocked,'SESSION_CHANGED')
    const lease=readLease(),raw=readRaw(),session=decode(raw,lease)
    assert(readLease()===lease,'SESSION_CHANGED')
    assert(session,'SESSION_REQUIRED')
    if(expectedOwner!==undefined)assert(sameID(session.user_id,expectedOwner),'SESSION_CHANGED')
    return {raw,session,epoch,lease}
  }
  async function raw(path,{method='GET',body,token,query}={}) {
    assert(typeof doFetch==='function','NETWORK')
    assert(ORIGIN && PUBLIC_KEY,'SERVICE_UNAVAILABLE')
    const target=new URL(ORIGIN+path)
    for(const [k,v] of Object.entries(query??{}))target.searchParams.set(k,String(v))
    const controller=new AbortController()
    let timer,expired=false
    const request=async()=>{
      const res=await doFetch(target.href,{
        method,headers:{apikey:PUBLIC_KEY,'Content-Type':'application/json',...(path==='/functions/v1/easy-username-auth'&&!token?{}:{Authorization:'Bearer '+(token??PUBLIC_KEY)})},
        body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal,
      })
      let text
      if(typeof res.text==='function')text=await res.text()
      else throw fail('INVALID_RESPONSE')
      let result=null
      if(text)try{result=JSON.parse(text)}catch{throw fail(res.ok?'INVALID_RESPONSE':'SERVICE_UNAVAILABLE',res.status)}
      if(!res.ok)throw errorFrom(res.status,result)
      return result
    }
    try {
      return await Promise.race([request(),new Promise((_,reject)=>{
        timer=setTimeout(()=>{expired=true;controller.abort();reject(fail('TIMEOUT'))},Math.max(1,Math.min(60000,Number(timeoutMs)||25000)))
      })])
    } catch(e) {
      if(expired)throw fail('TIMEOUT')
      if(e?.code && Object.hasOwn(ERROR,e.code))throw e
      throw fail('NETWORK')
    } finally {clearTimeout(timer)}
  }
  function grant(data,expected) {
    assert(MAP(data)&&UID(data.user?.id)&&opaque(data.access_token)&&opaque(data.refresh_token),'IDENTITY_MISMATCH')
    requireNonAnonymous(data.user)
    if(expected!==undefined)assert(sameID(data.user.id,expected),'IDENTITY_MISMATCH')
    const expiry=Number.isFinite(data.expires_at)?Math.floor(data.expires_at):Math.floor(now()/1000)+Math.floor(data.expires_in)
    assert(Number.isSafeInteger(expiry)&&expiry*1000>now(),'IDENTITY_MISMATCH')
    return {tenant:ORIGIN,user_id:id(data.user.id),access_token:data.access_token,refresh_token:data.refresh_token,expires_at:expiry}
  }
  async function verify(c,session) {
    guard(c)
    const user=await raw('/auth/v1/user',{token:session.access_token})
    guard(c)
    assert(sameID(user?.id,session.user_id),'IDENTITY_MISMATCH')
    requireNonAnonymous(user)
  }
  async function formalMe(c,session) {
    await verify(c,session);guard(c)
    const me=await raw('/rest/v1/rpc/easy_v2_me',{method:'POST',body:{},token:session.access_token})
    guard(c)
    assert(MAP(me)&&sameID(me.user_id,session.user_id),'IDENTITY_MISMATCH')
    requireNonAnonymous(me)
    assert(me.active!==false&&me.must_change_password===false&&me.activation_expired!==true,'ACCOUNT_REQUIRED')
    assert(safeString(me.display_name??me.name??'',200,true),'INVALID_RESPONSE')
    assert(me.legacy_profile_id==null||safeString(me.legacy_profile_id,250),'INVALID_RESPONSE')
    assert(me.role==null||safeString(me.role,80),'INVALID_RESPONSE')
    if(me.account_name!==undefined)assert(typeof me.account_name==='string'&&normalizeAccountName(me.account_name)===me.account_name,'IDENTITY_MISMATCH')
    return {user_id:session.user_id,display_name:me.display_name??me.name??'',legacy_profile_id:me.legacy_profile_id??null,role:me.role??null,active:true,must_change_password:false,activation_expired:false,...(me.account_name!==undefined?{account_name:me.account_name}:{})}
  }
  async function authContext(c) {
    guard(c)
    assert(c.session.must_change_password!==true,'ACCOUNT_REQUIRED')
    if(c.session.expires_at*1000-now()>60000) return c
    if(refreshFlight?.raw===c.raw&&refreshFlight?.epoch===c.epoch)return refreshFlight.promise
    const flight={raw:c.raw,epoch:c.epoch}
    flight.promise=(async()=>{
      let data
      try {
        data=await raw('/auth/v1/token',{method:'POST',query:{grant_type:'refresh_token'},body:{refresh_token:c.session.refresh_token}})
      } catch(e) {
        guard(c)
        if([400,401,403].includes(e.status)){writeRaw(null,c.lease);epoch++;throw fail('SESSION_REQUIRED',e.status)}
        throw e
      }
      guard(c)
      const s={...grant(data,c.session.user_id),lease:c.lease,must_change_password:false}
      await verify(c,s);guard(c)
      const nextRaw=JSON.stringify(s);writeRaw(nextRaw,c.lease)
      return {raw:nextRaw,session:s,epoch:c.epoch,lease:c.lease}
    })()
    refreshFlight=flight
    try{return await flight.promise}finally{if(refreshFlight===flight)refreshFlight=null}
  }
  async function ready(c) {
    guard(c)
    // Only share verification while it is actively running for the exact
    // same durable session/epoch/lease. Never cache the resulting permission:
    // each endpoint still performs its own server-side authorization, and
    // every later non-overlapping call verifies the account again.
    let flight=readyFlight
    if(!flight||flight.raw!==c.raw||flight.epoch!==c.epoch||flight.lease!==c.lease){
      flight={raw:c.raw,epoch:c.epoch,lease:c.lease}
      const own=flight
      flight.promise=Promise.resolve().then(async()=>{
        const next=await authContext(c)
        await formalMe(next,next.session)
        guard(next)
        return next
      }).finally(()=>{if(readyFlight===own)readyFlight=null})
      readyFlight=flight
    }
    const next=await flight.promise
    guard(next)
    return next
  }
  async function rpcReady(c,name,params) {
    guard(c)
    const data=await raw('/rest/v1/rpc/'+name,{method:'POST',body:params,token:c.session.access_token})
    guard(c)
    return data
  }
  async function rpc(c,name,params={}) {
    const next=await ready(c)
    const data=await rpcReady(next,name,params)
    guard(next)
    return {data,next}
  }
  // The caller checks after its own final await too: a session switch can run
  // in the microtask gap between an RPC's completion and the public method.
  function take(result) {guard(result.next);return result.data}
  async function resolveAccount(value,c,token) {
    const input=String(value??'').trim()
    if(input.includes('@')){const resolved=email(input);assert(resolved,'INVALID_INPUT');return resolved}
    const phone=input.replace(/[\s-]/g,'')
    const username=usernameEnabled?normalizeAccountName(value):null
    assert(/^\d{11}$/.test(phone)||username!==null,'INVALID_INPUT')
    guard(c)
    const data=await raw(username!==null?'/functions/v1/easy-username-auth':'/functions/v1/easy-phone-auth',{
      method:'POST',body:username!==null?{action:'resolve',username}:{action:'resolve',phone},token,
    })
    guard(c)
    const resolved=email(data?.email)
    assert(resolved,'ACCOUNT_NOT_FOUND')
    return resolved
  }
  function owned(data,expected) {
    assert(MAP(data),'INVALID_RESPONSE')
    assert(sameID(data.owner_id,expected),'OWNER_MISMATCH')
    return data
  }
  function voidResult(data,owner) {
    // PostgreSQL void returns null. Some deployments return an actor envelope.
    if(data===null)return null
    if(MAP(data)&&Object.hasOwn(data,'owner_id'))return owned(data,owner)
    throw fail('INVALID_RESPONSE')
  }
  function assertStage2(c) {
    assert(stage2Lease?.lease===c.lease&&stage2Lease?.owner===c.session.user_id,'RPC_UNAVAILABLE')
  }
  const other = (target,c)=>{const v=requireUID(target);assert(!sameID(v,c.session.user_id),'INVALID_INPUT');return v}
  // Explicit numeric registration and login share ONE lease transition.
  // Creating or finding an existing identifier is not authentication: only
  // a fresh password grant and verified formal identity may persist a session.
  async function authenticate(account,password,register) {
    assertEnabled();assert(typeof password==='string'&&password.length>0,'INVALID_INPUT')
    const username=usernameEnabled?normalizeAccountName(account):null
    if(register){
      assert(typeof account==='string','INVALID_INPUT')
      account=username??account.trim().replace(/[\s-]/g,'')
      assert((username!==null||/^\d{11}$/.test(account))&&Array.from(password).length>=8,'INVALID_INPUT')
      if(username!==null)assert(new TextEncoder().encode(password).length<=72,'INVALID_INPUT')
    } else if(username!==null) account=username
    const e=++epoch;transitioning=true;storageBlocked=false
    try {
      const lease=replaceLease()
      writeRaw(null,lease)
      const c={raw:null,epoch:e,lease}
      if(register){
        const data=await raw(username!==null?'/functions/v1/easy-username-auth':'/functions/v1/easy-phone-auth',{
          method:'POST',body:username!==null?{action:'register',username,password}:{action:'register',phone:account,password},
        })
        guard(c)
        assert(MAP(data)&&data.ok===true&&data.status===200,'INVALID_RESPONSE')
      }
      const addr=await resolveAccount(account,c)
      guard(c)
      const data=await raw('/auth/v1/token',{method:'POST',query:{grant_type:'password'},body:{email:addr,password}})
      guard(c)
      const s=grant(data)
      const me=await formalMe(c,s);guard(c)
      if(username!==null)assert(me.account_name===username,'IDENTITY_MISMATCH')
      writeRaw(JSON.stringify({...s,lease:c.lease,must_change_password:false}),c.lease)
      return me
    } finally {if(epoch===e)transitioning=false}
  }
  return Object.freeze({
    usernameAccountsEnabled:usernameEnabled===true,
    localIdentity() {
      if(!enabled||transitioning||storageBlocked)return null
      try{return decode(readRaw(),readLease())?.user_id??null}catch{return null}
    },
    login(account,password) {return authenticate(account,password,false)},
    register(account,password) {return authenticate(account,password,true)},
    async resetPassword(account,token,password) {
      assertEnabled();assert(usernameEnabled,'FEATURE_DISABLED')
      const username=normalizeAccountName(account);assert(username!==null,'INVALID_INPUT')
      assert(typeof token==='string'&&/^r4\.[0-9a-f]{64}$/.test(token),'INVALID_RESET_CODE')
      assert(typeof password==='string'&&Array.from(password).length>=8&&new TextEncoder().encode(password).length<=72&&!password.includes('\0'),'WEAK_PASSWORD')
      const data=await raw('/functions/v1/easy-username-auth',{method:'POST',body:{action:'reset',username,token,password}})
      assert(MAP(data)&&data.ok===true&&data.status===200,'INVALID_RESPONSE')
      return true
    },
    async restore() {
      assertEnabled()
      if(!readRaw())return null
      let c=capture()
      try {
        c=await authContext(c)
        const me=await formalMe(c,c.session);guard(c)
        return me
      } catch(e) {
        if(e.code==='SESSION_REQUIRED') {
          if(readRaw()===null&&!transitioning)return null
          guard(c);writeRaw(null,c.lease);epoch++
          return null
        }
        throw e
      }
    },
    async logout() {
      assertEnabled()
      const e=++epoch;transitioning=true;storageBlocked=false
      let s=null
      try{s=decode(readRaw(),readLease())}catch{}
      try{const lease=replaceLease();writeRaw(null,lease)}finally{if(epoch===e)transitioning=false}
      if(!s)return {remoteRevoked:false}
      try{
        // Local logout is already durable. Never revoke tokens of a later signed-in identity.
        await raw('/auth/v1/logout',{method:'POST',token:s.access_token,query:{scope:'local'}})
        return {remoteRevoked:true}
      }catch{return {remoteRevoked:false}}
    },
    async keylessPairInfo(expectedOwner){
      const c=capture(expectedOwner)
      const data=take(await rpc(c,'easy_v5_pair_info'))
      assert(MAP(data)&&UID(data.pair_id)&&Array.isArray(data.profile_ids)&&data.profile_ids.length===2&&data.profile_ids.every(v=>safeString(v,1024))&&new Set(data.profile_ids).size===2&&data.profile_ids.includes(data.own_profile_id)&&typeof data.consented==='boolean','INVALID_RESPONSE')
      return data
    },
    async keylessPairJoin(profileIds,expectedOwner){
      const c=capture(expectedOwner)
      assert(Array.isArray(profileIds)&&profileIds.length===2&&profileIds.every(v=>safeString(v,1024))&&new Set(profileIds).size===2,'INVALID_INPUT')
      const data=take(await rpc(c,'easy_v5_pair_join',{p_profile_ids:profileIds}))
      assert(MAP(data)&&UID(data.pair_id)&&Array.isArray(data.profile_ids)&&data.profile_ids.length===2&&typeof data.consented==='boolean','INVALID_RESPONSE')
      return data
    },
    async keylessPairReady(pairId,cursor,expectedOwner){
      const c=capture(expectedOwner)
      assert(UID(pairId)&&Number.isSafeInteger(cursor)&&cursor>=0,'INVALID_INPUT')
      const data=take(await rpc(c,'easy_v5_pair_ready',{p_pair_id:pairId,p_cursor:cursor}))
      assert(data===true,'INVALID_RESPONSE')
      return data
    },
    async pairPull(roomKey,rev,expectedOwner){
      const c=capture(expectedOwner)
      assert(typeof roomKey==='string'&&roomKey.length>=8&&Number.isSafeInteger(rev)&&rev>=0,'INVALID_INPUT')
      const pairId=roomKey.startsWith('pair-v5:')?requireUID(roomKey.slice(8)):null
      const data=take(await (pairId?rpc(c,'easy_v5_pair_pull',{p_pair_id:pairId,p_rev:rev}):rpc(c,'easy_v3_lite_pair_pull',{p_room_key:roomKey,p_rev:rev})))
      assert(Array.isArray(data),'INVALID_RESPONSE');return data
    },
    async pairPush(roomKey,items,expectedOwner){
      const c=capture(expectedOwner)
      assert(typeof roomKey==='string'&&roomKey.length>=8&&Array.isArray(items),'INVALID_INPUT')
      const pairId=roomKey.startsWith('pair-v5:')?requireUID(roomKey.slice(8)):null
      return take(await (pairId?rpc(c,'easy_v5_pair_push',{p_pair_id:pairId,p_items:items}):rpc(c,'easy_v3_lite_pair_push',{p_room_key:roomKey,p_items:items})))
    },
    async getPrivateBackup(expectedOwner) {
      const c=capture(expectedOwner)
      return owned(take(await rpc(c,'easy_v3_lite_backup_get')),c.session.user_id)
    },
    async putPrivateBackup(revision,operation,document,expectedOwner) {
      const c=capture(expectedOwner)
      assert(validCursor(revision)&&UID(operation)&&MAP(document),'INVALID_INPUT')
      const data=owned(take(await rpc(c,'easy_v3_lite_backup_put',{p_expected_revision:revision,p_operation_id:operation,p_document:document})),c.session.user_id)
      return data
    },
    async pullNutrition(after='0',expectedOwner) {
      assert(UID(expectedOwner)&&validCursor(after),'INVALID_INPUT')
      const c=capture(expectedOwner)
      return owned(take(await rpc(c,'easy_lite_nutrition_pull',{p_after:after})),c.session.user_id)
    },
    async pushNutrition(operation,expectedOwner) {
      assert(UID(expectedOwner)&&MAP(operation)&&UID(operation.id)&&new TextEncoder().encode(JSON.stringify(operation)).length<=8192,'INVALID_INPUT')
      const c=capture(expectedOwner)
      return owned(take(await rpc(c,'easy_lite_nutrition_push',{p_operation:JSON.parse(JSON.stringify(operation))})),c.session.user_id)
    },
    async getAccountSyncPage(after='0',head=null,expectedOwner) {
      const c=capture(expectedOwner)
      assert(validCursor(after)&&(head===null||validCursor(head)&&BigInt(head)>=BigInt(after)),'INVALID_INPUT')
      const data=owned(take(await rpc(c,'easy_v4_lite_sync_pull',{p_after:after,p_head:head})),c.session.user_id)
      assert(safeString(data.profile_id,250)&&noControls(data.profile_id)&&validCursor(data.revision)&&validCursor(data.next)
        &&BigInt(data.revision)>=BigInt(after)&&BigInt(data.next)>=BigInt(after)&&BigInt(data.next)<=BigInt(data.revision)
        &&(head===null||data.revision===head)&&typeof data.legacy_backup==='boolean'&&Array.isArray(data.rows)&&data.rows.length<=100,'INVALID_RESPONSE')
      const seen=new Set()
      for(const row of data.rows){
        assert(validAccountSyncRow(row)&&BigInt(row.revision)>BigInt(after)&&BigInt(row.revision)<=BigInt(data.next),'INVALID_RESPONSE')
        const key=row.kind+':'+row.id;assert(!seen.has(key),'INVALID_RESPONSE');seen.add(key)
      }
      assert(data.next===data.revision||BigInt(data.next)>BigInt(after),'INVALID_RESPONSE')
      return data
    },
    async getAccountSyncRecoverable(after='0',expectedOwner) {
      const c=capture(expectedOwner)
      assert(validCursor(after),'INVALID_INPUT')
      const data=owned(take(await rpc(c,'easy_v4_lite_sync_recoverable',{p_after:after})),c.session.user_id)
      assert(safeString(data.profile_id,250)&&noControls(data.profile_id)&&Array.isArray(data.rows)&&data.rows.length<=50,'INVALID_RESPONSE')
      const seen=new Set()
      for(const row of data.rows){
        assert(only(row,['kind','id','revision','value','deleted_at'])&&validSyncItem({...row,deleted:false})&&validCursor(row.revision)&&row.revision!=='0'&&date(row.deleted_at),'INVALID_RESPONSE')
        const key=row.kind+':'+row.id;assert(!seen.has(key),'INVALID_RESPONSE');seen.add(key)
      }
      return data
    },
    async pushAccountSyncBatch(operation,changes,expectedOwner) {
      const c=capture(expectedOwner)
      assert(UID(operation)&&Array.isArray(changes)&&changes.length>=1&&changes.length<=100&&changes.every(validAccountSyncChange),'INVALID_INPUT')
      const snapshot=JSON.parse(JSON.stringify(changes))
      assert(new TextEncoder().encode(JSON.stringify(snapshot)).length<=256*1024,'INVALID_INPUT')
      const keys=new Set(snapshot.map(row=>row.kind+':'+row.id));assert(keys.size===snapshot.length,'INVALID_INPUT')
      const data=owned(take(await rpc(c,'easy_v4_lite_sync_push',{p_operation_id:operation,p_changes:snapshot})),c.session.user_id)
      assert(safeString(data.profile_id,250)&&noControls(data.profile_id)&&sameID(data.operation_id,operation)&&['applied','already','conflict'].includes(data.status)&&Array.isArray(data.rows),'INVALID_RESPONSE')
      if(data.status==='conflict')assert(data.rows.length===0,'INVALID_RESPONSE')
      else {
        assert(data.rows.length===snapshot.length,'INVALID_RESPONSE')
        const returned=new Set()
        for(const row of data.rows){
          const key=row?.kind+':'+row?.id
          assert(validAccountSyncRow(row)&&keys.has(key)&&!returned.has(key),'INVALID_RESPONSE')
          returned.add(key)
        }
      }
      return data
    },
    async setLiteName(name,expectedOwner) {
      const c=capture(expectedOwner)
      assert(safeString(name,40)&&name.trim()===name,'INVALID_INPUT')
      const data=owned(take(await rpc(c,'easy_v3_lite_set_name',{p_name:name})),c.session.user_id)
      assert(safeString(data.display_name,40)&&data.display_name===name,'INVALID_RESPONSE')
      return data
    },
    async listPartners(expectedOwner) {
      const c=capture(expectedOwner),data=take(await rpc(c,'easy_v2_partners'))
      assert(Array.isArray(data),'INVALID_RESPONSE')
      const seen=new Set()
      return data.map(p=>{
        assert(MAP(p)&&UID(p.user_id)&&!sameID(p.user_id,c.session.user_id)&&!seen.has(id(p.user_id))&&safeString(p.name,200,true)&&typeof p.can_record_for==='boolean'&&typeof p.can_record_for_me==='boolean')
        seen.add(id(p.user_id))
        return {id:id(p.user_id),name:p.name,allow:p.can_record_for,allowForMe:p.can_record_for_me}
      })
    },
    async createInvite(expectedOwner) {
      const data=take(await rpc(capture(expectedOwner),'easy_v2_partner_invite'))
      assert(typeof data==='string'&&/^[A-Za-z0-9-]{72}$/.test(data),'INVALID_RESPONSE')
      return {token:data,expiresAt:null}
    },
    async acceptInvite(token,expectedOwner) {
      const c=capture(expectedOwner);token=String(token??'').trim()
      assert(/^[A-Za-z0-9-]{72}$/.test(token),'INVALID_INPUT')
      return voidResult(take(await rpc(c,'easy_v2_partner_accept',{p_token:token})),c.session.user_id)
    },
    async cancelInvite(expectedOwner) {
      const c=capture(expectedOwner)
      return voidResult(take(await rpc(c,'easy_v2_partner_cancel')),c.session.user_id)
    },
    async revokeGrant(partnerId,expectedOwner) {
      const c=capture(expectedOwner)
      return voidResult(take(await rpc(c,'easy_v2_partner_set',{p_partner:other(partnerId,c),p_allow:false})),c.session.user_id)
    },
    async requestLink(account,expectedOwner) {
      const c=await ready(capture(expectedOwner))
      const target=await resolveAccount(account,c,c.session.access_token)
      const rawData=await rpcReady(c,'easy_v2_partner_link_request',{p_email:target});guard(c)
      const data=owned(rawData,c.session.user_id)
      assert(UID(data.request_id)&&data.status==='pending'&&date(data.expires_at)&&typeof data.reused==='boolean')
      return {owner_id:id(data.owner_id),request_id:id(data.request_id),status:data.status,expires_at:data.expires_at,reused:data.reused}
    },
    async listLinks(expectedOwner) {
      const c=capture(expectedOwner),data=owned(take(await rpc(c,'easy_v2_partner_link_list')),c.session.user_id)
      assert(Array.isArray(data.requests))
      const seen=new Set()
      return data.requests.map(p=>{
        assert(MAP(p)&&UID(p.request_id)&&!seen.has(id(p.request_id))&&UID(p.other_id)&&!sameID(p.other_id,c.session.user_id)&&safeString(p.other_name,200,true)&&['incoming','outgoing'].includes(p.direction)&&date(p.created_at)&&date(p.expires_at))
        seen.add(id(p.request_id))
        return {id:id(p.request_id),otherId:id(p.other_id),otherName:p.other_name,incoming:p.direction==='incoming',createdAt:p.created_at,expiresAt:p.expires_at}
      })
    },
    async respondLink(requestId,accept,expectedOwner) {
      const c=capture(expectedOwner),rid=requireUID(requestId);assert(typeof accept==='boolean','INVALID_INPUT')
      const data=owned(take(await rpc(c,'easy_v2_partner_link_respond',{p_request:rid,p_accept:accept})),c.session.user_id)
      assert(sameID(data.request_id,rid)&&data.status===(accept?'accepted':'declined'))
      return {owner_id:id(data.owner_id),request_id:rid,status:data.status}
    },
    async cancelLink(requestId,expectedOwner) {
      const c=capture(expectedOwner),rid=requireUID(requestId)
      const data=owned(take(await rpc(c,'easy_v2_partner_link_cancel',{p_request:rid})),c.session.user_id)
      assert(sameID(data.request_id,rid)&&data.status==='cancelled')
      return {owner_id:id(data.owner_id),request_id:rid,status:data.status}
    },
    async unlink(partnerId,expectedOwner) {
      const c=capture(expectedOwner),target=other(partnerId,c)
      const data=owned(take(await rpc(c,'easy_v2_partner_unlink',{p_partner:target})),c.session.user_id)
      assert(sameID(data.partner_id,target)&&Number.isInteger(data.revoked)&&data.revoked>=0&&data.revoked<=2)
      return {owner_id:id(data.owner_id),partner_id:target,revoked:data.revoked}
    },
    // The mutual API is independent: missing RPC => explicit error, never silently
    // fall back to one-way invites (whose flags have different consent meaning).
    async requestMutual(account,expectedOwner) {
      const c=await ready(capture(expectedOwner))
      const target=await resolveAccount(account,c,c.session.access_token)
      const data=await rpcReady(c,'easy_v2_mutual_request',{p_email:target});guard(c)
      return mutualAck(data,c.session.user_id)
    },
    async upgradeMutual(partnerId,expectedOwner) {
      const c=capture(expectedOwner),target=other(partnerId,c)
      return mutualAck(take(await rpc(c,'easy_v2_mutual_request_existing',{p_partner:target})),c.session.user_id)
    },
    async listMutual(expectedOwner) {
      const c=capture(expectedOwner),data=owned(take(await rpc(c,'easy_v2_mutual_list')),c.session.user_id)
      assert(Array.isArray(data.requests))
      const seen=new Set()
      return data.requests.map(p=>{
        assert(MAP(p)&&UID(p.request_id)&&!seen.has(id(p.request_id))&&['incoming','outgoing'].includes(p.direction)&&date(p.created_at)&&date(p.expires_at))
        if(p.direction==='incoming')assert(UID(p.other_id)&&!sameID(p.other_id,c.session.user_id)&&safeString(p.other_name,200,true))
        else assert(p.other_id===null&&p.other_name==='')
        seen.add(id(p.request_id))
        return {id:id(p.request_id),otherId:p.other_id===null?null:id(p.other_id),otherName:p.other_name,incoming:p.direction==='incoming',createdAt:p.created_at,expiresAt:p.expires_at}
      })
    },
    async respondMutual(requestId,accept,expectedOwner) {
      const c=capture(expectedOwner),rid=requireUID(requestId);assert(typeof accept==='boolean','INVALID_INPUT')
      const data=owned(take(await rpc(c,'easy_v2_mutual_respond',{p_request:rid,p_accept:accept})),c.session.user_id)
      assert(sameID(data.request_id,rid)&&['accepted','declined','stale','revoked','cancelled'].includes(data.status))
      return {owner_id:id(data.owner_id),request_id:rid,status:data.status}
    },
    async cancelMutual(requestId,expectedOwner) {
      const c=capture(expectedOwner),rid=requireUID(requestId)
      const data=owned(take(await rpc(c,'easy_v2_mutual_cancel',{p_request:rid})),c.session.user_id)
      assert(sameID(data.request_id,rid)&&data.status==='cancelled')
      return {owner_id:id(data.owner_id),request_id:rid,status:data.status}
    },
    async unlinkMutual(partnerId,expectedOwner) {
      const c=capture(expectedOwner),target=other(partnerId,c)
      const data=owned(take(await rpc(c,'easy_v2_mutual_unlink',{p_partner:target})),c.session.user_id)
      assert(sameID(data.partner_id,target)&&Number.isInteger(data.revoked)&&data.revoked>=0&&data.revoked<=2&&Number.isSafeInteger(data.cancelled)&&data.cancelled>=0)
      return {owner_id:id(data.owner_id),partner_id:target,revoked:data.revoked,cancelled:data.cancelled}
    },
    // Separate Lite-native endpoints preserve arbitrary Lite movement IDs and
    // weight modes. They do not upload health data or guess OpenGym mappings.
    async stage2BuddyCapability(expectedOwner) {
      const c=capture(expectedOwner);stage2Lease=null
      const data=owned(take(await rpc(c,'easy_stage2_buddy_capability')),c.session.user_id)
      assert(only(data,['owner_id','version'])&&data.version===1,'RPC_UNAVAILABLE')
      // Session lease and owner pinned, never a permission grant. Every RPC
      // independently re-verifies caller and directed server authorization.
      let trainingVersion=1
      try {
        const capability=owned(take(await rpc(c,'easy_stage2_buddy_training_capability')),c.session.user_id)
        if(only(capability,['owner_id','version'])&&capability.version===2)trainingVersion=2
      } catch(error) {
        if(error?.code!=='RPC_UNAVAILABLE')throw error
      }
      stage2Lease={lease:c.lease,owner:c.session.user_id,trainingVersion};return true
    },
    stage2BuddyTrainingVersion(expectedOwner) {
      const c=capture(expectedOwner);assertStage2(c);return stage2Lease.trainingVersion
    },
    async createStage2BuddyCode(expectedOwner) {
      const c=capture(expectedOwner);assertStage2(c)
      const data=owned(take(await rpc(c,'easy_stage2_buddy_code')),c.session.user_id)
      assert(['ready','rate_limited'].includes(data.status))
      if(data.status==='rate_limited')throw fail('RATE_LIMITED')
      assert(only(data,['owner_id','status','code','expires_at'])&&/^[0-9A-F]{32}$/.test(data.code)&&date(data.expires_at))
      return {code:data.code,expires_at:data.expires_at}
    },
    async claimStage2BuddyCode(code,expectedOwner) {
      const c=capture(expectedOwner);assertStage2(c)
      assert(typeof code==='string','INVALID_INPUT');code=code.replace(/[\s-]/g,'').toUpperCase()
      assert(/^[0-9A-F]{32}$/.test(code),'INVALID_INPUT')
      const data=owned(take(await rpc(c,'easy_stage2_buddy_claim',{p_code:code})),c.session.user_id)
      assert(only(data,['owner_id','status'])&&['accepted','not_found','rate_limited'].includes(data.status))
      if(data.status==='rate_limited')throw fail('RATE_LIMITED')
      if(data.status==='not_found')throw fail('INVALID_REQUEST')
      return {status:data.status}
    },
    async cancelStage2BuddyCode(expectedOwner) {
      const c=capture(expectedOwner);assertStage2(c)
      const data=owned(take(await rpc(c,'easy_stage2_buddy_cancel_code')),c.session.user_id)
      assert(only(data,['owner_id','status'])&&data.status==='cancelled')
      return true
    },
    async stage2BuddyToday(ownerId,expectedOwner) {
      const c=capture(expectedOwner);assertStage2(c);const target=other(ownerId,c)
      const v2=stage2Lease.trainingVersion===2
      const data=owned(take(await rpc(c,v2?'easy_stage2_buddy_today_v2':'easy_stage2_buddy_today',{p_owner:target})),target)
      assert(only(data,['owner_id','actor_id','day','plan','mine'])&&sameID(data.actor_id,c.session.user_id)&&day(data.day)&&Array.isArray(data.plan)&&data.plan.length<=100&&Array.isArray(data.mine)&&data.mine.length<=200)
      const validMetric=p=>only(p,['weight','mode','equipmentId','perSide'])&&Number.isFinite(p.weight)&&p.weight>=0&&LITE_MODES.includes(p.mode)&&safeString(p.equipmentId,100,true)&&typeof p.perSide==='boolean'
      assert(data.plan.every(p=>only(p,v2?['movementId','name','target','previous','planSlotId']:['movementId','name','target','previous'])&&safeString(p.movementId,160)&&safeString(p.name,100,true)&&safeString(p.target,150,true)&&
        (v2?validBuddyPlanSlot(p.planSlotId)&&(p.previous===null||validBuddyPrior(p.previous,p.movementId)):(p.previous===null||validMetric(p.previous)))))
      assert(data.mine.every(p=>only(p,['id','revision','movementId','name','weight','reps','mode','equipmentId','perSide'])&&validLiteID(p.id)&&validCursor(p.revision)&&p.revision!=='0'&&safeString(p.movementId,160)&&safeString(p.name,100,true)&&(p.weight===null||Number.isFinite(p.weight)&&p.weight>=0)&&(p.reps===null||Number.isSafeInteger(p.reps)&&p.reps>=0)&&LITE_MODES.includes(p.mode)&&safeString(p.equipmentId,100,true)&&typeof p.perSide==='boolean'))
      // An old peer endpoint can still show the plan and edit the helper's
      // records. Its nine-field weight projection has no proven load context.
      return {day:data.day,plan:v2?data.plan:data.plan.map(p=>({...p,previous:null})),mine:data.mine,trainingVersion:v2?2:1}
    },
    async submitStage2Buddy(ownerId,clientId,set,expectedOwner) {
      const c=capture(expectedOwner);assertStage2(c);const target=other(ownerId,c)
      const extended=hasBuddyTrainingIntent(set)
      if(extended)assert(stage2Lease.trainingVersion===2,'RPC_UNAVAILABLE')
      assert(typeof clientId==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(clientId)&&(extended?validBuddyTrainingSet(set):validLitePartnerSet(set)),'INVALID_RECORD')
      const data=owned(take(await rpc(c,extended?'easy_stage2_buddy_submit_v2':'easy_stage2_buddy_submit',{p_owner:target,p_client_id:clientId,p_set:JSON.parse(JSON.stringify(set))})),target)
      assert(only(data,['owner_id','entry_id','duplicate'])&&validLiteID(data.entry_id)&&typeof data.duplicate==='boolean')
      return {owner_id:target,entry_id:data.entry_id,duplicate:data.duplicate}
    },
    async editStage2Buddy(ownerId,item,expected,clientId,weight,reps,expectedOwner) {
      const c=capture(expectedOwner);assertStage2(c);const target=other(ownerId,c)
      assert(validLiteID(item)&&validCursor(expected)&&expected!=='0'&&typeof clientId==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(clientId)&&
        (weight===null||Number.isFinite(weight)&&weight>=0)&&(reps===null||Number.isSafeInteger(reps)&&reps>=0)&&(weight!==null||reps!==null),'INVALID_RECORD')
      const data=owned(take(await rpc(c,stage2Lease.trainingVersion===2?'easy_stage2_buddy_edit_v2':'easy_stage2_buddy_edit',{p_owner:target,p_item:item,p_expected:expected,p_client_id:clientId,p_weight:weight,p_reps:reps})),target)
      assert(only(data,['owner_id','entry_id','revision','duplicate'])&&data.entry_id===item&&validCursor(data.revision)&&BigInt(data.revision)>BigInt(expected)&&typeof data.duplicate==='boolean')
      return {owner_id:target,entry_id:item,revision:data.revision,duplicate:data.duplicate}
    },
    async submitLiteRecord(ownerId,clientId,set,expectedOwner) {
      const c=capture(expectedOwner),target=other(ownerId,c)
      assert(safeString(clientId,128)&&noControls(clientId)&&validLitePartnerSet(set),'INVALID_RECORD')
      const snapshot=JSON.parse(JSON.stringify(set))
      const data=owned(take(await rpc(c,'easy_v2_lite_partner_submit',{p_owner:target,p_client_id:clientId,p_set:snapshot})),target)
      assert(validLiteID(data.entry_id)&&typeof data.duplicate==='boolean')
      return {owner_id:target,entry_id:data.entry_id,duplicate:data.duplicate}
    },
    async pullLiteRecords(after='0',limit=200,expectedOwner) {
      const c=capture(expectedOwner)
      assert(validCursor(after)&&Number.isInteger(limit)&&limit>=1&&limit<=200,'INVALID_INPUT')
      const data=owned(take(await rpc(c,'easy_v2_lite_partner_pull',{p_after:after,p_limit:limit})),c.session.user_id)
      assert(Array.isArray(data.records)&&data.records.length<=limit&&validCursor(data.server_cursor))
      const seen=new Set(),records=[];let last=after
      for(const r of data.records) {
        assert(MAP(r)&&validCursor(r.cursor)&&BigInt(r.cursor)>BigInt(last)&&validLiteID(r.entry_id)&&!seen.has(r.entry_id)&&UID(r.created_by)&&!sameID(r.created_by,c.session.user_id)&&utcDate(r.received_at))
        assert(only(r.payload,[...LITE_FIELDS,'id','createdAt','updatedAt'])&&r.payload.id===r.entry_id&&utcDate(r.payload.createdAt)&&utcDate(r.payload.updatedAt))
        const set=Object.fromEntries(LITE_FIELDS.map(k=>[k,r.payload[k]]));assert(validLitePartnerSet(set))
        last=r.cursor;seen.add(r.entry_id)
        records.push({cursor:r.cursor,entry_id:r.entry_id,created_by:id(r.created_by),received_at:r.received_at,payload:{...set,id:r.entry_id,createdAt:r.payload.createdAt,updatedAt:r.payload.updatedAt}})
      }
      assert(data.server_cursor===last)
      return {owner_id:c.session.user_id,records,server_cursor:last}
    },
    async pushRecords(ownerId,records,expectedOwner) {
      const c=capture(expectedOwner),target=other(ownerId,c)
      assert(Array.isArray(records)&&records.length>=1&&records.length<=100&&records.every(validAccountPartnerRecord),'INVALID_RECORD')
      // Snapshot before the first await, so UI mutation cannot change bytes during account checks.
      const snapshot=JSON.parse(JSON.stringify(records)),ids=new Set(snapshot.map(r=>r.id))
      assert(ids.size===snapshot.length,'INVALID_RECORD')
      const data=owned(take(await rpc(c,'easy_v2_partner_record_push',{p_owner:target,p_records:snapshot})),target)
      assert(Array.isArray(data.accepted)&&Array.isArray(data.rejected))
      const seen=new Set()
      for(const rid of data.accepted){assert(ids.has(rid)&&!seen.has(rid));seen.add(rid)}
      for(const r of data.rejected){assert(MAP(r)&&ids.has(r.id)&&!seen.has(r.id)&&safeString(r.reason,250));seen.add(r.id)}
      // A partial/uncertain ACK never tells the caller to delete unmentioned outbox records.
      return {owner_id:target,accepted:[...data.accepted],rejected:data.rejected.map(r=>({id:r.id,reason:r.reason})),unconfirmed:[...ids].filter(rid=>!seen.has(rid))}
    },
    async pullRecords(since=0,limit=200,expectedOwner) {
      const c=capture(expectedOwner)
      assert(seq(since)&&Number.isInteger(limit)&&limit>=1&&limit<=1000,'INVALID_INPUT')
      const data=owned(take(await rpc(c,'easy_v2_partner_record_pull',{p_since_seq:since,p_limit:limit})),c.session.user_id)
      assert(Array.isArray(data.records)&&data.records.length<=limit&&seq(data.server_seq))
      let last=since;const seen=new Set()
      for(const r of data.records){
        assert(MAP(r)&&validAccountPartnerRecord({id:r.id,payload:r.payload})&&!seen.has(r.id)&&UID(r.created_by)&&!sameID(r.created_by,c.session.user_id)&&date(r.created_at)&&seq(r.seq)&&r.seq>last)
        last=r.seq;seen.add(r.id)
      }
      assert(data.server_seq===last)
      // No cursor update or document write here: the owner must durably merge the
      // exact account-bound batch first; malformed or unknown sets remain pending.
      return {owner_id:c.session.user_id,records:data.records.map(r=>({id:r.id,payload:r.payload,created_by:id(r.created_by),created_at:r.created_at,seq:r.seq})),server_seq:last}
    },
  })
}
