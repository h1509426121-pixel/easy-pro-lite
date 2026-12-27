// Shared clock boundary for both reminder UI and actual continuation eligibility.
// Invalid legacy markers are not proof of an expired or continued workout.
const TRIAL_REMINDER_DELAY = 4 * 60 * 60 * 1000
export const validSessionTimestamp = value => Number.isSafeInteger(value) && value > 0
function sessionAge(active, now) {
  if (!active) return null
  const last = Object.hasOwn(active, 'lastActivityAt') ? active.lastActivityAt : active.startedAt
  if (!validSessionTimestamp(last) || !validSessionTimestamp(now) || now < last ||
      (Object.hasOwn(active, 'startedAt') && (!validSessionTimestamp(active.startedAt) || active.startedAt > last))) return null
  return now - last
}
export function trialSessionExpired(active, now = Date.now()) {
  const age = sessionAge(active, now)
  return age !== null && age > TRIAL_REMINDER_DELAY
}
export function trialSessionFresh(active, now = Date.now()) {
  const age = sessionAge(active, now)
  return age !== null && age <= TRIAL_REMINDER_DELAY
}
