// Shared clock boundary for both reminder UI and actual continuation eligibility.
// Invalid legacy markers are not proof of an expired or continued workout.
const TRIAL_REMINDER_DELAY = 4 * 60 * 60 * 1000
export const validSessionTimestamp = value => Number.isSafeInteger(value) && value > 0
export function trialSessionExpired(active, now = Date.now()) {
  if (!active) return false
  const last = Object.hasOwn(active, 'lastActivityAt') ? active.lastActivityAt : active.startedAt
  return validSessionTimestamp(last) && validSessionTimestamp(now) &&
    (!Object.hasOwn(active, 'startedAt') || (validSessionTimestamp(active.startedAt) && active.startedAt <= last)) &&
    now - last > TRIAL_REMINDER_DELAY
}
