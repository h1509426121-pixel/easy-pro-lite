// Local-only convenience route for a previously verified, bound account on
// this same unlocked device. This object is NOT a verified account scope;
// it never supplies cloud identity, tokens, invitations or remote permissions.
import { exportAccountBackup, serializeLocalAccountBackup, ACCOUNT_SCOPE_PREFIX } from './accountScope.js'
import { ACCOUNT_PARTNER_SESSION_KEY, ACCOUNT_PARTNER_LEASE_KEY } from './accountPartnerV2.js'
import { STORE_KEY, BACKUP_KEY, DEVICE_KEY, CORRUPT_KEY } from './store.js'
import { CLOUD_KEY } from './cloudSync.js'
import { normalizeAccountName } from './accountName.js'
import { TRAINING_ARRAYS, validateDocument } from './schema.js'

export const OFFLINE_OWNER_KEY = 'easy-pro-lite-v3-offline-owner-v1'
const FORMAT = 'easy-pro-lite-v3-verified-local-cache'
import { FRIEND_TRIAL_CONFIG } from './friendTrialConfig.js'
const TENANT = FRIEND_TRIAL_CONFIG.enabled ? FRIEND_TRIAL_CONFIG.origin : 'https://imamiqvdqyhhxbzabnao.supabase.co'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const safeId = x => typeof x === 'string' && x.length > 0 && x.length <= 250 && x.trim() === x && !/[\u0000-\u001f\u007f]/.test(x) && !['__proto__','constructor','prototype'].includes(x)
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const fail = () => { throw new Error('离线个人档案无法安全核对。原记录保留，请联网后重新确认身份。') }
const parse = raw => { try { return JSON.parse(raw) } catch { fail() } }
const opaque = x => typeof x === 'string' && x.length > 0 && x.length <= 65536 && !/\s/.test(x)
const physical = (ownerId,key) => ACCOUNT_SCOPE_PREFIX + ownerId + ':' + key
const documentKeys = new Set(['_schemaVersion', ...TRAINING_ARRAYS, '_tombstones', '_syncPending', '_syncVersions'])
const directOwnerFields = ['sets','activities','sports','bodyStats','plans']
const credentials = new Set(['accesstoken','refreshtoken','anonkey','servicekey','servicerolekey','apikey','authorization','password','passphrase','roomkey','credential','credentials','jwt','token','secret'])
const ownerTree = (value, profileId) => {
  if (Array.isArray(value)) return value.every(v => ownerTree(v, profileId))
  if (!object(value)) return true
  return (!Object.hasOwn(value,'profileId') || value.profileId === profileId) &&
    Object.entries(value).every(([key, child]) => !credentials.has(key.replace(/[_-]/g,'').toLowerCase()) && ownerTree(child, profileId))
}
function checkDocument(raw, profileId) {
  if (typeof raw !== 'string') fail()
  const d = parse(raw)
  if (validateDocument(d) || !TRAINING_ARRAYS.every(k => Array.isArray(d[k])) ||
      Object.keys(d).some(k => !documentKeys.has(k)) ||
      d.profiles.length !== 1 || d.profiles[0].id !== profileId ||
      directOwnerFields.some(k => d[k].some(row => row.profileId !== profileId)) ||
      Object.hasOwn(d._tombstones ?? {},profileId) || !ownerTree(d, profileId)) fail()
  return d
}
function checkDevice(raw, profileId) {
  if (typeof raw !== 'string') fail()
  const d = parse(raw)
  if (!object(d) || !ownerTree(d,profileId) ||
      ['defaultProfileId','lastProfileId'].some(k => d[k] !== undefined && d[k] !== '' && d[k] !== profileId) ||
      ['subs','skipped','dayOverrides'].some(k => d[k] !== undefined && (!object(d[k]) || Object.keys(d[k]).some(id => id !== profileId)))) fail()
}
function assertNoLegacy(storage) {
  const raw = storage.getItem(CLOUD_KEY)
  if (raw !== null) {
    const c = parse(raw)
    if (!object(c) || c.roomKey !== '') fail()
  }
  return raw
}
function sessionSnapshot(storage) {
  const lease = storage.getItem(ACCOUNT_PARTNER_LEASE_KEY)
  const raw = storage.getItem(ACCOUNT_PARTNER_SESSION_KEY)
  if (!opaque(lease) || typeof raw !== 'string') fail()
  const s = parse(raw)
  if (!object(s) || s.tenant !== TENANT || !UUID.test(s.user_id ?? '') || s.lease !== lease ||
      !opaque(s.access_token) || !opaque(s.refresh_token) || !Number.isSafeInteger(s.expires_at) ||
      s.must_change_password !== false || storage.getItem(ACCOUNT_PARTNER_LEASE_KEY) !== lease ||
      storage.getItem(ACCOUNT_PARTNER_SESSION_KEY) !== raw) fail()
  // A token's expiry need not prevent *local* data access. Never return the
  // credential values or interpret this snapshot as authentication.
  return {lease, raw, ownerId:s.user_id}
}
function assertLocalFields(storage, ownerId, profileId) {
  const main = storage.getItem(physical(ownerId,STORE_KEY))
  checkDocument(main,profileId)
  const bak = storage.getItem(physical(ownerId,BACKUP_KEY))
  const dev = storage.getItem(physical(ownerId,DEVICE_KEY))
  if (bak !== null) checkDocument(bak,profileId)
  if (dev !== null) checkDevice(dev,profileId)
  return main
}

/** Invoke only immediately after online identity verification and successful
 * personal binding/restore. exportAccountBackup checks the existing module's
 * private WeakMap brand and live verified scope; a plain cache or caller-made
 * object is rejected. Marker is same-device routing evidence, never auth. */
export function cacheVerifiedOfflineOwner({storage,scope,accountName} = {}) {
  const current = sessionSnapshot(storage)
  const legacyRaw = assertNoLegacy(storage)
  const proof = JSON.parse(exportAccountBackup({scope}))
  const {ownerId,profileId} = proof
  if (ownerId !== current.ownerId || !safeId(profileId)) fail()
  const raw = assertLocalFields(storage,ownerId,profileId)
  if (scope.getItem(STORE_KEY) !== raw || !scope.active) fail()
  sessionSnapshot(storage)
  if (storage.getItem(ACCOUNT_PARTNER_SESSION_KEY) !== current.raw ||
      storage.getItem(ACCOUNT_PARTNER_LEASE_KEY) !== current.lease ||
      assertNoLegacy(storage) !== legacyRaw) fail()
  const display=typeof accountName==='string'&&normalizeAccountName(accountName)===accountName?accountName:null
  const marker = JSON.stringify({format:FORMAT,ownerId,profileId,lease:current.lease,...(display?{accountName:display}:{})})
  storage.setItem(OFFLINE_OWNER_KEY,marker)
  if (storage.getItem(OFFLINE_OWNER_KEY) !== marker ||
      storage.getItem(ACCOUNT_PARTNER_SESSION_KEY) !== current.raw ||
      storage.getItem(ACCOUNT_PARTNER_LEASE_KEY) !== current.lease ||
      assertNoLegacy(storage) !== legacyRaw) fail()
}

/** Created only during a confirmed offline state. A later reconnect does not
 * silently throw away a user's in-progress set: local-only use can continue
 * until explicit freeze and safe online handoff. This is not remotely
 * authenticated and cannot be passed to verified account export/RPC code.
 * Its independent exportBackup only serializes the checked local archive. */
export function openOfflineOwnerStorage({storage,isOffline} = {}) {
  if (typeof isOffline !== 'function' || isOffline() !== true) fail()
  const current = sessionSnapshot(storage)
  const legacyRaw = assertNoLegacy(storage)
  const markerRaw = storage.getItem(OFFLINE_OWNER_KEY)
  const marker = parse(markerRaw)
  if (!object(marker) || ![4,5].includes(Object.keys(marker).length) || (Object.keys(marker).length===5&&(!Object.hasOwn(marker,'accountName')||normalizeAccountName(marker.accountName)!==marker.accountName)) || marker.format !== FORMAT ||
      marker.ownerId !== current.ownerId || marker.lease !== current.lease || !safeId(marker.profileId)) fail()
  const {ownerId,profileId} = marker
  assertLocalFields(storage,ownerId,profileId)
  let active = true
  const guard = () => {
    if (!active) fail()
    try {
      if (storage.getItem(OFFLINE_OWNER_KEY) !== markerRaw ||
          storage.getItem(ACCOUNT_PARTNER_LEASE_KEY) !== current.lease ||
          storage.getItem(ACCOUNT_PARTNER_SESSION_KEY) !== current.raw ||
          assertNoLegacy(storage) !== legacyRaw) fail()
    } catch (error) {
      active = false
      throw error
    }
  }
  const keyOf = key => {
    guard()
    // No transport journals, old room, auth fields or cross-owner keys.
    if (![STORE_KEY,BACKUP_KEY,DEVICE_KEY].includes(key)) fail()
    return physical(ownerId,key)
  }
  const blankCloud = JSON.stringify({endpoint:'',anonKey:'',roomKey:'',cursor:0,lastPushAt:'',stamps:{},offline:true})
  let virtualCloud = blankCloud
  const validate = (key,raw) => key === DEVICE_KEY ? checkDevice(raw,profileId) : checkDocument(raw,profileId)
  guard()
  return Object.freeze({
    ownerId,profileId,remoteAuthorized:false,...(marker.accountName?{accountName:marker.accountName}:{}),
    getItem(key) {
      if (key === CLOUD_KEY) { guard(); return virtualCloud }
      // Recovery artifacts are not training data; do not expose or modify them
      // via this restricted path. The online verified recovery UI remains.
      if (key === CORRUPT_KEY || typeof key === 'string' && key.startsWith(CORRUPT_KEY+'.')) {
        guard()
        if (storage.getItem(physical(ownerId,key)) !== null) fail()
        return null
      }
      const raw = storage.getItem(keyOf(key));guard()
      if (raw === null && key === STORE_KEY) { active=false;fail() }
      if (raw !== null) {
        try { validate(key,raw) } catch(error) { active=false;throw error }
      }
      return raw
    },
    setItem(key,raw) {
      if (key === CLOUD_KEY) {
        guard()
        const c = parse(raw)
        if (!object(c) || c.roomKey !== '' || c.offline !== true || c.endpoint || c.anonKey) fail()
        virtualCloud = raw
        return
      }
      const physicalKey = keyOf(key)
      validate(key,raw);guard()
      try {
        storage.setItem(physicalKey,raw)
        if (storage.getItem(physicalKey) !== raw) fail()
        guard()
      } catch(error) { active=false;throw error }
    },
    removeItem(key) {
      if (key === CLOUD_KEY) {guard();virtualCloud=blankCloud;return}
      // Offline record deletion is a document update/tombstone, not removal
      // of the entire personal archive or its snapshot.
      if (key !== DEVICE_KEY) fail()
      const physicalKey=keyOf(key)
      try {
        storage.removeItem(physicalKey)
        if (storage.getItem(physicalKey)!==null) fail()
        guard()
      } catch(error) { active=false;throw error }
    },
    exportBackup(){
      const key=keyOf(STORE_KEY),raw=storage.getItem(key)
      const document=checkDocument(raw,profileId)
      const text=serializeLocalAccountBackup({ownerId,profileId,document})
      guard()
      if(storage.getItem(key)!==raw)fail()
      return text
    },
    freeze(){active=false},
    get active(){try{guard();return true}catch{return false}},
  })
}
