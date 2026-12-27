// Local-only opt-in adoption for *provably new*, never-shared single-profile
// installs. The origin marker is local UI eligibility, never proof of cloud
// identity or permission to claim remote data.
import {TRAINING_ARRAYS,SCHEMA_VERSION,validateDocument,validCalendarDay} from './schema.js'
import {CLOUD_KEY} from './cloudSync.js'
import {STORE_KEY,BACKUP_KEY,CORRUPT_KEY,DEVICE_KEY} from './store.js'
import {ACCOUNT_BINDINGS_KEY,ACCOUNT_SYNC_KEY,ACCOUNT_DRAFT_KEY} from './accountScope.js'

export const GUEST_ORIGIN_KEY='easy-pro-lite-v3-guest-origin-v1'
const FORMAT='easy-pro-lite-v3-never-shared'
const UID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const fail=()=>{throw new Error('无法安全确认本机档案归属，原始训练记录不会改动。请继续使用本机或核对备份。')}
const own=(x,k)=>Object.hasOwn(x,k)
const safeId=x=>typeof x==='string'&&x.length>0&&x.length<=250&&x.trim()===x&&!/[\u0000-\u001f\u007f-\u009f]/u.test(x)&&!['__proto__','constructor','prototype'].includes(x)

// Same visible-name rules as the narrow SQL endpoint: control characters and
// format controls (including bidi overrides and zero-width characters) are
// never stored. A display label is not an account identifier.
const NAME_UNSAFE=/[\u0000-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\u{110bd}\u{110cd}\u{13430}-\u{1343f}\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0001}\u{e0020}-\u{e007f}]/u
export function normalizeLiteNickname(input){
  if(typeof input!=='string'||NAME_UNSAFE.test(input))throw new Error('请输入有效的昵称。')
  const name=input.trim()
  if(!name||[...name].length>40)throw new Error('请输入 1–40 个字符的昵称。')
  return name
}

const parse=raw=>{try{return JSON.parse(raw)}catch{fail()}}
function pristineCloud(raw){
  if(raw===null)return true
  const c=parse(raw)
  return object(c)&&c.roomKey===''&&Object.keys(c).every(k=>['endpoint','anonKey','roomKey','cursor','lastPushAt','stamps','offline'].includes(k))
    &&(c.cursor===undefined||c.cursor===0||c.cursor==='0')&&(c.lastPushAt===undefined||c.lastPushAt==='')
    &&(c.stamps===undefined||object(c.stamps)&&Object.keys(c.stamps).length===0)
    &&(c.offline===undefined||c.offline===true)
    &&(c.endpoint===undefined||c.endpoint==='')&&(c.anonKey===undefined||c.anonKey==='')
}
const FIELD_KIND={profiles:'profile',movements:'movement',sets:'set',activities:'activity',sports:'sport',bodyStats:'body',plans:'scheme'}
const DOC_KEYS=new Set(['_schemaVersion',...TRAINING_ARRAYS,'_tombstones','_syncPending','_syncVersions'])
const OWNER_FIELDS=new Set(['sets','activities','sports','bodyStats','plans'])
const REFERENCE_FIELDS=new Set(['id','itemId','previousSchemeId','schemeId'])
const FORBIDDEN_FIELDS=new Set(['ownerid','userid','createdby','actorid','creatorid','legacyprofileid','accesstoken','refreshtoken','anonkey','servicekey','servicerolekey','apikey','authorization','password','passphrase','roomkey','credential','credentials','jwt','token','secret','__proto__','constructor','prototype'])
function fieldForbidden(key){return FORBIDDEN_FIELDS.has(key.replace(/[_-]/g,'').toLowerCase())||['__proto__','constructor','prototype'].includes(key)}

function guard({scope,storage,expectedGuestRaw,expectedOriginRaw,consent,freshAccount,emptyLiteBackupVerified,mergePreview=false}={}){
  // Either genuinely new registration OR an authenticated owner-matched Lite
  // pull proving absent snapshot at rev 0 is required. The controller must not
  // derive these flags from a name, stale cache, login success or user checkbox.
  // The next backup compare-and-swap independently protects against concurrent
  // snapshot creation; this local copy never claims remote data.
  if(consent!==true||(freshAccount!==true&&emptyLiteBackupVerified!==true&&mergePreview!==true)||!scope?.active||!UID.test(scope.ownerId||'')||scope.ownerId!==scope.profileId
    ||typeof storage?.getItem!=='function'||typeof scope.getItem!=='function'||typeof expectedGuestRaw!=='string'
    ||typeof expectedOriginRaw!=='string'||storage.getItem(STORE_KEY)!==expectedGuestRaw
    ||storage.getItem(GUEST_ORIGIN_KEY)!==expectedOriginRaw||!pristineCloud(storage.getItem(CLOUD_KEY))
    ||storage.getItem(CORRUPT_KEY)!==null||storage.getItem(ACCOUNT_BINDINGS_KEY)!==null)fail()
  for(const key of [STORE_KEY,BACKUP_KEY,CORRUPT_KEY,ACCOUNT_SYNC_KEY,ACCOUNT_DRAFT_KEY,DEVICE_KEY]){
    // Raw recovery might expose an unreadable record, so never overwrite it.
    if((!mergePreview||key===CORRUPT_KEY)&&scope.getItem(key)!==null)fail()
  }
  const document=parse(expectedGuestRaw),marker=parse(expectedOriginRaw)
  if(!object(document)||document._schemaVersion!==SCHEMA_VERSION||validateDocument(document)
    ||Object.keys(document).some(k=>!DOC_KEYS.has(k))||!TRAINING_ARRAYS.every(k=>Array.isArray(document[k]))
    ||document.profiles.length!==1||document.correctionBackups.length!==0||!object(document._tombstones))fail()
  const [profile]=document.profiles
  if(!object(marker)||Object.keys(marker).length!==2||marker.format!==FORMAT||!UID.test(marker.profileId||'')
    ||profile.id!==marker.profileId||profile.id===scope.ownerId)fail()
  return {document,old:profile.id,owner:scope.ownerId,sourceName:normalizeLiteNickname(profile.name)}
}

export function planNeverSharedGuestAdoption(args){
  const {document,old,owner,sourceName}=guard(args)
  // Stable opaque record/movement/scheme IDs survive. The two deterministic
  // keys derived from a profile ID must be re-keyed (otherwise future edits
  // would create duplicate body-day rows or duplicate default plans).
  const rewriteId=id=>{
    if(id===old)return owner
    if(id===`scheme:default:${old}`)return args.mergePreview===true?`scheme:guest:${old}`:`scheme:default:${owner}`
    const prefix=`body:${old}:`
    if(id.startsWith(prefix)){
      const day=id.slice(prefix.length)
      if(!validCalendarDay(day))fail()
      return `body:${owner}:${day}`
    }
    // A never-shared body item cannot already claim another profile.
    if(id.startsWith('body:')||id.startsWith('scheme:default:'))fail()
    return id
  }
  const live=new Map(), kinds=new Map()
  for(const [field,kind] of Object.entries(FIELD_KIND))for(const row of document[field]){
    if(!object(row)||!safeId(row.id)||(OWNER_FIELDS.has(field)&&row.profileId!==old)
      ||(field==='movements'&&own(row,'profileId')&&row.profileId!==old)
      ||(field==='plans'&&row.entryType!=='planScheme'))fail()
    if(field==='bodyStats'&&(!validCalendarDay(row.day)||row.id!==`body:${old}:${row.day}`))fail()
    if(field==='profiles'&&row.id!==old)fail()
    if(live.has(row.id))fail()
    live.set(row.id,kind)
  }
  const ids=new Map()
  for(const [id,kind] of live){
    const rewritten=rewriteId(id)
    if(kinds.has(rewritten))fail()
    kinds.set(rewritten,kind);ids.set(id,rewritten)
  }
  for(const [id,t] of Object.entries(document._tombstones)){
    if(!safeId(id)||live.has(id)||!object(t)||!['movement','set','sport','body','scheme'].includes(t.kind)
      ||t.deleted!==true||typeof t.updatedAt!=='string'||Object.keys(t).some(k=>!['kind','deleted','updatedAt'].includes(k)))fail()
    if(t.kind==='body'&&!id.startsWith(`body:${old}:`))fail()
    const rewritten=rewriteId(id)
    if(kinds.has(rewritten))fail()
    kinds.set(rewritten,t.kind);ids.set(id,rewritten)
  }
  // Generic plan records use an opaque serialized tuple (scheme ID,
  // weekday, planned movement ID). A verified owner-derived scheme gets a
  // new ID during guest adoption; its plan-slot links must follow it while
  // preserving the actual movement in the set. Only the exact current codec
  // and verified mapping can be transformed. Unknown legacy markers survive.
  const rewritePlanSlot=value=>{
    if(typeof value!=='string'||value.length>1024)return value
    let slot
    try{slot=JSON.parse(value)}catch{return value}
    if(!Array.isArray(slot)||slot.length!==3||!safeId(slot[0])
      ||!Number.isInteger(slot[1])||slot[1]<1||slot[1]>7
      ||typeof slot[2]!=='string'||!slot[2].trim()||JSON.stringify(slot)!==value)return value
    const nextScheme=ids.get(slot[0])
    if(!nextScheme||nextScheme===slot[0]||kinds.get(nextScheme)!=='scheme')return value
    const next=JSON.stringify([nextScheme,slot[1],slot[2]])
    return next.length<=1024?next:value
  }
  const transform=(value,key='')=>{
    if(Array.isArray(value))return value.map(v=>transform(v,key))
    if(!object(value)){
      if(key==='profileId'){
        if(value!==old)fail()
        return owner
      }
      if(key==='planSlotId')return rewritePlanSlot(value)
      if(REFERENCE_FIELDS.has(key)&&typeof value==='string'&&ids.has(value))return ids.get(value)
      return value
    }
    const out={}
    for(const [k,v] of Object.entries(value)){
      if(fieldForbidden(k))fail()
      out[k]=transform(v,k)
    }
    return out
  }
  const next={_schemaVersion:document._schemaVersion}
  for(const field of TRAINING_ARRAYS)next[field]=document[field].map(row=>transform(row))
  next.profiles[0].name=sourceName
  next._tombstones=Object.fromEntries(Object.entries(document._tombstones).map(([id,t])=>[ids.get(id),transform(t)]))
  for(const key of ['_syncPending','_syncVersions']){
    if(!own(document,key))continue
    const nextMap=Object.create(null)
    for(const [ref,value] of Object.entries(document[key])){
      const i=ref.indexOf(':'),kind=ref.slice(0,i),id=ref.slice(i+1),target=ids.get(id)
      if(!target||kinds.get(target)!==kind)fail()
      nextMap[`${kind}:${target}`]=value
    }
    next[key]=Object.fromEntries(Object.entries(nextMap))
  }
  if(validateDocument(next))fail()
  return {document:next,sourceName}
}

export function adoptNeverSharedGuestDocument(args){
  if(args?.mergePreview===true)fail()
  const result=planNeverSharedGuestAdoption(args)
  // Immediately recheck the source bytes, proof, identity and empty target.
  guard(args)
  const raw=JSON.stringify(result.document)
  args.scope.setItem(STORE_KEY,raw)
  if(args.scope.getItem(STORE_KEY)!==raw)fail()
  // Do not delete, edit, or upload guest source, old backups, sync evidence,
  // or origin marker; the caller controls transition and any cloud consent.
  return result
}
