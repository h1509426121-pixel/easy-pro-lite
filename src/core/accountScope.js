// Standalone v2 account boundary. The host must obtain serverMe through verified
// easy_v2_me and authenticatedUid through the server Auth user endpoint, never
// from a backup, cached display name or decoded/unverified token.
import { emptyDocument, importBackup, TRAINING_ARRAYS, validateDocument } from './schema.js'
import { PRIVATE_BACKUP_KEY,PRIVATE_BACKUP_PREFERENCE_KEY } from './privateBackupV3.js'
import { ACCOUNT_AUTO_SYNC_KEY } from './accountAutoSync.js'
import { CLOUD_KEY } from './cloudSync.js'
import { STORE_KEY, BACKUP_KEY, CORRUPT_KEY, DEVICE_KEY } from './store.js'

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const safeId=value=>typeof value==='string'&&value.trim()===value&&value.length>0&&value.length<=250&&!/[\u0000-\u001f\u007f]/.test(value)&&!['__proto__','constructor','prototype'].includes(value)
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)
const clone=value=>JSON.parse(JSON.stringify(value))
const fail=message=>{throw new Error(message)}
const verified=new WeakSet(), approved=new WeakMap(), scopes=new WeakMap()
const ownerOf=identity=>verified.has(identity)?identity.ownerId:fail('请先完成正式账户身份核验。')
const intendedProfile=identity=>identity.legacyProfileId||ownerOf(identity)

export const ACCOUNT_SCOPE_PREFIX='easy-pro-lite-account-v2:'
export const ACCOUNT_SYNC_KEY='easy-pro-account-v2-sync'
export const ACCOUNT_DRAFT_KEY='easy-pro-account-v2-drafts'
export const ACCOUNT_BINDINGS_KEY='easy-pro-account-v2-reviewed-bindings'

export function verifiedAccountIdentity(serverMe,authenticatedUid) {
  const owner=typeof authenticatedUid==='string'&&UUID.test(authenticatedUid)?authenticatedUid.toLowerCase():null
  if(!owner||!object(serverMe)||typeof serverMe.user_id!=='string'||serverMe.user_id.toLowerCase()!==owner
    ||serverMe.must_change_password!==false||serverMe.active===false||serverMe.activation_expired===true||serverMe.is_anonymous===true) fail('正式账户身份尚未确认或需要激活。')
  const alias=serverMe.legacy_profile_id
  if(alias!==undefined&&alias!==null&&!safeId(alias))fail('正式账户的历史档案标识无法核对。')
  const identity=Object.freeze({ownerId:owner,legacyProfileId:alias??null})
  verified.add(identity)
  return identity
}

function disconnected(cloud) {
  // Unknown is not disconnected, and a different custom room is not proof of privacy.
  if(!object(cloud)||cloud.roomKey!=='')fail('请先关闭旧共享或自定义同步；本机原数据不会被修改。')
}

function training(source){
  if(validateDocument(source)||!TRAINING_ARRAYS.every(k=>Array.isArray(source[k])))fail('训练数据无法核对，请保留原件。')
}
function checkBindings(rows) {
  if(!Array.isArray(rows))fail('本机历史绑定信息无法核对。')
  const owners=new Set(), profiles=new Set()
  for(const row of rows){
    if(!object(row)||!UUID.test(row.ownerId||'')||row.ownerId!==row.ownerId.toLowerCase()||!safeId(row.profileId)
      ||owners.has(row.ownerId)||profiles.has(row.profileId))fail('本机历史绑定重复或无法核对。')
    owners.add(row.ownerId);profiles.add(row.profileId)
  }
  return rows
}

/** Explicitly reviewed mapping, bound to the currently displayed source object.
 * A missing server alias never grants a random existing local profile. */
export function confirmLegacyBinding({identity,document,reviewedDocument,profileId,consent,oldCloud,existingBindings=[]}={}) {
  const ownerId=ownerOf(identity)
  disconnected(oldCloud)
  if(consent!==true||document!==reviewedDocument)fail('请重新核对这份本机训练数据并明确确认归属。')
  training(document)
  if(profileId!==intendedProfile(identity)||document.profiles.filter(row=>row.id===profileId).length!==1
    ||document._tombstones?.[profileId]?.kind==='profile'&&document._tombstones[profileId].deleted)fail('所选档案与服务端已核验身份不一致。不会按姓名认领。')
  checkBindings(existingBindings)
  if(existingBindings.some(row=>(row.ownerId===ownerId&&row.profileId!==profileId)||(row.profileId===profileId&&row.ownerId!==ownerId)))fail('本机档案已有不同的绑定，请先人工核对，不会自动改绑。')
  const binding=Object.freeze({ownerId,profileId})
  approved.set(binding,{identity,document,raw:JSON.stringify(document)})
  const bindings=existingBindings.some(row=>row.ownerId===ownerId)?clone(existingBindings):[...clone(existingBindings),{...binding}]
  return {binding,bindings}
}

/** Durable device map is a conflict fence, not proof of authorization. */
export function persistLegacyBinding({storage,...options}) {
  if(!storage?.getItem||!storage?.setItem)fail('无法保存本机绑定。')
  const before=storage.getItem(ACCOUNT_BINDINGS_KEY)
  let existing
  try{existing=before===null?[]:JSON.parse(before)}catch{fail('本机历史绑定信息无法核对。')}
  const result=confirmLegacyBinding({...options,existingBindings:existing})
  const raw=JSON.stringify(result.bindings)
  if(storage.getItem(ACCOUNT_BINDINGS_KEY)!==before)fail('绑定状态刚刚变化，请重新核对。')
  if(raw!==before){storage.setItem(ACCOUNT_BINDINGS_KEY,raw);if(storage.getItem(ACCOUNT_BINDINGS_KEY)!==raw)fail('绑定未完整保存，请检查本机存储。')}
  return result
}

// Local Lite projection only. Conversion and permission to upload to formal v2
// are intentionally separate from binding. Unassigned rows remain in the older
// original document; never delete them or infer ownership from a display label.
const OWNER_FIELDS=['sets','activities','sports','bodyStats','plans']
export function planOwnedDocument({identity,document,binding}={}) {
  const proof=approved.get(binding)
  if(!proof||proof.identity!==identity||proof.document!==document||proof.raw!==JSON.stringify(document)||binding.ownerId!==ownerOf(identity))fail('请先确认当前版本的档案绑定。')
  training(document)
  const target=emptyDocument(), profileId=binding.profileId, held={}
  target.profiles=clone(document.profiles.filter(row=>row.id===profileId))
  held.profiles=document.profiles.length-target.profiles.length
  for(const field of OWNER_FIELDS){
    target[field]=clone(document[field].filter(row=>row.profileId===profileId))
    held[field]=document[field].length-target[field].length
  }
  const required=new Set()
  for(const row of [...target.sets,...target.activities])if(typeof row.movementId==='string')required.add(row.movementId)
  for(const plan of target.plans){
    // Historical per-plan versions can contain their own day/movement references.
    // Preserve only the referenced definitions for the confirmed profile; the
    // older source remains unchanged and unrelated custom movements stay there.
    const days=object(plan.days)?Object.values(plan.days):[]
    const historicalDays=object(plan.version?.days)?Object.values(plan.version.days):[]
    for(const day of [...days,...historicalDays,plan])for(const move of Array.isArray(day?.moves)?day.moves:[]){
      for(const id of [move?.id,move?.movementId,move?.altId])if(typeof id==='string')required.add(id)
    }
  }
  for(const id of required){
    const rows=document.movements.filter(row=>row.id===id)
    if(rows.length>1)fail('自定义动作编号重复，请先核对原件。')
    if(rows.length===1&&(rows[0].profileId===undefined||rows[0].profileId===profileId))target.movements.push(clone(rows[0]))
  }
  held.movements=document.movements.length-target.movements.length
  held.correctionBackups=document.correctionBackups.length
  held.tombstones=Object.keys(document._tombstones??{}).length
  held.pending=Object.keys(document._syncPending??{}).length
  held.versions=Object.keys(document._syncVersions??{}).length
  return {document:target,held}
}

function scopeState(scope){return scopes.get(scope)??fail('账户存储尚未核验。')}
const fixedKeys=new Set([STORE_KEY,BACKUP_KEY,DEVICE_KEY,ACCOUNT_SYNC_KEY,ACCOUNT_DRAFT_KEY,ACCOUNT_AUTO_SYNC_KEY,PRIVATE_BACKUP_KEY,PRIVATE_BACKUP_PREFERENCE_KEY,CORRUPT_KEY])
const recoveryKey=key=>typeof key==='string'&&key.startsWith(CORRUPT_KEY+'.')&&/^[1-9]\d{0,8}$/.test(key.slice(CORRUPT_KEY.length+1))

/** Factory accepts only verified identity and live getters. The host must freeze
 * the old adapter on account transition; no auth tokens or v1 room settings can
 * be read through this adapter. Account-specific names never hit legacy keys. */
export function createAccountScopedStorage({identity,storage,getIdentity,getLegacyCloud}={}) {
  const owner=ownerOf(identity)
  if(!storage?.getItem||!storage?.setItem||!storage?.removeItem||typeof getIdentity!=='function'||typeof getLegacyCloud!=='function')fail('账户存储不可用。')
  let active=true
  const blankCloud=()=>JSON.stringify({endpoint:'',anonKey:'',roomKey:'',cursor:0,lastPushAt:'',stamps:{},offline:true})
  // Compatibility for the existing StoreProvider: only an in-memory, always-off
  // room setting exists here. Neither the old shared room nor any supplied
  // credentials ever enter physical account storage.
  let virtualCloud=blankCloud()
  const checkedTransport=new Map()
  const transportKey=key=>key===ACCOUNT_SYNC_KEY||key===ACCOUNT_DRAFT_KEY||key===ACCOUNT_AUTO_SYNC_KEY
  const guard=()=>{
    if(!active)fail('账户已经变化，本机旧作用域已停用。')
    try {
      if(getIdentity()!==identity)fail('账户已经变化，本机旧作用域已停用。')
      disconnected(getLegacyCloud())
    } catch (error) {
      // An observed identity/room change permanently invalidates this scope.
      // Re-entering an account after the old room closes requires a new verified
      // scope, never resuming callbacks retained by the previous session.
      active=false
      throw error
    }
  }
  const physical=logical=>{
    guard()
    if(!fixedKeys.has(logical)&&!recoveryKey(logical))fail('该本机字段不属于账户数据范围。')
    return ACCOUNT_SCOPE_PREFIX+owner+':'+logical
  }
  guard()
  const scope=Object.freeze({
    ownerId:owner,profileId:intendedProfile(identity),
    key:physical,
    getItem(logical){
      if(logical===CLOUD_KEY){guard();return virtualCloud}
      const raw=storage.getItem(physical(logical))
      if(raw!==null&&(!transportKey(logical)||checkedTransport.get(logical)!==raw)){
        checkScopedValue(logical,raw,intendedProfile(identity),false)
        if(transportKey(logical))checkedTransport.set(logical,raw)
      }
      return raw
    },
    // Explicit recovery path only. Do not present damaged/foreign cache as
    // current training or reassign it; the host may export the raw original.
    readRecoveryOriginal(logical){
      if(logical!==STORE_KEY&&logical!==BACKUP_KEY&&logical!==CORRUPT_KEY&&!recoveryKey(logical))fail('该字段不是训练恢复原件。')
      return storage.getItem(physical(logical))
    },
    setItem(logical,raw){
      if(typeof raw!=='string')fail('本机账户数据格式不正确。')
      if(logical===CLOUD_KEY){
        guard()
        let next;try{next=JSON.parse(raw)}catch{fail('旧同步空间设置无法核对。')}
        if(!object(next)||next.roomKey!==''||next.offline!==true)fail('正式账户模式不允许连接旧同步空间。')
        virtualCloud=raw
        return
      }
      const key=physical(logical)
      checkScopedValue(logical,raw,intendedProfile(identity),true)
      storage.setItem(key,raw)
      if(storage.getItem(key)!==raw)fail('本机账户数据未完整保存。')
      if(transportKey(logical))checkedTransport.set(logical,raw)
    },
    removeItem(logical){
      if(logical===CLOUD_KEY){guard();virtualCloud=blankCloud();return}
      const key=physical(logical);storage.removeItem(key);if(storage.getItem(key)!==null)fail('本机账户字段未完整移除。')
      checkedTransport.delete(logical)
    },
    freeze(){active=false},
    get active(){try{guard();return true}catch{return false}},
  })
  scopes.set(scope,{identity,guard})
  return scope
}

/** Establish an empty verified training profile before StoreProvider mounts.
 * Never reuse a displayed local name to select/claim a previous profile. */
export function initVerifiedAccountDocument(scope,displayName,{generic=false}={}) {
  const {guard}=scopeState(scope);guard()
  const existing=scope.getItem(STORE_KEY)
  if(existing!==null)return {created:false,document:JSON.parse(existing)}
  // A missing main key is not first use when a readable or damaged snapshot
  // exists. Let the recovery workflow handle it without overwriting anything.
  if(scope.getItem(BACKUP_KEY)!==null)return {created:false,document:null,needsRecovery:true}
  const name=typeof displayName==='string'&&displayName.trim()?displayName.trim():'我'
  if(name.length>80||/[\u0000-\u001f\u007f]/.test(name))fail('正式账户姓名无法核对。')
  const empty=emptyDocument()
  empty.profiles=[{id:scope.profileId,name,...(generic?{gymMode:'generic'}:{})}]
  const document=importBackup(JSON.stringify(empty))
  if(scope.getItem(STORE_KEY)!==null||scope.getItem(BACKUP_KEY)!==null)fail('账户本机数据已更新，请重新核对。')
  scope.setItem(STORE_KEY,JSON.stringify(document))
  return {created:true,document}
}

const BACKUP_FORMAT='easy-pro-lite-account-backup-v2'
function assertOwnedDocument(document,profileId){
  training(document)
  // Training rows, nested correction evidence and pending/version markers must
  // not carry auth-shaped fields. Fail closed; raw recovery remains available.
  if(containsCredentialField(document))fail('账户训练数据含有凭据字段，请保留原件并核对。')
  if(document.profiles.length!==1||document.profiles[0].id!==profileId||OWNER_FIELDS.some(field=>document[field].some(row=>row.profileId!==profileId)))fail('备份含有不属于当前账户的档案。')
  if(document.movements.some(row=>row.profileId!==undefined&&row.profileId!==profileId))fail('备份动作归属不一致。')
  // Correction backup is local evidence; forbid an explicit different owner anywhere.
  const ownTree=value=>{
    if(Array.isArray(value))return value.every(ownTree)
    if(!object(value))return true
    return (!Object.hasOwn(value,'profileId')||value.profileId===profileId)&&Object.values(value).every(ownTree)
  }
  if(!ownTree(document.correctionBackups))fail('恢复原件中存在其他档案，需单独核对。')
}
const DOCUMENT_KEYS=new Set(['_schemaVersion',...TRAINING_ARRAYS,'_tombstones','_syncPending','_syncVersions'])
// Business settings and transport queues are not credential containers. Check
// exact normalized field names recursively rather than scanning user notes for
// words or changing previously saved bytes. Auth/session storage is separate.
const CREDENTIAL_FIELDS=new Set(['accesstoken','refreshtoken','anonkey','servicekey','servicerolekey','apikey','authorization','password','passphrase','roomkey','credential','credentials','jwt','token','secret'])
const credentialFieldHint=new RegExp('"[_-]*(?:'+[...CREDENTIAL_FIELDS].map(field=>[...field].join('[_-]*')).join('|')+')[_-]*"\\s*:', 'i')
function containsCredentialField(value){
  if(Array.isArray(value))return value.some(containsCredentialField)
  if(!object(value))return false
  return Object.entries(value).some(([key,child])=>CREDENTIAL_FIELDS.has(key.replace(/[_-]/g,'').toLowerCase())||containsCredentialField(child))
}
function checkScopedValue(logical,raw,profileId,strict){
  if(logical===PRIVATE_BACKUP_PREFERENCE_KEY){if(raw!=='true'&&raw!=='false')fail('备份偏好格式异常。');return}
  if(![STORE_KEY,BACKUP_KEY,DEVICE_KEY,ACCOUNT_SYNC_KEY,ACCOUNT_DRAFT_KEY,ACCOUNT_AUTO_SYNC_KEY,PRIVATE_BACKUP_KEY].includes(logical))return
  // Common journals contain no escaped keys or credential-shaped names;
  // avoid re-parsing large histories merely to establish that negative. The
  // transport reader separately validates its entire JSON structure.
  if((logical===ACCOUNT_SYNC_KEY||logical===ACCOUNT_DRAFT_KEY||logical===ACCOUNT_AUTO_SYNC_KEY)&&!raw.includes('\\')&&!credentialFieldHint.test(raw))return
  let parsed
  try{parsed=JSON.parse(raw)}catch{
    // Invalid JSON is read back only to let the recovery UI preserve original
    // bytes. No new invalid or wrong-owner writes enter a scope.
    if(strict)fail('账户数据不是可读取的 JSON。')
    return
  }
  if([DEVICE_KEY,ACCOUNT_SYNC_KEY,ACCOUNT_DRAFT_KEY,ACCOUNT_AUTO_SYNC_KEY,PRIVATE_BACKUP_KEY].includes(logical)&&containsCredentialField(parsed))
    fail('账户业务数据含有凭据字段，请保留原件并核对。')
  if(logical===ACCOUNT_SYNC_KEY||logical===ACCOUNT_DRAFT_KEY||logical===ACCOUNT_AUTO_SYNC_KEY||logical===PRIVATE_BACKUP_KEY)return
  if(logical===DEVICE_KEY){
    if(!object(parsed)||['defaultProfileId','lastProfileId'].some(key=>parsed[key]&&parsed[key]!==profileId)
      ||['subs','skipped','dayOverrides'].some(key=>parsed[key]!==undefined&&(!object(parsed[key])||Object.keys(parsed[key]).some(id=>id!==profileId))))fail('账户本机设置含有其他档案，请核对原件。')
    return
  }
  // A valid-looking foreign doc would pass the Lite schema and appear in UI.
  // It must be quarantined by a host recovery route, not returned as normal data.
  if(!strict&&validateDocument(parsed))return
  assertOwnedDocument(parsed,profileId)
  if(Object.keys(parsed).some(key=>!DOCUMENT_KEYS.has(key)))fail('账户训练库含有未识别的元数据，请核对原件。')
}
function ownDocument(document,profileId){
  assertOwnedDocument(document,profileId)
  const out=emptyDocument()
  for(const field of TRAINING_ARRAYS)out[field]=clone(document[field])
  out._tombstones=clone(document._tombstones??{})
  return out
}

// Serialize already validated local training data only; this is not an
// authentication method. Online and same-device offline adapters separately
// guard the scope and exact owner before using this serializer.
export function serializeLocalAccountBackup({ownerId,profileId,document}) {
  if(!UUID.test(ownerId||'')||!safeId(profileId))fail('账户备份身份无法核对。')
  const owned=ownDocument(document,profileId)
  const evidence={}
  for(const field of ['_syncPending','_syncVersions'])if(Object.hasOwn(document,field))evidence[field]=clone(document[field])
  return JSON.stringify({format:BACKUP_FORMAT,version:1,ownerId,profileId,
    document:owned,...(Object.keys(evidence).length?{reviewEvidence:evidence}:{})})
}

export function exportAccountBackup({scope}={}) {
  const {identity,guard}=scopeState(scope);guard()
  const raw=scope.getItem(STORE_KEY)
  if(raw===null)fail('没有可导出的账户训练记录。')
  const result=serializeLocalAccountBackup({ownerId:identity.ownerId,profileId:scope.profileId,document:JSON.parse(raw)})
  guard()
  if(scope.getItem(STORE_KEY)!==raw)fail('账户记录已更新，请重新导出。')
  return result
}

const emergencyReviews=new WeakMap()
const canonical=value=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':object(value)
  ?'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}':JSON.stringify(value)
const equalValue=(a,b)=>canonical(a)===canonical(b)
function checkEmergencyDocument(document,profileId){
  assertOwnedDocument(document,profileId)
  if(document._schemaVersion!==1||!object(document._tombstones)||Object.keys(document).some(key=>!DOCUMENT_KEYS.has(key)))fail('账户备份结构不完整，请核对原件。')
  // V4 synchronizes exact row IDs, never infer identity from a display name.
  // Validate the owner of nested business data as well as top-level rows.
  const ownedTree=value=>Array.isArray(value)?value.every(ownedTree):!object(value)||Object.entries(value).every(([k,v])=>{
    const key=k.replace(/[_-]/g,'').toLowerCase()
    return (key!=='profileid'&&key!=='ownerid'||v===profileId)&&ownedTree(v)
  })
  if(!ownedTree(document))fail('账户备份包含其他档案，不能恢复。')
  for(const field of TRAINING_ARRAYS.filter(f=>f!=='correctionBackups')){
    const ids=document[field].map(row=>row.id)
    if(ids.some(id=>!safeId(id))||new Set(ids).size!==ids.length)fail('备份存在重复或无效记录编号，请保留原件。')
  }
}
// Same-owner V4 emergency recovery. This produces an inert review, not a
// write. Never import transport state, deletions, or replace an existing row.
export function prepareEmergencyAccountRestore({scope,text,current}={}){
  const {identity,guard}=scopeState(scope);guard()
  if(scope.ownerId!==scope.profileId||!current||scope.getItem(STORE_KEY)!==JSON.stringify(current))fail('请联网核对当前个人账号和本机记录。')
  const raw=JSON.stringify(current)
  let value
  try{value=JSON.parse(text)}catch{fail('无法读取备份文件。')}
  if(!object(value)||value.format!==BACKUP_FORMAT||value.version!==1||value.ownerId!==identity.ownerId||value.profileId!==scope.profileId)fail('此备份不是当前账号的备份。')
  checkEmergencyDocument(current,scope.profileId);checkEmergencyDocument(value.document,scope.profileId)
  const saved=ownDocument(value.document,scope.profileId),next=clone(current)
  const summary={added:0,same:0,conflicts:0,deleted:0,sets:0,movements:0,plans:0,sports:0,bodyStats:0,activities:0,correctionBackups:0,map:0}
  const blockedMovements=new Set()
  const dependsOnBlockedMovement=(field,row)=>{
    if(field==='sets'||field==='activities')return blockedMovements.has(row.movementId)
    if(field==='plans')return [...Object.values(row.days??{}),...Object.values(row.version?.days??{}),row].some(day=>
      Array.isArray(day?.moves)&&day.moves.some(move=>blockedMovements.has(move.id)||blockedMovements.has(move.movementId)||blockedMovements.has(move.altId)))
    return false
  }
  const add=(field)=>{summary.added++;summary[field]++}
  for(const field of ['movements','sets','activities','sports','bodyStats','plans']){
    const found=new Map(next[field].map(row=>[row.id,row]))
    for(const row of saved[field]){
      if(Object.hasOwn(current._tombstones,row.id)||Object.hasOwn(saved._tombstones,row.id)){
        summary.deleted++;if(field==='movements')blockedMovements.add(row.id);continue
      }
      const prior=found.get(row.id)
      if(prior){
        // A plan's active selector may have changed after export. The plan
        // body stays intact and the currently active plan is never switched.
        const comparable=field==='plans'&&row.entryType==='planScheme'?{...row,active:prior.active,updatedAt:prior.updatedAt}:row
        if(equalValue(prior,comparable))summary.same++
        else{summary.conflicts++;if(field==='movements')blockedMovements.add(row.id)}
        continue
      }
      if(dependsOnBlockedMovement(field,row)){summary.conflicts++;continue}
      const incoming=clone(row)
      if(field==='plans'&&incoming.entryType==='planScheme')incoming.active=false
      next[field].push(incoming);found.set(incoming.id,incoming);add(field)
    }
  }
  // Correction originals have no stable ID in old formats; preserve the
  // number of identical occurrences without duplicating a re-import.
  const counts=new Map(),seen=new Map()
  for(const row of current.correctionBackups){const k=canonical(row);counts.set(k,(counts.get(k)||0)+1)}
  for(const row of saved.correctionBackups){
    const k=canonical(row),n=(seen.get(k)||0)+1;seen.set(k,n)
    if(n<=(counts.get(k)||0))summary.same++
    else{next.correctionBackups.push(clone(row));add('correctionBackups')}
  }
  const sourceMap=saved.profiles[0].gymMap, targetProfile=next.profiles[0]
  if(sourceMap?.stations?.length){
    if(targetProfile.gymMode==='generic'&&!targetProfile.gymMap?.stations?.length&&
      !sourceMap.stations.some(station=>blockedMovements.has(station.movementId))){
      targetProfile.gymMap=clone(sourceMap);add('map')
    }else if(!equalValue(sourceMap,targetProfile.gymMap))summary.conflicts++
  }
  checkEmergencyDocument(next,scope.profileId)
  guard()
  if(scope.getItem(STORE_KEY)!==raw)fail('本机数据刚刚变化，请重新选择备份。')
  const preview=Object.freeze({summary:Object.freeze(summary)})
  emergencyReviews.set(preview,{scope,current,raw,next:JSON.stringify(next)})
  return preview
}

export function confirmEmergencyAccountRestore({scope,preview,consent,current}={}){
  const {guard}=scopeState(scope);guard()
  const review=emergencyReviews.get(preview)
  if(consent!==true||!review||review.scope!==scope||review.current!==current||
    scope.getItem(STORE_KEY)!==review.raw||JSON.stringify(current)!==review.raw)fail('记录已变化，请重新选择文件并确认。')
  return JSON.parse(review.next)
}

/** Only fills an absent/empty same-owner cache. Existing training cannot be
 * overwritten by restore; conflicts are reviewed separately. Durable pause
 * precedes the first business write, and no transport state is replayed. */
export function restoreAccountBackup({scope,text,consent,expectedRaw}={}) {
  const {identity,guard}=scopeState(scope);guard()
  if(consent!==true||!(expectedRaw===null||typeof expectedRaw==='string'))fail('请先明确核对并确认账户备份。')
  const value=JSON.parse(text)
  if(!object(value)||value.format!==BACKUP_FORMAT||value.version!==1||value.ownerId!==identity.ownerId||value.profileId!==scope.profileId)fail('此备份与当前已验证账户不一致。')
  const restored=ownDocument(value.document,scope.profileId)
  const current=scope.getItem(STORE_KEY)
  if(current!==expectedRaw)fail('本机账户数据刚刚变化，请重新核对。')
  if(current!==null){
    const parsed=JSON.parse(current),old=ownDocument(parsed,scope.profileId)
    if(TRAINING_ARRAYS.some(field=>field!=='profiles'&&old[field].length)||Object.keys(old._tombstones).length
      ||Object.keys(parsed._syncPending??{}).length)fail('本机账户已有训练数据或待确认记录，不会覆盖，请先逐项核对。')
  }
  // The latest complete copy may exist only in the snapshot. A later startup
  // would rotate it away if restore filled the missing main now.
  if(scope.getItem(BACKUP_KEY)!==null)fail('本机仍有恢复快照，请先核对并导出原件，不会直接替换。')
  if(scope.getItem(ACCOUNT_SYNC_KEY)!==null||scope.getItem(ACCOUNT_AUTO_SYNC_KEY)!==null)fail('本机已有正式同步状态，请先独立核对待传记录。')
  const deviceRaw=scope.getItem(DEVICE_KEY)
  const device=deviceRaw===null?{}:JSON.parse(deviceRaw)
  if(!object(device))fail('账户设置无法核对，请保留原件。')
  scope.setItem(DEVICE_KEY,JSON.stringify({...device,accountSyncPaused:true,partnerInboxPaused:true}))
  if(scope.getItem(STORE_KEY)!==expectedRaw||scope.getItem(BACKUP_KEY)!==null||scope.getItem(ACCOUNT_SYNC_KEY)!==null||scope.getItem(ACCOUNT_AUTO_SYNC_KEY)!==null)fail('本机数据刚刚变化，接收保持暂停，请重新核对。')
  // No restore of the prior device's drafts, cursors, pending operations or credentials.
  scope.setItem(STORE_KEY,JSON.stringify(restored))
  return true
}

/** Explicit crash-recovery of this verified account's sole snapshot. The original
 * snapshot and any account pending/sync state remain exactly where they were.
 * Unlike a foreign backup import, this is the same device's own previous bytes.
 * Both sync routes stay paused pending review of any retained pending versions. */
export function recoverVerifiedAccountSnapshot(scope,{consent,expectedBackupRaw}={}) {
  const {guard}=scopeState(scope);guard()
  if(consent!==true||typeof expectedBackupRaw!=='string'||!expectedBackupRaw.trim())fail('请先核对并确认账户恢复快照。')
  if(scope.getItem(STORE_KEY)!==null)fail('本机已有当前账户主档，不会覆盖。')
  const raw=scope.getItem(BACKUP_KEY)
  if(raw!==expectedBackupRaw)fail('账户恢复快照已变化，请重新核对。')
  assertOwnedDocument(JSON.parse(raw),scope.profileId)
  const deviceRaw=scope.getItem(DEVICE_KEY)
  const device=deviceRaw===null?{}:JSON.parse(deviceRaw)
  if(!object(device))fail('账户设置无法核对，请保留原件。')
  scope.setItem(DEVICE_KEY,JSON.stringify({...device,accountSyncPaused:true,partnerInboxPaused:true}))
  if(scope.getItem(STORE_KEY)!==null||scope.getItem(BACKUP_KEY)!==expectedBackupRaw)fail('本机主档或恢复快照刚刚变化，接收继续暂停。')
  // Copy the exact original, including its review-evidence metadata. Never
  // overwrite/rotate the snapshot at this point or resume any remote activity.
  scope.setItem(STORE_KEY,expectedBackupRaw)
  return true
}
