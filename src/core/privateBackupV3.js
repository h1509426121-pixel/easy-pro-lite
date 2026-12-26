// Private snapshot transport: no new cloud traffic until explicit opt-in.
// Separate from old room sync and from the partner inbox. CAS conflicts never
// overwrite either archive; an interrupted send reuses EXACT same op + bytes.
import { STORE_KEY } from './store.js'
import { TRAINING_ARRAYS, validateDocument } from './schema.js'
export const PRIVATE_BACKUP_V3_ENABLED = import.meta.env?.VITE_EASY_PRIVATE_BACKUP_V3 === 'true'
export const PRIVATE_BACKUP_PREFERENCE_KEY='easy-pro-v3-backup-enabled'
export const PRIVATE_BACKUP_KEY = 'easy-pro-v3-private-backup-journal'
const LIMIT=1536*1024
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x)
const revision=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype
const keys=(x,allowed)=>obj(x)&&Object.keys(x).length===allowed.length&&allowed.every(k=>Object.hasOwn(x,k))
const err=(text)=>{throw Error(text)}
const stable=x=>Array.isArray(x)?'['+x.map(stable).join(',')+']':obj(x)?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+stable(x[k])).join(',')+'}':JSON.stringify(x)
export const sameSnapshot=(a,b)=>stable(a)===stable(b)
const CREDENTIAL_FIELDS=new Set(['accesstoken','refreshtoken','anonkey','servicekey','servicerolekey','apikey','authorization','password','passphrase','roomkey','credential','credentials','jwt','token','secret'])
const docKeys=new Set(['_schemaVersion',...TRAINING_ARRAYS,'_tombstones','_syncPending','_syncVersions'])
function validatePrivateSnapshotContent(document,profileId,ownerId=profileId){
 if(!obj(document)||document._schemaVersion!==1||!obj(document._tombstones)||validateDocument(document)||Object.keys(document).some(k=>!docKeys.has(k))||TRAINING_ARRAYS.some(k=>!Array.isArray(document[k])))err('训练备份格式不正确。')
 if(document.profiles.length!==1||document.profiles[0]?.id!==profileId)err('备份档案与已验证账户不一致。')
 for(const kind of ['sets','sports','bodyStats','plans','activities'])if(document[kind].some(x=>x.profileId!==profileId))err('记录归属无法核对。')
 const walk=value=>{
   if(Array.isArray(value))return value.every(walk)
   if(!obj(value))return true
   if(Object.hasOwn(value,'profileId')&&value.profileId!==profileId)return false
   return Object.entries(value).every(([k,v])=>{const normalized=k.replace(/[_-]/g,'').toLowerCase();return !CREDENTIAL_FIELDS.has(normalized)&&(normalized!=='profileid'||v===profileId)&&(normalized!=='ownerid'||v===ownerId)&&walk(v)})
 }
 if(!walk(document))err('备份包含非本人资料或凭据，已停止。')
 return document
}
function assertPrivateSnapshotSize(document){
 if(new TextEncoder().encode(JSON.stringify(document)).length>LIMIT)err('训练备份过大，请先导出文件，未上传。')
 return document
}
export function validatePrivateSnapshot(document,profileId,ownerId=profileId){
 return assertPrivateSnapshotSize(validatePrivateSnapshotContent(document,profileId,ownerId))
}
export function createPrivateBackup({scope,api,isEnabled=()=>true}={}){
 const guard=()=>{if(!scope?.active||!uuid(scope.ownerId)||api?.localIdentity?.()!==scope.ownerId||!scope.profileId)err('账户状态变化，备份已停止。')}
 const allowed=()=>{guard();if(isEnabled()!==true)err('个人云备份已暂停，原记录保留。')}
 const validate=d=>validatePrivateSnapshot(d,scope.profileId,scope.ownerId)
 const readRemote=async()=>{
   guard();const remote=await api.getPrivateBackup(scope.ownerId);guard()
   if(!keys(remote,['owner_id','revision','document'])||remote.owner_id!==scope.ownerId||!revision(remote.revision)||(remote.revision==='0')!==(remote.document===null))err('云端备份归属或版本异常。')
   if(remote.document!==null)validate(remote.document)
   return remote
 }
 const local=()=>{guard();const raw=scope.getItem(STORE_KEY);if(raw===null)err('暂无本机训练档案。');return validatePrivateSnapshotContent(JSON.parse(raw),scope.profileId,scope.ownerId)}
 const read=()=>{
   guard();const raw=scope.getItem(PRIVATE_BACKUP_KEY)
   if(raw===null)return {owner_id:scope.ownerId,revision:null,pending:null}
   const value=JSON.parse(raw)
   if(!keys(value,['owner_id','revision','pending'])||value.owner_id!==scope.ownerId||!(value.revision===null||revision(value.revision)))err('备份进度无法核对，请保留原件。')
   const p=value.pending
   if(p!==null&&(!keys(p,['operation_id','expected','document'])||!uuid(p.operation_id)||!revision(p.expected)||!validate(p.document)))err('待确认备份无法核对。')
   return value
 }
 const write=value=>{guard();const raw=JSON.stringify(value);scope.setItem(PRIVATE_BACKUP_KEY,raw);if(scope.getItem(PRIVATE_BACKUP_KEY)!==raw)err('本机备份进度未完整保存。')}
 const send=async(journal)=>{
   allowed();const p=journal.pending
   const ack=await api.putPrivateBackup(p.expected,p.operation_id,p.document,scope.ownerId);guard()
   if(!keys(ack,['owner_id','revision','status','operation_id'])||ack.owner_id!==scope.ownerId||ack.operation_id!==p.operation_id||!revision(ack.revision)||!['applied','already','conflict'].includes(ack.status))err('云端没有可靠确认备份。')
   if(ack.status==='conflict'){
      // Discard only the receipt request; original current doc and remote retained.
      // Never mark conflicting remote revision as our accepted baseline.
      write({...journal,pending:null});return {status:'conflict',revision:ack.revision}
   }
   if(BigInt(ack.revision)<=BigInt(p.expected))err('云端确认版本异常。')
   write({owner_id:scope.ownerId,revision:ack.revision,pending:null})
   return {status:'saved',revision:ack.revision,matchesCurrent:sameSnapshot(local(),p.document)}
 }
 let flight=null
 const run=async()=>{
    allowed();const document=local(),journal=read()
    // The size limit applies to bytes this request will send, not to newer
    // local records. A valid, durable pending snapshot must still be retried
    // byte-for-byte; a newer oversized archive stays untouched on-device.
    if(journal.pending!==null)return send(journal)
    assertPrivateSnapshotSize(document)
    const remote=await readRemote()
    allowed()
    if(remote.document!==null&&sameSnapshot(remote.document,document)){
      write({...journal,revision:remote.revision});return {status:'unchanged',revision:remote.revision,matchesCurrent:sameSnapshot(local(),document)}
    }
    // Initial opt-in never assumes it owns an existing cloud snapshot, and
    // a device with baseline r cannot replace different cloud data at r+1.
    if((journal.revision===null&&remote.revision!=='0')||(journal.revision!==null&&journal.revision!==remote.revision))return {status:'conflict',revision:remote.revision}
    const randomOperation=()=>{
      if(globalThis.crypto?.randomUUID)return crypto.randomUUID()
      if(!globalThis.crypto?.getRandomValues)err('设备无法生成安全操作编号，未上传。')
      const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128
      const h=[...b].map(v=>v.toString(16).padStart(2,'0')).join('')
      return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)
    }
    const next={...journal,pending:{operation_id:randomOperation(),expected:remote.revision,document}}
    write(next)
    return send(next)
 }
 return Object.freeze({
   backup(){if(flight)return flight;const own=run().finally(()=>{if(flight===own)flight=null});flight=own;return flight},
   preview:readRemote
 })
}
