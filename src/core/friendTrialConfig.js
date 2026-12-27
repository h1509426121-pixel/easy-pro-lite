import { safePublicKey } from './cloudConfig.js'

// Trial transport is a separate isolation fence, never a product feature switch.
// Only the explicit trial flag enables staging credentials, disables legacy
// sync/metrics, and enables the trial CSP. The official friend release must
// never fall through into this transport even if staging vars are present.
export const FRIEND_TRIAL_ALLOWED_ORIGIN='https://ilrozzmlzneqtrujzlxo.supabase.co'
export const FRIEND_TRIAL_CSP="default-src 'self'; connect-src "+FRIEND_TRIAL_ALLOWED_ORIGIN+"; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'none'; frame-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'"
export function isFriendTrialIsolation(env={}) {
  return env.VITE_EASY_FRIEND_TRIAL_STAGE1==='true'
}
export function resolveFriendTrialConfig(env={}) {
  const enabled=isFriendTrialIsolation(env)
  const blank={enabled,origin:'',key:''}
  if(!enabled || env.VITE_EASY_TRIAL_SUPABASE_URL!==FRIEND_TRIAL_ALLOWED_ORIGIN)return blank
  const key=safePublicKey(env.VITE_EASY_TRIAL_SUPABASE_KEY)
  if(key==='sb_publishable_fHXqlbBUM2WFbl2mHdja6w_AqmoT0bW')return blank
  if(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))return {enabled,origin:FRIEND_TRIAL_ALLOWED_ORIGIN,key}
  try {
    const parts=key.split('.')
    const payload=JSON.parse(atob(parts[1].replace(/-/g,'+').replace(/_/g,'/')))
    if(parts.length===3&&payload.role==='anon'&&payload.ref==='ilrozzmlzneqtrujzlxo')return {enabled,origin:FRIEND_TRIAL_ALLOWED_ORIGIN,key}
  }catch{}
  return blank
}
// Keep the trial resolver out of official client bundles entirely, not
// merely inactive at runtime. The guard also supports Vite's Node config
// evaluation where import.meta.env is absent.
export const FRIEND_TRIAL_CONFIG=typeof import.meta.env!=='undefined'&&import.meta.env.VITE_EASY_FRIEND_TRIAL_STAGE1==='true'
  ? resolveFriendTrialConfig(import.meta.env)
  : {enabled:false,origin:'',key:''}
export const FRIEND_TRIAL_ENABLED=FRIEND_TRIAL_CONFIG.enabled
