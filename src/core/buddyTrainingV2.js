// Stage2 v2 canonical-sync contract only. The legacy native inbox codec and
// V1 partner RPC keep their original exact nine-field whitelist.
import { assertLitePartnerSet, LITE_PARTNER_SET_KEYS } from './partnerNativeCodec.js'
import { loadContextOf, comparableLoad } from './loadContext.js'
import { isWeightedMode, isTrainingStation, equipmentMoves, trainingMovementKey } from './movements.js'

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const safePart = value => typeof value==='string' && value.trim()===value && value.length>0 && value.length<=250 && !/[\x00-\x1f\x7f-\x9f]/.test(value)
export function validBuddyPlanSlot(value) {
 if(typeof value!=='string'||!value.length||value.length>1024)return false
 let tuple
 try{tuple=JSON.parse(value)}catch{return false}
 return Array.isArray(tuple)&&tuple.length===3&&safePart(tuple[0])&&Number.isInteger(tuple[1])&&tuple[1]>=1&&tuple[1]<=7&&safePart(tuple[2])&&JSON.stringify(tuple)===value
}
export function assertBuddyTrainingSet(set) {
 const hasContext=object(set)&&Object.hasOwn(set,'loadContext')
 const allowed=[...LITE_PARTNER_SET_KEYS,'planIntentVersion','planSlotId',...(hasContext?['loadContext']:[])]
 if(!object(set)||Object.keys(set).length!==allowed.length||!allowed.every(k=>Object.hasOwn(set,k))||
    set.planIntentVersion!==1||set.planSlotId!==null&&!validBuddyPlanSlot(set.planSlotId)||
    hasContext&&(!set.loadContext||loadContextOf(set)!==set.loadContext))throw Error('代记训练组格式不正确')
 const base=assertLitePartnerSet(Object.fromEntries(LITE_PARTNER_SET_KEYS.map(k=>[k,set[k]])))
 const result={...base,planIntentVersion:1,planSlotId:set.planSlotId,...(hasContext?{loadContext:set.loadContext}:{})}
 if(new TextEncoder().encode(JSON.stringify(result)).length>8100)throw Error('代记训练组超过大小上限')
 return result
}
export const validBuddyTrainingSet = value => {try{assertBuddyTrainingSet(value);return true}catch{return false}}
export const hasBuddyTrainingIntent = value => object(value)&&['planIntentVersion','planSlotId','loadContext'].some(k=>Object.hasOwn(value,k))

export function validBuddyPrior(previous,movementId) {
 if(!object(previous)||Object.keys(previous).length!==6||!['weight','reps','mode','equipmentId','perSide','loadContext'].every(k=>Object.hasOwn(previous,k))
   ||typeof previous.equipmentId!=='string'||previous.equipmentId.length>100||typeof previous.perSide!=='boolean'||
   !Number.isSafeInteger(previous.reps)||previous.reps<=0||!isWeightedMode(previous.mode)||
   !Number.isFinite(previous.weight)||previous.weight<0)return false
 const row={...previous,movementId}
 const physical=row.equipmentId&&isTrainingStation(row.equipmentId)&&
   [trainingMovementKey('equipment:'+row.equipmentId),...equipmentMoves(row.equipmentId).map(id=>trainingMovementKey(id))].includes(trainingMovementKey(movementId))
 return comparableLoad(row)&&(row.equipmentId?Boolean(physical)&&row.loadContext===null:loadContextOf(row)===row.loadContext&&Boolean(row.loadContext))
}
