import {scopeKey,validateNutritionPatch,NUTRITION_SCHEMA} from './nutritionSchema.js'
import {validCalendarDay} from './schema.js'
const FORMAT='easy-pro-nutrition-backup-v1'
async function checksum(data){
 if(!globalThis.crypto?.subtle)throw Error('本机缺少安全校验能力')
 const raw=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data)))
 return [...new Uint8Array(raw)].map(b=>b.toString(16).padStart(2,'0')).join('')
}
export async function exportNutritionBackup(store,scope){
 const rows=(await store.list(scope)).map(({date,fields,updatedAt})=>({date,fields,updatedAt}))
 const body={format:FORMAT,version:NUTRITION_SCHEMA,scope:scopeKey(scope),rows}
 return JSON.stringify({...body,checksum:await checksum(body)},null,2)
}
export async function parseNutritionBackup(text,scope){
 if(typeof text!=='string'||text.length>8*1024*1024)throw Error('营养备份文件过大')
 let p;try{p=JSON.parse(text)}catch{throw Error('不是有效的 JSON 文件')}
 if(p?.format!==FORMAT||p.version!==NUTRITION_SCHEMA||p.scope!==scopeKey(scope)||!Array.isArray(p.rows)||p.rows.length>10000)throw Error('不是当前档案的营养备份')
 const body={format:p.format,version:p.version,scope:p.scope,rows:p.rows}
 if(p.checksum!==await checksum(body))throw Error('营养备份校验失败')
 const dates=new Set()
 for(const row of p.rows){
  if(!validCalendarDay(row?.date)||dates.has(row.date)||!Number.isSafeInteger(row.updatedAt)||row.updatedAt<0||
    Object.keys(row).some(k=>!['date','fields','updatedAt'].includes(k)))throw Error('营养备份记录无法核对')
  validateNutritionPatch(row.fields,{allowWater:true});dates.add(row.date)
 }
 return {rows:p.rows,count:p.rows.length}
}
