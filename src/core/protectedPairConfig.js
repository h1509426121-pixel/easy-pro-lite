// Candidate-only local routing marker. It can only select an authenticated
// transport after explicit migration/enrollment by the operator; it does not
// grant membership or prove identity. Never write activation here.
import { CLOUD_KEY } from './cloudSync.js'
import { safePublicKey } from './cloudConfig.js'
import { createAuthenticatedPairFetch } from './authenticatedPairFetch.js'

export const PROTECTED_PAIR_CONFIG_KEY = 'easy-pro-lite-v3-protected-pair-v1'
const FORMAT = 'easy-pro-v3-protected-pair'
const ENDPOINT = 'https://imamiqvdqyhhxbzabnao.supabase.co'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const roomKey = x => typeof x === 'string' && /^[\x21-\x7e]{8,128}$/.test(x)
const sameEndpoint = x => typeof x === 'string' && x.replace(/\/+$/,'') === ENDPOINT
const failure = () => new Error('双人同步身份或授权待核对；本机训练记录仍可正常保存。')
const deny = async () => { throw failure() }

function inspect(storage) {
  try {
    const raw = storage.getItem(PROTECTED_PAIR_CONFIG_KEY)
    if (raw===null) return {status:'absent'}
    const marker=JSON.parse(raw)
    if (!object(marker) || Object.keys(marker).length!==4 || marker.format!==FORMAT ||
        typeof marker.ownerId!=='string' || !UUID.test(marker.ownerId) ||
        !roomKey(marker.roomKey) || marker.endpoint!==ENDPOINT) return {status:'blocked'}
    const old=JSON.parse(storage.getItem(CLOUD_KEY))
    if (!object(old) || !sameEndpoint(old.endpoint) || old.roomKey!==marker.roomKey ||
        (old.offline!==undefined && old.offline!==false) ||
        (old.anonKey!==undefined && old.anonKey!=='' && !safePublicKey(old.anonKey)) ||
        storage.getItem(PROTECTED_PAIR_CONFIG_KEY)!==raw) return {status:'blocked'}
    return {status:'ready',raw,config:Object.freeze(marker)}
  } catch { return {status:'blocked'} }
}

/** Absent is only a successful read of null. An unreadable or malformed marker
 * must select the protected blocked host instead of the public legacy path. */
export function readProtectedPairConfig(storage) {
  const checked=inspect(storage)
  return checked.status==='ready'?{status:'ready',config:checked.config}:{status:checked.status}
}

/** Every request rechecks the marker and cloud route; normal cursor/receipt
 * changes may proceed. Marker/room/endpoint changes permanently fence this
 * adapter, including responses received after an asynchronous change. */
export function createProtectedPairTransport({storage,api} = {}) {
  const enrolled=inspect(storage)
  if (enrolled.status==='absent') throw failure()
  const blocked=()=>Object.freeze({status:'blocked',fetch:deny,isCurrent:()=>false,close(){}})
  if (enrolled.status!=='ready') return blocked()
  let active=true
  const isActive=()=>{
    if(!active)return false
    const now=inspect(storage)
    if(now.status!=='ready'||now.raw!==enrolled.raw)active=false
    return active
  }
  try {
    if(typeof api?.localIdentity!=='function')return blocked()
    const {endpoint,ownerId,roomKey}=enrolled.config
    const fetch=createAuthenticatedPairFetch({api,expectedEndpoint:endpoint,roomKey,ownerId,isActive})
    return Object.freeze({status:'ready',fetch,isCurrent:()=>isActive()&&api.localIdentity()===ownerId,close(){active=false}})
  } catch { return blocked() }
}

/** Even if mount races with external removal of the enrollment marker, this
 * host must fail closed, not remount a new public-room transport. */
export function blockedProtectedPairTransport() {
  return Object.freeze({status:'blocked',fetch:deny,isCurrent:()=>false,close(){}})
}
