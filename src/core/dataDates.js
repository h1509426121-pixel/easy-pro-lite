// Calendar dates are local-day keys, not instants. Legacy backups may contain
// non-ISO or impossible days; quarantine from derived displays without changing
// or deleting the original record.
export function isDataDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const instant = new Date(day + 'T00:00:00Z')
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === day
}

export function datedProfileRows(rows, profileId) {
  const valid = [], invalid = []
  for (const row of rows) {
    if (row.profileId !== profileId) continue
    ;(isDataDay(row.day) ? valid : invalid).push(row)
  }
  return { valid, invalid }
}
