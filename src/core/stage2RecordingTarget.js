import { buddyDisplayLabel } from './buddyDisplay.js'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export function recordingTargets(service, profiles) {
 const actor=service?.account?.userId
 // Do not change the original pair/shared/old local identity experience.
 if(!service?.stage2Buddy||!service.enabled||service.protectedPair||service.blocked||service.bindingRequired||service.offlineOwner||
  !UUID.test(actor||'')||!Array.isArray(profiles)||profiles.length!==1||profiles[0]?.id!==actor)return []
 const seen=new Set([actor]), rows=[{id:actor,label:'自己',own:true}]
 for(const peer of service.partners??[]){
  if(!service.stage2Cap||!service.recordClient||peer?.allow!==true||peer?.allowForMe!==true||!UUID.test(peer.id||'')||seen.has(peer.id))continue
  seen.add(peer.id);rows.push({id:peer.id,label:buddyDisplayLabel(peer,service.partners),own:false})
 }
 return rows
}
export function resolveRecordingTarget(service,profiles,selection) {
 const rows=recordingTargets(service,profiles)
 if(!rows.length)return null
 return (selection?.actor===rows[0].id&&rows.find(row=>row.id===selection.target))||rows[0]
}
