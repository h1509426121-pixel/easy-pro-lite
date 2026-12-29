// A legacy room credential is a long-lived shared key, not an account grant.
// Recovery is explicit and restricted to an existing matching two-profile copy.
import { normalizeCloudEndpoint } from './cloudConfig.js'
import { pull } from './cloudSync.js'
const PREFIX='EASY-RECOVER-1:'
const keyOK=key=>typeof key==='string'&&/^(?:[0-9a-fA-F]{32}|[0-9a-fA-F]{64})$/.test(key)
const ids=profiles=>{
  if(!Array.isArray(profiles)||profiles.length!==2)return null
  const values=profiles.map(p=>p?.id)
  return values.every(x=>typeof x==='string'&&x.length>0)&&new Set(values).size===2?values.sort():null
}
export const legacyRecoveryEligible=({config,document,trustedEndpoint})=>{
  const trusted=normalizeCloudEndpoint(trustedEndpoint)
  return Boolean(ids(document?.profiles)&&trusted.startsWith('https://')&&normalizeCloudEndpoint(config?.endpoint)===trusted&&config?.anonKey)
}
export function legacyRecoveryCode(args){
  return legacyRecoveryEligible(args)&&!args.config.offline&&keyOK(args.config.roomKey)?PREFIX+args.config.roomKey:''
}
export async function verifyLegacyReconnect({config,document,code,trustedEndpoint,fetchImpl}){
  const trusted=normalizeCloudEndpoint(trustedEndpoint)
  if(!legacyRecoveryEligible({config,document,trustedEndpoint:trusted})||config.roomKey)throw Error('当前档案不能恢复原同步。')
  const text=typeof code==='string'?code.trim():''
  const roomKey=text.startsWith(PREFIX)?text.slice(PREFIX.length):''
  if(!keyOK(roomKey))throw Error('恢复码格式不正确。')
  // Never send any room credential to a caller-supplied/untrusted endpoint.
  let result
  try{result=await pull({endpoint:trusted,anonKey:config.anonKey,roomKey,cursor:0,fullBootstrap:true,fetchImpl})}
  catch{throw Error('未能核对原同步，请检查网络和恢复码。')}
  const remote=result.rows.filter(r=>r.kind==='profile'&&!r.deleted)
  const remoteIds=ids(remote.map(r=>r.payload))
  if(!remoteIds||remote.some(r=>r.item_id!==r.payload.id)||JSON.stringify(remoteIds)!==JSON.stringify(ids(document.profiles)))
    throw Error('原共享空间与本机档案不一致，未连接。')
  // Keep local version evidence, and re-read the full room with the normal
  // merge/outbox engine. No training record was written during verification.
  return {...config,roomKey,offline:false,cursor:0,lastPushAt:'',stamps:config.stamps||{}}
}
