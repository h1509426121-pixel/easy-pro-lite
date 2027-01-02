import {STORE_KEY} from './store.js'
import {CLOUD_KEY} from './cloudSync.js'
import {GUEST_ORIGIN_KEY} from './guestAdoption.js'
import {FRIEND_PRODUCT_STAGE1_ENABLED} from './friendTrialPhase.js'
// Backward-compatible product alias for main's fresh-install gate. This is NOT
// the transport isolation flag exported by friendTrialConfig.js.
export const FRIEND_TRIAL_ENABLED=FRIEND_PRODUCT_STAGE1_ENABLED
export const TRIAL_GUEST_KEY='easy-pro-stage1-guest'
export const TRIAL_ADOPTION_KEY='easy-pro-stage1-adoption'
export const TRIAL_INTENT_KEY='easy-pro-stage1-registration-intent'
export const TRIAL_ARCHIVE_KEY='easy-pro-stage1-local-archive'
export function markTrialGuest(storage,doc){
 const id=doc?.profiles?.[0]?.id,origin=JSON.parse(storage.getItem(GUEST_ORIGIN_KEY)||'null')
 // Called only by the app's proven fresh-install branch, after writing the
 // new profile. Never relabel an old room, record-bearing/archive document,
 // or already-marked profile if another caller misuses this helper.
 const blankPlan=doc?.plans?.length===1&&doc.plans[0].profileId===id&&doc.plans[0].source==='blank'&&
     Object.values(doc.plans[0].days||{}).every(day=>day?.isFreeDay===true&&Array.isArray(day.moves)&&day.moves.length===0)
 const hasData=['sets','activities','sports','bodyStats','movements','correctionBackups'].some(key=>!Array.isArray(doc?.[key])||doc[key].length>0)
 if(!id||origin?.format!=='easy-pro-lite-v3-never-shared'||origin.profileId!==id||doc.profiles.length!==1||
    doc.profiles[0].gymMode!=='generic'||doc.profiles[0].planSetupEligible!==true||doc.profiles[0].gymMap||
    !blankPlan||hasData||Object.keys(doc._tombstones||{}).length||
    storage.getItem(STORE_KEY)!==JSON.stringify(doc)||storage.getItem(CLOUD_KEY)!==null||storage.getItem(TRIAL_GUEST_KEY)!==null)
  throw Error('本机记录已保存，暂不能创建可恢复账号。')
 storage.setItem(TRIAL_GUEST_KEY,id)
 if(storage.getItem(TRIAL_GUEST_KEY)!==id)throw Error('无法保存本机训练状态。')
}
export function isTrialGuest(storage){
 try{
  const id=storage.getItem(TRIAL_GUEST_KEY)
  if(!id)return false
  const doc=JSON.parse(storage.getItem(STORE_KEY)||'null'),cloud=JSON.parse(storage.getItem(CLOUD_KEY)||'null'),origin=JSON.parse(storage.getItem(GUEST_ORIGIN_KEY)||'null')
  return Boolean(id&&origin?.profileId===id&&doc?.profiles?.length===1&&doc.profiles[0].id===id&&!cloud?.roomKey)
 }catch{return false}
}
function read(storage,key,needOwner=false){
 try { const j=JSON.parse(storage.getItem(key)||'null')
  return j&&j.profileId===storage.getItem(TRIAL_GUEST_KEY)&&(!needOwner||typeof j.ownerId==='string')?j:null
 }catch{return null}
}
const write=(storage,key,journal)=>{const raw=JSON.stringify(journal);storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw Error('账号状态无法保存，请重试。')}
export const trialAdoption=storage=>read(storage,TRIAL_ADOPTION_KEY,true)
export const setTrialAdoption=(storage,journal)=>write(storage,TRIAL_ADOPTION_KEY,journal)
export const trialRegistrationIntent=storage=>read(storage,TRIAL_INTENT_KEY)
export const recordTrialRegistrationIntent=(storage,accountName)=>write(storage,TRIAL_INTENT_KEY,{profileId:storage.getItem(TRIAL_GUEST_KEY),accountName})
export const trialArchive=storage=>read(storage,TRIAL_ARCHIVE_KEY,true)
export function recordTrialArchive(storage,account){
 if(!isTrialGuest(storage)||typeof account?.accountName!=='string'||typeof account?.userId!=='string')throw Error('本机档案无法核对。')
 write(storage,TRIAL_ARCHIVE_KEY,{profileId:storage.getItem(TRIAL_GUEST_KEY),accountName:account.accountName,ownerId:account.userId})
}

export function hasTrialGuestContent(storage){
 try{
   if(!isTrialGuest(storage))return false
   const d=JSON.parse(storage.getItem(STORE_KEY))
   return ['sets','activities','sports','bodyStats','movements','correctionBackups'].some(k=>d[k]?.length>0)
      ||d.plans?.some(p=>p.source!=='blank')
      ||Boolean(d.profiles[0].gymMap?.stations?.length)
 }catch{return false}
}
