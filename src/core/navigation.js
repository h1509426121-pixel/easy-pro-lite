// The sole physical swipe-track index model. Keep DOM panels in this order;
// the centered main tab covers both training panels, not a separate screen.
import { activeScheme } from './plans.js'

export const SCREEN = Object.freeze({ MAP: 0, TODAY: 1, WEEK: 2, DATA: 3 })
export const TAB_SCREEN = Object.freeze({ map: SCREEN.MAP, training: SCREEN.TODAY, data: SCREEN.DATA })
export const SCREEN_TAB = Object.freeze(['map','training','training','data'])
export const trainingTabProgress = position => Math.max(0,Math.min(1,position-SCREEN.TODAY))
export const isTrainingScreen = page => page===SCREEN.TODAY||page===SCREEN.WEEK
const setupIntents = new Set(['choose','template','custom'])

// Only a profile explicitly initialized by the new guest flow qualifies.
// Recovered/older profiles, configured plans' intentional rest days, and
// generic profiles without this proof never show first-time plan setup.
export function eligiblePlanSetup(document, profile) {
  if (profile?.planSetupEligible!==true || profile.gymMode!=='generic') return false
  const plan=activeScheme(document,profile.id)
  const days=Object.values(plan?.days??{})
  return plan?.source==='blank' && days.length===7 &&
    days.every(day=>day?.isFreeDay===true&&Array.isArray(day.moves)&&day.moves.length===0)
}
export function showInitialPlanSetup(document,profile) {
  // A logged group is not a configured weekly plan. Keep the plan choice
  // available while free training, until the user actually applies a plan.
  return eligiblePlanSetup(document,profile)
}
export function initialTrainingScreen(document,profile,intent) {
  return setupIntents.has(intent)&&eligiblePlanSetup(document,profile)?SCREEN.WEEK:SCREEN.TODAY
}
