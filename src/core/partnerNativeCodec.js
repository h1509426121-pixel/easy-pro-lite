/**
 * Formal-account, Lite-native partner data codec. The dedicated Lite V2
 * endpoints carry the existing Lite set schema exactly; unlike old full-app
 * V2 records, they never translate movement IDs, weight mode or metric units.
 * Lite weight is kg; the existing movement ID defines whether reps means
 * repetitions, seconds or metres. perSide retains the user's exact flag.
 *
 * Pure validation/proposed conversion only. No authentication, networking,
 * storage, cursor advance, user-name inference, old shared room, or writes.
 */
import { PRESET_BY_ID, EQUIPMENT_BY_ID, isTimed, isDistance } from './movements.js'
import { validCalendarDay } from './schema.js'

export const LITE_PARTNER_SET_KEYS = Object.freeze(['day','movementId','movementName','equipmentId','mode','weight','reps','perSide','note'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ENTRY = /^lite-partner:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const MAX_CURSOR = '9223372036854775807'
const MODES = new Set(['total','plates','dumbbell','assisted','bar','body'])
const ACK_KEYS = ['owner_id','entry_id','duplicate']
const ROW_KEYS = ['cursor','entry_id','created_by','received_at','payload']
const DOCUMENT_KEYS = ['owner_id','records','server_cursor']
const PAYLOAD_KEYS = [...LITE_PARTNER_SET_KEYS,'id','createdAt','updatedAt']
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const ownKeys = (value, keys) => isObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key))
const text = (value,max,required=false) => typeof value === 'string' && [...value].length <= max && !value.includes('\0') && (!required || value.trim().length>0)
const noControls = value => !/[\x00-\x1f\x7f-\x9f]/.test(value)
const noteControlsOk = value => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(value)
const opaque = (value,max) => text(value,max,true) && noControls(value)
const nativeDay = day => validCalendarDay(day) && !day.startsWith('0000-')
const uuid = value => typeof value === 'string' && UUID.test(value)
const entryIdOK = value => typeof value === 'string' && ENTRY.test(value)
const timestamp = value => typeof value === 'string' && UTC.test(value) && !value.startsWith('0000-') && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value
const compareCursor = (a,b) => a.length-b.length || (a<b?-1:a>b?1:0)
export const isLitePartnerCursor = value => typeof value === 'string' && /^(0|[1-9]\d{0,18})$/.test(value) && compareCursor(value,MAX_CURSOR)<=0
const clone = value => typeof globalThis.structuredClone === 'function' ? globalThis.structuredClone(value)
  : value === undefined ? undefined : JSON.parse(JSON.stringify(value))
const quarantine = (direction,reason,original) => ({ok:false,quarantine:{direction,reason,original:clone(original)}})

/** Structural validation mirrors dedicated Lite-native RPC constraints.
 * No coercion: 0 and null differ; exact floats, empty strings, and booleans
 * remain unchanged. Unknown/new movement IDs remain valid transport values,
 * because receiving-client compatibility is considered separately below.
 */
export function assertLitePartnerSet(set) {
  if (!ownKeys(set,LITE_PARTNER_SET_KEYS) || !nativeDay(set.day) ||
      !opaque(set.movementId,160) || !text(set.movementName,100) || !noControls(set.movementName) || !text(set.equipmentId,100) || !noControls(set.equipmentId) ||
      !MODES.has(set.mode) || typeof set.perSide !== 'boolean' || !text(set.note,1000) || !noteControlsOk(set.note) ||
      (set.weight !== null && (typeof set.weight !== 'number' || !Number.isFinite(set.weight) || set.weight<0)) ||
      (set.reps !== null && (!Number.isSafeInteger(set.reps) || set.reps<0)) ||
      (set.weight===null && set.reps===null) || (['bar','body'].includes(set.mode) && set.weight!==null)) {
    throw new Error('Lite 原生训练组格式不正确')
  }
  const result = Object.fromEntries(LITE_PARTNER_SET_KEYS.map(key => [key,set[key]]))
  if (new TextEncoder().encode(JSON.stringify(result)).length > 8192) throw new Error('Lite 原生训练组超过大小上限')
  return result
}

export function encodeLitePartnerSubmit(input) {
  const bad = why => quarantine('outgoing',why,input)
  const {ownerId,helperId,clientId,payload}=input||{}
  if (!uuid(ownerId)||!uuid(helperId)||ownerId===helperId) return bad('owner-identity')
  if (!opaque(clientId,128)) return bad('client-id')
  let set
  try{set=assertLitePartnerSet(payload)}catch{return bad('native-set-shape')}
  return {ok:true,rpc:{name:'easy_v2_lite_partner_submit',params:{p_owner:ownerId,p_client_id:clientId,p_set:set}},original:clone(input)}
}

/** Exact owner-bound server acknowledgement. A response cannot switch target
 * accounts or claim a successful write without the immutable native ID.
 */
export function validateLitePartnerAck(value,ownerId) {
  if (!uuid(ownerId)||!ownKeys(value,ACK_KEYS)||value.owner_id!==ownerId||
      !entryIdOK(value.entry_id)||typeof value.duplicate!=='boolean') throw new Error('Lite 搭子提交回执无法核对')
  return {owner_id:value.owner_id,entry_id:value.entry_id,duplicate:value.duplicate}
}

function movementCompatibility(set,ownerMovements) {
  const id=set.movementId
  if (id.startsWith('preset:')) {
    if (!Object.hasOwn(PRESET_BY_ID,id)) return {reason:'unknown-preset-version'}
  } else if (id.startsWith('equipment:')) {
    if (!Object.hasOwn(EQUIPMENT_BY_ID,id.slice(10))) return {reason:'unknown-equipment-movement'}
  } else if (id.startsWith('custom:') && id.length>7) {
    const existing=(ownerMovements||[]).filter(move=>move?.id===id)
    if (existing.length>1 || (existing.length===1 && set.movementName && existing[0].name!==set.movementName)) return {reason:'custom-movement-conflict'}
    if (!existing.length && !set.movementName.trim()) return {reason:'custom-movement-name-missing'}
    // This is a proposal only. The caller must atomically create this exact
    // definition together with the record, not overwrite an existing owner definition.
    return {definition:existing.length?null:{id,name:set.movementName}}
  } else return {reason:'unknown-movement-kind'}
  if ((isTimed(id)||isDistance(id)) && set.perSide) return {reason:'unsupported-metric-side-flag'}
  return {definition:null}
}

/** Caller binds verifiedProfileId to the actual authenticated formal owner.
 * Never use the currently selected athlete / matching display name to fill it.
 */
export function decodeLitePartnerRecord({expectedOwnerId,verifiedProfileId,row,ownerMovements=[]}={}) {
  const bad = why => quarantine('incoming',why,row)
  if (!uuid(expectedOwnerId)||!opaque(verifiedProfileId,160)||!Array.isArray(ownerMovements)) return bad('owner-profile-binding')
  if (!ownKeys(row,ROW_KEYS)||!entryIdOK(row.entry_id)||!uuid(row.created_by)||
      row.created_by===expectedOwnerId||!isLitePartnerCursor(row.cursor)||row.cursor==='0'||
      !timestamp(row.received_at)||!ownKeys(row.payload,PAYLOAD_KEYS)||row.payload.id!==row.entry_id||
      !timestamp(row.payload.createdAt)||!timestamp(row.payload.updatedAt)||
      row.payload.createdAt!==row.received_at||row.payload.updatedAt!==row.received_at) return bad('entry-envelope')
  let set
  try{set=assertLitePartnerSet(Object.fromEntries(LITE_PARTNER_SET_KEYS.map(key=>[key,row.payload[key]])))}catch{return bad('native-set-shape')}
  const compatibility=movementCompatibility(set,ownerMovements)
  if(compatibility.reason)return bad(compatibility.reason)
  return {
    ok:true,
    record:{...set,id:row.entry_id,profileId:verifiedProfileId,createdAt:row.payload.createdAt,updatedAt:row.payload.updatedAt},
    provenance:{ownerId:expectedOwnerId,createdBy:row.created_by,entryId:row.entry_id,cursor:row.cursor,receivedAt:row.received_at},
    movementDefinition:compatibility.definition,
    original:clone(row),
  }
}

/** Owner/sequence verified before per-row conversion. A malformed page cannot
 * produce any proposed new cursor. If a structurally valid page contains an
 * unsupported original, return it in quarantined. The caller may NEVER commit
 * proposedCursor without atomically retaining accepted rows, their required
 * movement definitions, original provenance and all quarantined originals.
 */
export function decodeLitePartnerPull({expectedOwnerId,verifiedProfileId,after='0',response,ownerMovements=[],limit=200}={}) {
  const bad=reason=>({ok:false,accepted:[],quarantined:[quarantine('incoming-page',reason,response).quarantine],cursor:after,proposedCursor:after,requiresAtomicPersistence:false})
  if(!uuid(expectedOwnerId)||!opaque(verifiedProfileId,160)||!isLitePartnerCursor(after)||!Number.isSafeInteger(limit)||limit<1||limit>200||!Array.isArray(ownerMovements)||
     !ownKeys(response,DOCUMENT_KEYS)||response.owner_id!==expectedOwnerId||!Array.isArray(response.records)||response.records.length>limit||
     !isLitePartnerCursor(response.server_cursor))return bad('owner-or-page-envelope')
  const seen=new Set()
  let cursor=after
  for(const row of response.records){
    if(!isObject(row)||!entryIdOK(row.entry_id)||seen.has(row.entry_id)||!isLitePartnerCursor(row.cursor)||
       compareCursor(row.cursor,cursor)<=0)return bad('page-sequence-or-identity')
    seen.add(row.entry_id);cursor=row.cursor
  }
  if(cursor!==response.server_cursor)return bad('server-cursor')
  const accepted=[],quarantined=[]
  const pendingDefinitions=[...ownerMovements]
  for(const row of response.records){
    const result=decodeLitePartnerRecord({expectedOwnerId,verifiedProfileId,row,ownerMovements:pendingDefinitions})
    if(result.ok){
      accepted.push(result)
      if(result.movementDefinition)pendingDefinitions.push(result.movementDefinition)
    }else quarantined.push(result.quarantine)
  }
  return {ok:true,accepted,quarantined,cursor:after,proposedCursor:cursor,requiresAtomicPersistence:response.records.length>0}
}
