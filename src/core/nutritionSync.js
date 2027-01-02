import {validateNutritionRow} from './nutritionSchema.js'
const cursor=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n
export const NUTRITION_SYNC_AVAILABLE=import.meta.env?.VITE_EASY_NUTRITION_SYNC_V1==='true'
export function createNutritionSync({store,scope,api,isActive=()=>true}){
 let running=null
 const valid=()=>Boolean(scope.ownerId&&isActive()&&api?.localIdentity?.()===scope.ownerId)
 const check=async()=>valid()&&(await store.metadata(scope)).enabled&&valid()
 const owned=r=>r?.owner_id===scope.ownerId&&r.profile_id===scope.profileId
 async function execute(){
  if(!await check())return 'disabled'
  // Push immutable pending operations first: after a lost ACK, retry the same
  // receipt before pulling a row which might already contain that delta.
  for(const op of await store.pending(scope)){
   if(!await check())return 'disabled'
   const ack=await api.pushNutrition(op,scope.ownerId)
   if(!await check())return 'disabled'
   if(!owned(ack)||ack.operation_id!==op.id||ack.row?.date!==op.date)throw Error('营养同步回执无法核对')
   validateNutritionRow(ack.row)
   const meta=await store.metadata(scope)
   if(!await check())return 'disabled'
   await store.acceptRemote(scope,[ack.row],meta.cursor,[op.id])
  }
  for(let pages=0;pages<100;pages++){
   if(!await check())return 'disabled'
   const meta=await store.metadata(scope),p=await api.pullNutrition(meta.cursor,scope.ownerId)
   if(!await check())return 'disabled'
   if(!owned(p)||!cursor(p.next)||BigInt(p.next)<BigInt(meta.cursor)||!Array.isArray(p.rows)||p.rows.length>100)throw Error('营养同步响应无法核对')
   const seen=new Set()
   for(const row of p.rows){validateNutritionRow(row);if(seen.has(row.date)||BigInt(row.revision)>BigInt(p.next))throw Error('营养同步游标异常');seen.add(row.date)}
   if(!await check())return 'disabled'
   await store.acceptRemote(scope,p.rows,p.next)
   if(!p.more)return 'synced'
   if(p.next===meta.cursor)throw Error('营养同步游标未前进')
  }
  return 'pending'
 }
 return {run(){if(!running)running=execute().finally(()=>{running=null});return running}}
}
