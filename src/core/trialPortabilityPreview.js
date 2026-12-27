// Standalone read-only migration preview, NOT an upload or authorization path.
// Expected IDs come from an explicit reviewer/authenticated owner verification,
// not from display names or from trust in fields contained in the backup.
import {TRAINING_ARRAYS,validateDocument,parseBackup,validCalendarDay} from './schema.js'
const FMT='easy-pro-lite-account-backup-v2'
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const copy=x=>JSON.parse(JSON.stringify(x))
const bad=msg=>{throw Error(msg)}
const forbidden=new Set(['ownerid','userid','actorid','creatorid','createdby','legacyprofileid','accesstoken','refreshtoken','anonkey','servicekey','servicerolekey','apikey','authorization','password','passphrase','roomkey','credential','credentials','jwt','token','secret','__proto__','constructor','prototype'])
const owned=new Set(['sets','activities','sports','bodyStats','plans'])
const reference=new Set(['id','itemId','previousSchemeId','schemeId'])
const keyNorm=x=>x.replace(/[_-]/g,'').toLowerCase()
const docKeys=new Set(['_schemaVersion',...TRAINING_ARRAYS,'_tombstones','_syncPending','_syncVersions'])
const nonempty=x=>plain(x)&&Object.keys(x).length>0
function read(text,expectedId,requireAccount=false){
 if(typeof text!=='string'||!UUID.test(expectedId||'')||text.length>20*1024*1024)bad('备份或预期档案编号不合规。')
 const value=JSON.parse(text),account=value?.format===FMT
 if(requireAccount&&!account)bad('正式目标必须是已核对的独立账号备份。')
 if(account){
  if(value.version!==1||value.ownerId!==expectedId||value.profileId!==expectedId||!plain(value.document))bad('备份账号标识不匹配，停止预览。')
  if(nonempty(value.reviewEvidence))bad('备份含待核对的同步证据，先保留原件。')
 }
 const raw=account?value.document:value
 if(!plain(raw)||validateDocument(raw)||Object.keys(raw).some(k=>!docKeys.has(k))||!TRAINING_ARRAYS.every(k=>Array.isArray(raw[k]))||raw.profiles.length!==1||raw.profiles[0].id!==expectedId)bad('备份内容或归属异常。')
 if(nonempty(raw._tombstones)||nonempty(raw._syncPending)||nonempty(raw._syncVersions)||raw.correctionBackups.length)bad('存在删除标记、待同步数据或恢复原件，须单独核对，不自动转换。')
 const ids=new Set()
 for(const field of TRAINING_ARRAYS)for(const row of raw[field]){
  if(!plain(row)||typeof row.id!=='string'||!row.id.trim()||ids.has(row.id)||(owned.has(field)&&row.profileId!==expectedId))bad('编号重复、缺失或归属异常。')
  ids.add(row.id)
 }
 const guard=v=>{
  if(Array.isArray(v)){v.forEach(guard);return}
  if(!plain(v))return
  for(const [k,x] of Object.entries(v)){
   if(forbidden.has(keyNorm(k))||(keyNorm(k)==='profileid'&&(k!=='profileId'||x!==expectedId)))bad('含有外部归属、身份字段或秘密，不能转换。')
   guard(x)
  }
 }
 guard(raw)
 return {document:parseBackup(JSON.stringify(raw)),account}
}
function blankTarget(target){
 return target.profiles[0].gymMode==='generic'&&(!target.profiles[0].gymMap||!target.profiles[0].gymMap.stations.length)&&
 TRAINING_ARRAYS.every(field=>['profiles','plans'].includes(field)||target[field].length===0)&&
 target.plans.length<=1&&target.plans.every(p=>p.entryType==='planScheme'&&p.source==='blank'&&p.id==='scheme:default:'+target.profiles[0].id&&
 Object.values(p.days||{}).every(d=>Array.isArray(d.moves)&&!d.moves.length))
}
export function previewTrialMigration({sourceText,targetText,expectedSourceId,expectedTargetId}={}){
 if(expectedSourceId===expectedTargetId)bad('来源与目标必须独立核对。')
 const {document:source}=read(sourceText,expectedSourceId)
 const {document:target}=read(targetText,expectedTargetId,true)
 if(!blankTarget(target))bad('正式目标已有训练、计划或地图，须逐项核对，不自动覆盖。')
 const old=expectedSourceId,next=expectedTargetId,ids=new Map(),used=new Set()
 const rewrite=id=>{
  if(id===old)return next
  if(id==='scheme:default:'+old)return 'scheme:default:'+next
  if(id.startsWith('body:'+old+':')){
   const day=id.slice(('body:'+old+':').length)
   if(!validCalendarDay(day))bad('身体数据日期异常。')
   return 'body:'+next+':'+day
  }
  if(id.startsWith('body:')||id.startsWith('scheme:default:'))bad('存在不明归属的确定性编号。')
  return id
 }
 for(const field of TRAINING_ARRAYS)for(const row of source[field]){
  const id=rewrite(row.id)
  if(used.has(id))bad('转换后编号冲突，停止预览。')
  used.add(id);ids.set(row.id,id)
 }
 const schemes=new Set(source.plans.map(p=>p.id))
 const transform=(value,key='')=>{
  if(Array.isArray(value))return value.map(v=>transform(v,key))
  if(plain(value))return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,transform(v,k)]))
  if(key==='profileId')return next
  if(key==='planSlotId'&&value!==null&&value!==undefined){
   let slot
   try{slot=JSON.parse(value)}catch{bad('计划对应关系无法核对。')}
   if(!Array.isArray(slot)||slot.length!==3||JSON.stringify(slot)!==value||!schemes.has(slot[0])||!Number.isInteger(slot[1])||slot[1]<1||slot[1]>7||typeof slot[2]!=='string')bad('计划对应关系无法核对。')
   return JSON.stringify([ids.get(slot[0]),slot[1],slot[2]])
  }
  return reference.has(key)&&ids.has(value)?ids.get(value):value
 }
 const proposed={_schemaVersion:1,...Object.fromEntries(TRAINING_ARRAYS.map(f=>[f,source[f].map(r=>transform(r))])),_tombstones:{}}
 if(validateDocument(proposed)||proposed.profiles[0].id!==next)bad('转换校验失败。')
 return {readOnly:true,sourceCounts:Object.fromEntries(TRAINING_ARRAYS.map(f=>[f,source[f].length])),targetCounts:Object.fromEntries(TRAINING_ARRAYS.map(f=>[f,proposed[f].length])),
  changedIds:[...ids].filter(([a,b])=>a!==b),proposed:copy(proposed)}
}
