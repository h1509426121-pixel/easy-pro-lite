// One user-facing next step. This is a prediction of the app's heuristic,
// conditional on no intervening exercise, not a physiological clearance.
import { localDate } from './date.js'
const H=3600000
const unknown=()=>({kind:'unknown',text:'暂时估不出试练时间'})
const dayLabel=(date,now)=>{
  const today=localDate(now), target=localDate(date)
  const next=new Date(now);next.setDate(next.getDate()+1)
  const two=new Date(now);two.setDate(two.getDate()+2)
  return target===today?'今天':target===localDate(next)?'明天':target===localDate(two)?'后天':`${date.getMonth()+1}月${date.getDate()}日`
}
const periodLabel=date=>date.getHours()<6?'凌晨':date.getHours()<12?'上午':date.getHours()<18?'下午':'晚上'
export function recoveryTrial(item,{nowMs,isIll=false,hasCues=false}={}) {
  if (isIll) return {kind:'ill',text:'今天优先休息，身体好转后再练'}
  if (item.pause) return {kind:'pause',text:'局部不适明显，暂避高强度动作；持续或加重请就医'}
  if (item.cautious) return {kind:'caution',text:'先休息，局部不适缓解后再热身评估'}
  if (!item.trialSupported) return unknown()
  if (item.state==='ready') return {kind:'now',text:hasCues?'今天先轻量热身，按体感决定':'今天可以轻量试一试'}
  const {earliestMs,latestMs}=item.forecast||{}
  if (!Number.isFinite(earliestMs)||!Number.isFinite(latestMs)||latestMs<=nowMs) return unknown()
  // When earlier and later estimates disagree by half a day or more, avoid
  // giving a misleading appointment. Otherwise choose the later broad period.
  if (latestMs-earliestMs>12*H) return unknown()
  const later=new Date(latestMs),now=new Date(nowMs)
  return {kind:'later',text:dayLabel(later,now)+periodLabel(later)+'热身试一试',earliestMs,latestMs}
}
