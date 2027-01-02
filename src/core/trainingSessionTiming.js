// Shared clock boundary for both reminder UI, live continuation eligibility,
// and retroactive automatic workout session grouping + inter-set interval stats.
// Invalid legacy markers are not proof of an expired or continued workout.
import { calendarDayOfInstant, validIsoInstant } from './trainingMetricsMeta.js'

export const SESSION_GAP_MS = 4 * 60 * 60 * 1000
export const DEFAULT_MAX_INTERVAL_MS = 20 * 60 * 1000
const TRIAL_REMINDER_DELAY = SESSION_GAP_MS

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

/**
 * Resolve reliable performance timestamp for a set without fabricating midnight
 * times or treating later backfills as historical workout times.
 */
export function setTimeInfo(set, formatters) {
  if (set?.recordSource === 'backfill' && !validIsoInstant(set?.performedAt)) {
    return { iso: null, ms: null, accuracy: 'unknown', source: 'backfill' }
  }
  if (validIsoInstant(set?.performedAt)) {
    return {
      iso: set.performedAt,
      ms: Date.parse(set.performedAt),
      accuracy: set.timeAccuracy === 'exact' ? 'exact' : 'estimated',
      source: 'performedAt',
    }
  }
  if (validIsoInstant(set?.createdAt)) {
    const createdDay = calendarDayOfInstant(set.createdAt, set.timezone, formatters)
    // Legacy createdAt counts as estimated only if it matches the recorded workout day.
    if (!set.day || createdDay === set.day) {
      return {
        iso: set.createdAt,
        ms: Date.parse(set.createdAt),
        accuracy: 'estimated',
        source: 'createdAt',
      }
    }
  }
  return { iso: null, ms: null, accuracy: 'unknown', source: 'missing' }
}

// Recovery only: timestamps captured during live logging are estimates of
// exercise time, not precise measurements. For old estimated/backfilled
// dates, use the entire recorded local calendar day (including DST).
const recordedDayBounds = new Map()
export function recoveryTimeBounds(set, time, nowMs, timezones = new Map(), formatters = new Map()) {
  if (time.accuracy === 'exact' && time.ms !== null)
    return {earliest:time.ms,latest:time.ms}
  // Validate each timezone once per analysis, not once per set. A scoped
  // cache respects changes to the device timezone between analyses.
  const supplied = set.timezone || ''
  let tz = timezones.get(supplied)
  if (!tz) {
    tz = supplied || Intl.DateTimeFormat().resolvedOptions().timeZone
    try {new Intl.DateTimeFormat('en',{timeZone:tz})} catch {tz=Intl.DateTimeFormat().resolvedOptions().timeZone}
    timezones.set(supplied,tz)
  }
  const cacheKey = JSON.stringify([set.day,tz])
  let bounds=recordedDayBounds.get(cacheKey)
  if (!bounds) {
    const base=Date.parse(set.day+'T00:00:00Z')
    const dayAt=ms=>calendarDayOfInstant(new Date(ms).toISOString(),tz,formatters)
    const first=after=>{
      let lo=base-36*3600000,hi=base+60*3600000
      while(hi-lo>1000) {
        const mid=Math.floor((lo+hi)/2)
        const day=dayAt(mid)
        if (day > set.day || (!after && day===set.day)) hi=mid
        else lo=mid
      }
      return Math.ceil(hi/1000)*1000
    }
    bounds={earliest:first(false),latest:first(true)-1}
    if (recordedDayBounds.size>=1024) recordedDayBounds.clear()
    recordedDayBounds.set(cacheKey,bounds)
  }
  // Explicit performedAt from live logging is a more useful anchor than a
  // historical createdAt. Allow an hour either side as a conservative product
  // approximation, not a measured error bar; old saved timestamps get no such
  // precision. Never place the latest possible training after now.
  const live=time.ms!==null && time.source==='performedAt' && ['live','buddy'].includes(set.recordSource)
  const earliest=live?Math.max(bounds.earliest,time.ms-3600000):bounds.earliest
  const latest=live?Math.min(bounds.latest,time.ms+3600000):bounds.latest
  return {earliest:Math.min(earliest,nowMs),latest:Math.min(latest,nowMs)}
}

function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10
}

function mean(values) {
  if (!values.length) return null
  return Math.round((values.reduce((sum, v) => sum + v, 0) / values.length) * 10) / 10
}

/**
 * Automatically group sets into workout sessions per profile (never mixing buddies).
 * - Preserves 4h gap rule and supports multiple sessions on the same calendar day.
 * - Bridges cross-midnight sessions when consecutive reliable timestamps are <= gapMs.
 * - Respects optional user sessionOverrides ({ [setId]: customSessionId }).
 * - Computes inter-set intervals (raw preserved; anomalies > maxIntervalMs excluded from averages).
 * - First-to-last span is explicitly a "recording span", never claimed to be exact exercise duration.
 */
export function groupTrainingSessions(sets, {
  profileId = '',
  gapMs = SESSION_GAP_MS,
  maxIntervalMs = DEFAULT_MAX_INTERVAL_MS,
  sessionOverrides = null,
} = {}) {
  const byProfile = new Map(), formatters = new Map()
  for (const set of sets || []) {
    if (!set || !set.profileId || !set.day) continue
    if (profileId && set.profileId !== profileId) continue
    if (!byProfile.has(set.profileId)) byProfile.set(set.profileId, [])
    byProfile.get(set.profileId).push({ set, time: setTimeInfo(set, formatters) })
  }

  const sessions = []
  for (const [ownerId, entries] of byProfile) {
    // Separate user-pinned session overrides from automatic chronological clustering.
    const overrideGroups = new Map()
    const autoEntries = []
    for (const entry of entries) {
      const overrideId = sessionOverrides?.[entry.set.id]
      if (typeof overrideId === 'string' && overrideId.trim()) {
        const key = overrideId.trim()
        if (!overrideGroups.has(key)) overrideGroups.set(key, [])
        overrideGroups.get(key).push(entry)
      } else {
        autoEntries.push(entry)
      }
    }

    // Sort timed entries by instant (stable by id); untimed fall back to calendar day + createdAt.
    const timed = autoEntries.filter(e => e.time.ms !== null).sort((a, b) => a.time.ms - b.time.ms || String(a.set.id).localeCompare(String(b.set.id)))
    const untimed = autoEntries.filter(e => e.time.ms === null).sort((a, b) => a.set.day.localeCompare(b.set.day) || String(a.set.createdAt || '').localeCompare(String(b.set.createdAt || '')) || String(a.set.id).localeCompare(String(b.set.id)))

    const groups = []
    for (const entry of timed) {
      const prevGroup = groups[groups.length - 1]
      const prev = prevGroup?.items?.[prevGroup.items.length - 1]
      const withinGap = prev && (entry.time.ms - prev.time.ms <= gapMs)
      if (!prevGroup || !withinGap) {
        groups.push({ id: '', items: [entry], manual: false })
      } else {
        prevGroup.items.push(entry)
      }
    }

    // Group untimed sets by calendar day so they never corrupt real timed spans.
    const untimedByDay = new Map()
    for (const entry of untimed) {
      if (!untimedByDay.has(entry.set.day)) untimedByDay.set(entry.set.day, [])
      untimedByDay.get(entry.set.day).push(entry)
    }
    for (const [day, items] of untimedByDay) {
      // Attach untimed same-day backfill sets to their own session (do not stretch live session span).
      groups.push({ id: `session:${ownerId}:${day}:untimed`, items, manual: false })
    }
    for (const [overrideId, items] of overrideGroups) {
      groups.push({ id: overrideId, items, manual: true })
    }

    // Count per-day automatic session index deterministically.
    const dayCounters = new Map()
    const finalized = groups.map(group => {
      const sorted = [...group.items].sort((a, b) => {
        if (a.time.ms !== null && b.time.ms !== null) return a.time.ms - b.time.ms || String(a.set.id).localeCompare(String(b.set.id))
        if (a.time.ms !== null) return -1
        if (b.time.ms !== null) return 1
        return a.set.day.localeCompare(b.set.day) || String(a.set.id).localeCompare(String(b.set.id))
      })
      const timedItems = sorted.filter(e => e.time.ms !== null)
      const days = [...new Set(sorted.map(e => e.set.day))].sort()
      const primaryDay = days[0]
      const count = (dayCounters.get(primaryDay) || 0) + 1
      dayCounters.set(primaryDay, count)

      const first = timedItems[0] || null
      const last = timedItems[timedItems.length - 1] || null
      const explicitId = sorted.find(e => typeof e.set.sessionId === 'string' && e.set.sessionId.trim())?.set.sessionId
      const stampKey = first ? first.time.iso.replace(/[-:.TZ]/g, '').slice(0, 14) : 'untimed'
      const sessionId = group.id || explicitId || `session:${ownerId}:${primaryDay}:${count}:${stampKey}`

      const intervals = []
      const sameMoveIntervals = []
      const switchMoveIntervals = []
      const moveLastMs = new Map()
      for (let i = 0; i < sorted.length; i += 1) {
        const cur = sorted[i]
        const prev = i > 0 ? sorted[i - 1] : null
        const moveKey = cur.set.movementId || ''
        let intervalSec = null
        let sameMoveIntervalSec = null
        let switchMoveIntervalSec = null
        if (cur.time.ms !== null && prev && prev.time.ms !== null && cur.time.ms >= prev.time.ms) {
          const deltaMs = cur.time.ms - prev.time.ms
          intervalSec = Math.round(deltaMs / 1000)
          const sameMove = prev.set.movementId === cur.set.movementId
          if (sameMove) {
            if (deltaMs <= maxIntervalMs) sameMoveIntervals.push(intervalSec)
          } else {
            switchMoveIntervalSec = intervalSec
            if (deltaMs <= maxIntervalMs) switchMoveIntervals.push(intervalSec)
          }
        }
        if (cur.time.ms !== null && moveKey && moveLastMs.has(moveKey)) {
          const prevMoveMs = moveLastMs.get(moveKey)
          if (cur.time.ms >= prevMoveMs) {
            sameMoveIntervalSec = Math.round((cur.time.ms - prevMoveMs) / 1000)
          }
        }
        if (cur.time.ms !== null && moveKey) moveLastMs.set(moveKey, cur.time.ms)
        intervals.push({
          setId: cur.set.id,
          movementId: moveKey,
          performedAt: cur.time.iso,
          timeAccuracy: cur.time.accuracy,
          intervalSec,
          sameMoveIntervalSec,
          switchMoveIntervalSec,
          excludedAnomaly: intervalSec !== null && intervalSec * 1000 > maxIntervalMs,
        })
      }

      const validIntervals = intervals.map(i => i.intervalSec).filter(v => v !== null && v * 1000 <= maxIntervalMs)
      const spanMinutes = first && last && last.time.ms > first.time.ms
        ? Math.round(((last.time.ms - first.time.ms) / 60000) * 10) / 10
        : timedItems.length >= 2 ? 0 : null
      const timeQuality = timedItems.length === sorted.length && timedItems.length >= 2
        ? 'reliable'
        : timedItems.length > 0
          ? 'partial'
          : 'unknown'

      return {
        sessionId,
        profileId: ownerId,
        day: primaryDay,
        days,
        isCrossMidnight: days.length > 1,
        sessionIndex: count,
        manualOverride: group.manual,
        firstAt: first?.time.iso || null,
        lastAt: last?.time.iso || null,
        spanMinutes,
        spanLabel: spanMinutes !== null ? '记录跨度（估算）' : '无可靠时间',
        timeQuality,
        timezone: sorted.find(e => e.set.timezone)?.set.timezone || '',
        setIds: sorted.map(e => e.set.id),
        setCount: sorted.length,
        workSetCount: sorted.filter(e => e.set.setType === 'work').length,
        warmupSetCount: sorted.filter(e => e.set.setType === 'warmup').length,
        unknownTypeCount: sorted.filter(e => e.set.setType !== 'work' && e.set.setType !== 'warmup').length,
        avgIntervalSec: mean(validIntervals),
        medianIntervalSec: median(validIntervals),
        sameMoveAvgIntervalSec: mean(sameMoveIntervals),
        sameMoveMedianIntervalSec: median(sameMoveIntervals),
        switchMoveAvgIntervalSec: mean(switchMoveIntervals),
        intervals,
        excludedIntervalCount: intervals.filter(i => i.excludedAnomaly).length,
      }
    })
    sessions.push(...finalized)
  }

  return sessions.sort((a, b) => {
    if (a.firstAt && b.firstAt) return b.firstAt.localeCompare(a.firstAt)
    return b.day.localeCompare(a.day) || b.sessionIndex - a.sessionIndex
  })
}

/** Assign or reuse the active sessionId for a brand-new set without mutating history. */
export function assignSetSessionId(existingSets, { profileId, day, performedAt, createdAt, gapMs = SESSION_GAP_MS }) {
  if (!profileId || !day) return ''
  const targetMs = validIsoInstant(performedAt) ? Date.parse(performedAt) : null
  if (targetMs === null) return `session:${profileId}:${day}:backfill`
  let latest = null
  for (const row of existingSets || []) {
    if (row?.profileId !== profileId) continue
    const info = setTimeInfo(row)
    if (info.ms === null || info.ms > targetMs) continue
    if (!latest || info.ms > latest.ms) latest = { ms: info.ms, row }
  }
  if (latest && targetMs - latest.ms <= gapMs) {
    if (typeof latest.row.sessionId === 'string' && latest.row.sessionId.trim()) return latest.row.sessionId.trim()
    const grouped = groupTrainingSessions(existingSets, { profileId, gapMs })
    const match = grouped.find(s => s.setIds.includes(latest.row.id))
    if (match) return match.sessionId
  }
  const stamp = (performedAt || createdAt || new Date(targetMs).toISOString()).replace(/[-:.TZ]/g, '').slice(0, 14)
  return `session:${profileId}:${day}:${stamp}`
}

/** Aggregate high-level workout time statistics (strictly labeled as recording span). */
export function summarizeTrainingTime(sessions, { today = '' } = {}) {
  const list = sessions || []
  const todaySessions = today ? list.filter(s => s.days.includes(today)) : []
  const todayTimed = todaySessions.filter(s => s.firstAt && s.lastAt)
  const reliable = list.filter(s => s.spanMinutes !== null && s.spanMinutes > 0 && s.timeQuality !== 'unknown')
  const totalSpanMinutes = Math.round(reliable.reduce((sum, s) => sum + s.spanMinutes, 0) * 10) / 10
  const cutoff30 = today ? new Date(Date.parse(today + 'T00:00:00Z') - 29 * 86400000).toISOString().slice(0, 10) : ''
  const last30 = cutoff30 ? reliable.filter(s => s.day >= cutoff30 && s.day <= today) : []
  const prevCutoff = today ? new Date(Date.parse(today + 'T00:00:00Z') - 59 * 86400000).toISOString().slice(0, 10) : ''
  const prev30 = prevCutoff && cutoff30 ? reliable.filter(s => s.day >= prevCutoff && s.day < cutoff30) : []

  const todBuckets = { morning: 0, afternoon: 0, evening: 0, night: 0, unknown: 0 }
  const weekdayCounts = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0, '7': 0 }
  const hourFormatters = new Map()
  for (const s of list) {
    const wd = new Date(Date.parse(s.day + 'T00:00:00Z')).getUTCDay()
    weekdayCounts[String(wd === 0 ? 7 : wd)] += 1
    if (!s.firstAt) { todBuckets.unknown += 1; continue }
    let hour = new Date(s.firstAt).getHours()
    try {
      if (s.timezone) {
        if (!hourFormatters.has(s.timezone)) {
          try { hourFormatters.set(s.timezone,new Intl.DateTimeFormat('en-GB', {timeZone:s.timezone,hour:'2-digit',hour12:false})) }
          catch { hourFormatters.set(s.timezone,null) }
        }
        const part = hourFormatters.get(s.timezone)?.formatToParts(new Date(s.firstAt)).find(p => p.type === 'hour')
        if (part) hour = Number(part.value) % 24
      }
    } catch { /* fallback local hour */ }
    if (hour >= 5 && hour < 12) todBuckets.morning += 1
    else if (hour >= 12 && hour < 18) todBuckets.afternoon += 1
    else if (hour >= 18 && hour < 23) todBuckets.evening += 1
    else todBuckets.night += 1
  }

  const avg = arr => arr.length ? Math.round((arr.reduce((sum, s) => sum + s.spanMinutes, 0) / arr.length) * 10) / 10 : null
  return {
    sessionCount: list.length,
    distinctDays: new Set(list.map(s => s.day)).size,
    todayFirstAt: todayTimed.length ? [...todayTimed].sort((a, b) => a.firstAt.localeCompare(b.firstAt))[0].firstAt : null,
    todayLastAt: todayTimed.length ? [...todayTimed].sort((a, b) => b.lastAt.localeCompare(a.lastAt))[0].lastAt : null,
    totalSpanMinutes,
    avgSpanMinutes: avg(reliable),
    reliableSessionCount: reliable.length,
    reliableSessionRatio: list.length ? Math.round((reliable.length / list.length) * 1000) / 1000 : null,
    last30AvgSpanMinutes: avg(last30),
    prev30AvgSpanMinutes: avg(prev30),
    timeOfDayDistribution: todBuckets,
    weekdayDistribution: weekdayCounts,
    spanDisclosure: '基于首末组记组时间估算的记录跨度，不等同于精确运动时长',
  }
}
