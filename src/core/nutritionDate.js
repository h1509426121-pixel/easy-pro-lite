import {localDate} from './date.js'
import {dayDecisionProjection} from './dayPlanState.js'
import {isCountablePlanSet} from './plans.js'
/** Nutrition only: local calendar arithmetic, never reinterpret training/health records. */
export function getLogicalDate(now=new Date(),cutoffHour=4){
 if(!Number.isInteger(cutoffHour)||cutoffHour<0||cutoffHour>23||!Number.isFinite(now.getTime()))throw Error('日期无法核对')
 const date=new Date(now.getTime())
 if(date.getHours()<cutoffHour)date.setDate(date.getDate()-1)
 return localDate(date)
}
export function resolveDayType(document,device,profileId,date){
 if(document.sets?.some(s=>s.profileId===profileId&&s.day===date&&isCountablePlanSet(s))||
 document.sports?.some(s=>s.profileId===profileId&&s.day===date))return 'training'
 const {plan,skippedForDay}=dayDecisionProjection({...document,sets:document.sets||[],plans:document.plans||[]},device||{},profileId,date)
 return !plan.day.isFreeDay&&plan.moves.some(m=>!skippedForDay[m.move.id]&&m.target>0)?'training':'rest'
}
