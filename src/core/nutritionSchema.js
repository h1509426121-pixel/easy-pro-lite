import {validCalendarDay} from './schema.js'
import {validNutritionEstimate} from './nutritionAdvice.js'
export const NUTRITION_SCHEMA=1
export const WATER_GOAL=2500
export const NUTRITION_OPTIONS=Object.freeze({
 'meals.breakfast':['standard','light_carb','skipped',null],
 'meals.lunch':['balanced','high_carb_low_protein','heavy_oil_sodium',null],
 'meals.dinner':['chicken','beef','shrimp','fish_tofu','eat_out',null],
 dayType:['training','rest'],
 'supplements.wheyScoops':[0,1,2],
})
const BOOLEAN_KEYS=['dayTypeManualOverride','meals.snackDone','meals.preWorkoutBanana','meals.extraGreens','meals.usedIodizedSalt','supplements.probiotic','supplements.fishOilAndD3','supplements.creatine','supplements.magnesium','thawedNextMeat']
const own=(o,k)=>Object.hasOwn(o,k)
const object=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.getPrototypeOf(o)===Object.prototype
const safeId=x=>typeof x==='string'&&x.length>0&&x.length<=250&&!/[\x00-\x1f\x7f]/.test(x)
export function scopeKey(scope){
 if(!safeId(scope?.profileId)||(scope.ownerId!=null&&!safeId(scope.ownerId)))throw Error('营养档案无法核对')
 return JSON.stringify([scope.ownerId??null,scope.profileId])
}
export function validateNutritionPatch(patch,{allowWater=false}={}){
 if(!object(patch))throw Error('营养记录格式错误')
 for(const [k,v] of Object.entries(patch)){
  if(own(NUTRITION_OPTIONS,k)&&NUTRITION_OPTIONS[k].includes(v))continue
  if(BOOLEAN_KEYS.includes(k)&&typeof v==='boolean')continue
  if(k==='estimate'&&validNutritionEstimate(v))continue
  if(k==='note'&&typeof v==='string'&&v.length<=300&&!/\u0000/.test(v))continue
  if(allowWater&&k==='waterMl'&&Number.isSafeInteger(v)&&v>=0&&v<=1000000&&v%500===0)continue
  throw Error('营养记录字段无法核对：'+k)
 }
 if(patch.dayTypeManualOverride===true&&!own(patch,'dayType')&&!allowWater)throw Error('请选择训练或休息日')
 return patch
}
export function validateNutritionOperation(op){
 if(!object(op)||!safeId(op.id)||!validCalendarDay(op.date)||!Number.isSafeInteger(op.updatedAt)||op.updatedAt<0||
 !Number.isSafeInteger(op.waterDelta)||Math.abs(op.waterDelta)>1000000||op.waterDelta%500!==0||
 Object.keys(op).some(k=>!['id','date','patch','waterDelta','updatedAt','onlyIfMissing'].includes(k))||
 (own(op,'onlyIfMissing')&&op.onlyIfMissing!==true))throw Error('营养操作格式错误')
 validateNutritionPatch(op.patch)
 if(!Object.keys(op.patch).length&&!op.waterDelta&&!op.onlyIfMissing)throw Error('没有营养修改')
 return op
}
export function validateNutritionRow(row){
 if(!object(row)||!validCalendarDay(row.date)||typeof row.revision!=='string'||!/^(0|[1-9]\d{0,18})$/.test(row.revision)||BigInt(row.revision)>9223372036854775807n||
 !Number.isSafeInteger(row.updatedAt)||row.updatedAt<0)throw Error('云端营养记录无法核对')
 validateNutritionPatch(row.fields,{allowWater:true})
 return row
}
export function newNutritionLog(date,dayType='rest'){
 if(!validCalendarDay(date))throw Error('日期无法核对')
 return {date,dayType,dayTypeManualOverride:false,meals:{breakfast:null,lunch:null,snackDone:false,preWorkoutBanana:false,dinner:null,extraGreens:false,usedIodizedSalt:false},supplements:{probiotic:false,fishOilAndD3:false,creatine:false,wheyScoops:0,magnesium:false},waterMl:0,thawedNextMeat:false,note:'',updatedAt:0}
}
export function materializeNutrition(date,fields={},auto='rest',updatedAt=0){
 validateNutritionPatch(fields,{allowWater:true})
 const result=newNutritionLog(date,auto)
 for(const [key,value] of Object.entries(fields)){
  const [group,field]=key.split('.')
  if(field)result[group][field]=value
  else result[group]=value
 }
 if(!result.dayTypeManualOverride)result.dayType=auto
 result.updatedAt=updatedAt
 return result
}
export function applyNutritionOperation(fields,op){
 validateNutritionOperation(op);validateNutritionPatch(fields,{allowWater:true})
 const next={...fields,...op.patch}
 if(op.waterDelta){next.waterMl=Math.max(0,Math.min(1000000,(fields.waterMl||0)+op.waterDelta))}
 return next
}
export function nutritionOperation(date,patch={},waterDelta=0,onlyIfMissing=false){
 const id=globalThis.crypto?.randomUUID?.()||(()=>{
  const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128
  const s=[...b].map(x=>x.toString(16).padStart(2,'0')).join('')
  return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-')
 })()
 return validateNutritionOperation({id,date,patch,waterDelta,updatedAt:Date.now(),...(onlyIfMissing?{onlyIfMissing:true}:{})})
}
