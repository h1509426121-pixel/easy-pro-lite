// Item 11: PURE rehearsal only. This module never accesses browser storage or
// network and cannot activate a migration or retire the legacy shared channel.
import { confirmLegacyBinding, planOwnedDocument } from './accountScope.js'
import { TRAINING_ARRAYS,validateDocument } from './schema.js'
import { gymModeFor } from './equipment.js'
import { EQUIPMENT, EQUIPMENT_BY_ID } from './movements.js'
import { PORTRAIT_FLOOR,PORTRAIT_STATIONS,PORTRAIT_STAIRS,MAP_PRESENTATION } from '../data/portraitMap.js'

const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const clone=x=>JSON.parse(JSON.stringify(x))
const fail=()=>{throw new Error('无法核对旧档案与已验证身份，原始数据保留，请先人工确认。')}
const ownFields=['sets','activities','sports','bodyStats','plans']
const keyedDevice=['subs','skipped','dayOverrides','gymModeByProfile']
const deviceKeys=new Set(['theme','defaultProfileId','lastProfileId','gymMode',...keyedDevice])
const documentKeys=new Set(['_schemaVersion',...TRAINING_ARRAYS,'_tombstones','_syncPending','_syncVersions'])
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const mapBytes=()=>JSON.stringify({equipment:EQUIPMENT,floor:PORTRAIT_FLOOR,stations:PORTRAIT_STATIONS,stairs:PORTRAIT_STAIRS,presentation:MAP_PRESENTATION})
async function sha256(raw){
  if(!globalThis.crypto?.subtle)throw new Error('当前环境无法计算原件校验码，不会生成迁移方案。')
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw)))].map(n=>n.toString(16).padStart(2,'0')).join('')
}
function mapRefs(document){
  const refs=new Set()
  const visit=x=>{
    if(Array.isArray(x)){x.forEach(visit);return}
    if(!obj(x))return
    for(const [k,v] of Object.entries(x)){
      if(['equipmentId','pointId','stationId'].includes(k)&&typeof v==='string'&&v)refs.add(v)
      visit(v)
    }
  }
  for(const field of ['sets','activities','plans','movements'])visit(document[field])
  return [...refs].sort()
}
function projectDevice(device,profile){
  const result={theme:device.theme==='dark'||device.theme==='light'?device.theme:'system',
    defaultProfileId:profile.id,lastProfileId:profile.id,gymModeByProfile:{[profile.id]:gymModeFor(device,profile)}}
  for(const key of keyedDevice.filter(k=>k!=='gymModeByProfile')){
    const group=device[key]
    if(obj(group)&&Object.hasOwn(group,profile.id))result[key]={[profile.id]:clone(group[profile.id])}
  }
  return result
}

/** Input is caller-provided immutable copies, not a live storage adapter.
 * identities MUST be created by verifiedAccountIdentity through an approved
 * Auth/me check (synthetic fixtures use verified synthetic identities).
 * The disconnected cloud argument below is a hypothetical simulation only,
 * never a statement that a real old room has actually been shut down.
 */
export async function previewLegacyMigration({sourceRaw,deviceRaw,identities,existingBindings=[]}={}){
  if(typeof sourceRaw!=='string'||typeof deviceRaw!=='string'||!Array.isArray(identities))fail()
  let source,device
  try{source=JSON.parse(sourceRaw);device=JSON.parse(deviceRaw)}catch{fail()}
  if(!obj(source)||!obj(device)||validateDocument(source)||!TRAINING_ARRAYS.every(field=>Array.isArray(source[field]))
    ||source.profiles.length!==2||identities.length!==2||source.profiles.some(p=>typeof p.id!=='string'||!p.id))fail()
  for(const field of ['profiles',...ownFields,'movements']){
    const ids=source[field].map(row=>row.id)
    if(ids.some(id=>typeof id!=='string'||!id)||new Set(ids).size!==ids.length)fail()
  }
  const rawSnapshot=JSON.stringify(source),deviceSnapshot=JSON.stringify(device),oldMap=mapBytes()
  const mapping=new Map()
  for(const id of identities){
    if(!id?.legacyProfileId||mapping.has(id.legacyProfileId))fail()
    mapping.set(id.legacyProfileId,id)
  }
  // Never use nicknames as identifiers and never infer which username owns a
  // prior profile, even when the names happen to be equal.
  if(source.profiles.some(profile=>!mapping.has(profile.id)))fail()
  let bindings=clone(existingBindings)
  const owners=[]
  const blockers=[]
  for(const profile of source.profiles){
    const identity=mapping.get(profile.id)
    const result=confirmLegacyBinding({identity,document:source,reviewedDocument:source,profileId:profile.id,consent:true,oldCloud:{roomKey:''},existingBindings:bindings})
    bindings=result.bindings
    const {document}=planOwnedDocument({identity,document:source,binding:result.binding})
    for(const field of ownFields){
      if(!same(document[field],source[field].filter(row=>row.profileId===profile.id)))fail()
    }
    if(!same(document.profiles,[profile]))fail()
    const ownerDevice=projectDevice(device,profile)
    if(gymModeFor(ownerDevice,document.profiles[0])!==gymModeFor(device,profile))fail()
    const refs=mapRefs(document),unknownMapReferences=refs.filter(id=>!Object.hasOwn(EQUIPMENT_BY_ID,id))
    if(unknownMapReferences.length)blockers.push('有器械位置无法核对，需确认原记录，不自动替换。')
    owners.push({ownerId:identity.ownerId,profileId:profile.id,document,device:ownerDevice,
      counts:Object.fromEntries(TRAINING_ARRAYS.map(field=>[field,document[field].length])),
      gymMode:gymModeFor(device,profile),mapReferences:refs,unknownMapReferences,
      documentSha256:await sha256(JSON.stringify(document)),deviceSha256:await sha256(JSON.stringify(ownerDevice))})
  }
  // Normalize mapping order for exact repeatability, including when the caller
  // provides already-reviewed identical mappings in reverse order.
  if(bindings.length!==owners.length||bindings.some(b=>!owners.some(o=>o.ownerId===b.ownerId&&o.profileId===b.profileId)))fail()
  bindings=owners.map(o=>({ownerId:o.ownerId,profileId:o.profileId}))
  const held={}
  for(const field of TRAINING_ARRAYS){
    const projected=new Set(owners.flatMap(o=>o.document[field].map(x=>x.id)))
    held[field]=source[field].filter(row=>!projected.has(row.id)).length
  }
  held.tombstones=Object.keys(source._tombstones??{}).length
  held.pending=Object.keys(source._syncPending??{}).length
  held.versions=Object.keys(source._syncVersions??{}).length
  const heldDocumentKeys=Object.keys(source).filter(k=>!documentKeys.has(k)).sort()
  const heldDeviceKeys=Object.keys(device).filter(k=>!deviceKeys.has(k)).sort()
  const unknownDeviceProfiles=Array.from(new Set(keyedDevice.flatMap(k=>obj(device[k])?Object.keys(device[k]).filter(id=>!mapping.has(id)):[]))).sort()
  const malformedDevice=keyedDevice.filter(k=>Object.hasOwn(device,k)&&!obj(device[k]))
  if(Object.values(held).some(n=>n>0))blockers.push('存在未归属记录、未使用动作、旧同步标记或恢复原件；保留原件，等待单独核对。')
  if(heldDeviceKeys.length||heldDocumentKeys.length||unknownDeviceProfiles.length||malformedDevice.length)blockers.push('存在其它旧设置或数据字段，必须单独核对，不能默默丢弃。')
  if(!same(JSON.parse(rawSnapshot),source)||!same(JSON.parse(deviceSnapshot),device)||mapBytes()!==oldMap)fail()
  return {dryRunOnly:true,applied:false,requiresAuthorization:true,bindings,owners,held,heldDocumentKeys,heldDeviceKeys,unknownDeviceProfiles,malformedDevice,
    blockers:[...new Set(blockers)],sourceSha256:await sha256(sourceRaw),deviceSha256:await sha256(deviceRaw),mapSha256:await sha256(oldMap),
    rollback:{sourceUnchanged:true,deviceUnchanged:true,staticMapUnchanged:true,writesPerformed:0,restoreFrom:'原始备份文件与旧设备设置原件（本次不修改）'}}
}
