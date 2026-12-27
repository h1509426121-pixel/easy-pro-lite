import { FRIEND_TRIAL_ENABLED } from './friendTrialConfig.js'
import { version } from '../../package.json'
import { safeCloudEndpoint, safePublicKey } from './cloudConfig.js'

// A fixed app-maintainer destination; the user's sync room/account is never consulted.
const ENDPOINT = 'https://imamiqvdqyhhxbzabnao.supabase.co'
const PUBLIC_KEY = 'sb_publishable_fHXqlbBUM2WFbl2mHdja6w_AqmoT0bW'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SEMVER = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/
const KEYS = new Set(['training_open','map_open','data_open','plan_open','set_open','set_save_ok','set_save_fail','set_save_cancel','set_clicks','set_seconds','set_timed_ok','storage_error','sync_error'])
const CATEGORIES = new Set(['issue','suggestion','other'])
const safeMessage = '暂未确认反馈是否送达，请稍后重试。'
const validUuid = value => typeof value === 'string' && UUID.test(value)
const validWeek = value => {
  if(typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))return false
  const d=new Date(value+'T00:00:00Z')
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===value && d.getUTCDay()===1
}
function validatedReport(input){
  if (!input || !validUuid(input.report_id) || !SEMVER.test(input.app_version || '') || !validWeek(input.week_start))return null
  const m=input.metrics
  if(!m || typeof m!=='object' || Array.isArray(m))return null
  const entries=Object.entries(m)
  if(!entries.length || entries.some(([k,v])=>!KEYS.has(k)||!Number.isSafeInteger(v)||v<0||v>604800) || entries.reduce((sum,[,v])=>sum+v,0)>1_000_000)return null
  return {report_id:input.report_id,app_version:input.app_version,week_start:input.week_start,metrics:Object.fromEntries(entries)}
}
export function createExperienceTransport({endpoint=ENDPOINT,key=PUBLIC_KEY,version:appVersion=version,fetch:doFetch=(...args)=>globalThis.fetch(...args),uuid=()=>globalThis.crypto.randomUUID(),timeoutMs=8000}={}) {
  const origin=safeCloudEndpoint(endpoint),clientKey=safePublicKey(key)
  let pending=null, feedbackInFlight=null
  async function post(table,body,signal){
    if(!origin || !clientKey || signal?.aborted || typeof doFetch!=='function')return false
    const controller=new AbortController()
    let timer,abort
    try{
      const interruption=new Promise(resolve=>{
        abort=()=>{controller.abort();resolve(false)}
        signal?.addEventListener('abort',abort,{once:true})
        timer=setTimeout(abort,Math.max(10,Math.min(15000,Number(timeoutMs)||8000)))
      })
      const request=async()=>{
        const res=await doFetch(origin.replace(/\/+$/,'')+'/rest/v1/'+table,{method:'POST',headers:{apikey:clientKey,'Content-Type':'application/json',Prefer:'return=minimal'},body:JSON.stringify(body),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal})
        if(controller.signal.aborted)return false
        if(res.ok)return true
        // UUID is unique only per immutable submission. A lost ACK retry is safely idempotent.
        if(res.status===409){try{return (await res.json())?.code==='23505'}catch{return false}}
        return false
      }
      return await Promise.race([request().catch(()=>false),interruption])
    }catch{return false}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
  }
  async function sendFeedback({category,message}={}){
    const value=typeof message==='string'?message.trim():''
    if(!CATEGORIES.has(category)||!value||Array.from(value).length>1000||/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value)||!SEMVER.test(appVersion))throw new Error('请填写有效的反馈内容（不超过1000字）。')
    if(feedbackInFlight)throw new Error('反馈正在发送，请稍候。')
    const same=pending?.category===category&&pending?.message===value
    if(!same){let id;try{id=uuid()}catch{};if(!validUuid(id))throw new Error('暂时无法发送反馈，请稍后重试。');pending={report_id:id,app_version:appVersion,category,message:value}}
    const report=pending
    feedbackInFlight=report
    try{
      const ok=await post('easy_lite_feedback',report)
      if(!ok)throw new Error(safeMessage)
      if(pending===report)pending=null
      return true
    }finally{feedbackInFlight=null}
  }
  async function sendUsageReport(report,{signal}={}){
    const valid=validatedReport(report)
    return valid ? post('easy_lite_usage_reports',valid,signal):false
  }
  return {sendFeedback,sendUsageReport}
}
const transport=createExperienceTransport({
  endpoint:FRIEND_TRIAL_ENABLED?'':(import.meta.env?.VITE_EASY_EXPERIENCE_URL||ENDPOINT),
  key:FRIEND_TRIAL_ENABLED?'':(import.meta.env?.VITE_EASY_EXPERIENCE_KEY||PUBLIC_KEY),
})
export const {sendFeedback,sendUsageReport}=transport
