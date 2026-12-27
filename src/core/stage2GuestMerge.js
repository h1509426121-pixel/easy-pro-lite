import {TRAINING_ARRAYS,validateDocument} from './schema.js'
import {validatePersonalGymMap} from './personalGymMap.js'
const canon=x=>Array.isArray(x)?'['+x.map(canon).join(',')+']':x&&typeof x==='object'?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canon(x[k])).join(',')+'}':JSON.stringify(x)
const copy=x=>JSON.parse(JSON.stringify(x))
const fail=()=>{throw Error('本机与账号记录存在冲突，暂未合并，两个原件都保留。')}
const owned=new Set(['sets','activities','sports','bodyStats','plans'])
/** Merge only validated owner-remapped projection into a verified owner's
 * current account document. Preserve existing rows, tombstones and active plan;
 * append unique guest rows. Conflicting stable IDs are not silently rewritten. */
export function mergeVerifiedGuestDocuments({target,guest,scope}){
 if(!scope?.ownerId||scope.ownerId!==scope.profileId||validateDocument(target)||validateDocument(guest)||!TRAINING_ARRAYS.every(k=>Array.isArray(target[k])&&Array.isArray(guest[k]))||target.profiles.length!==1||guest.profiles.length!==1||target.profiles[0].id!==scope.ownerId||guest.profiles[0].id!==scope.ownerId)fail()
 const next=copy(target)
 const guestMap=guest.profiles[0].gymMap,targetMap=target.profiles[0].gymMap
 if(guestMap!==undefined){
  if(guest.profiles[0].gymMode!=='generic'||!validatePersonalGymMap(guestMap))fail()
  if(targetMap!==undefined&&!validatePersonalGymMap(targetMap))fail()
  // Keep the account's map when it already has stations. The guest map
  // remains byte-for-byte in the local archive. Only empty generic maps
  // can receive the source without losing anything.
  if(target.profiles[0].gymMode==='generic'&&(!targetMap||!targetMap.stations.length)&&guestMap.stations.length)next.profiles[0].gymMap=copy(guestMap)
 }
 for(const field of ['movements','sets','activities','sports','bodyStats','plans']){
  const existing=new Map(next[field].map(r=>[r.id,r]))
  if(existing.size!==next[field].length)fail()
  for(const row of guest[field]){
   if(!row?.id||(owned.has(field)&&row.profileId!==scope.profileId)||target._tombstones?.[row.id])fail()
   const value=copy(row)
   // Existing account's active plan never changes. Imported plans are retained
   // as selectable inactive plans, with planSlotId references already remapped.
   if(field==='plans'){
    const referenced=guest.sets.some(s=>typeof s.planSlotId==='string'&&s.planSlotId.includes(value.id))||guest.plans.some(p=>p.previousSchemeId===value.id)
    if(value.source==='blank'&&!referenced)continue
    value.active=false
   }
   const prior=existing.get(value.id)
   if(prior){if(canon(prior)!==canon(value))fail();continue}
   next[field].push(value);existing.set(value.id,value)
  }
 }
 if(guest.correctionBackups.length)fail()
 if(validateDocument(next))fail()
 return next
}
