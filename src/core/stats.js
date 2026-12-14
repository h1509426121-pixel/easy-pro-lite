// 坚持度统计：天数 = 当天有力量组或其它运动记录；组数 = 全部记录组（含重量待补）。

import { weekDates, weekStart } from './date.js'

const daysOf = (document, profileId) => {
  const days = new Set()
  for (const set of document.sets) if (set.profileId === profileId && set.day) days.add(set.day)
  for (const sport of document.sports) if (sport.profileId === profileId && sport.day) days.add(sport.day)
  return days
}

export function weekStats(document, profileId, todayIso) {
  const dates = new Set(Object.values(weekDates(todayIso)))
  const sets = document.sets.filter((set) => set.profileId === profileId && dates.has(set.day))
  const sports = document.sports.filter((sport) => sport.profileId === profileId && dates.has(sport.day))
  const days = new Set([...sets.map((s) => s.day), ...sports.map((s) => s.day)])
  return { days: days.size, sets: sets.length, sports: sports.length }
}

export function totalStats(document, profileId) {
  const sets = document.sets.filter((set) => set.profileId === profileId)
  const sports = document.sports.filter((sport) => sport.profileId === profileId)
  const days = daysOf(document, profileId)
  const weeks = new Set([...days].map(weekStart))
  return { weeks: weeks.size, days: days.size, sets: sets.length, sports: sports.length }
}

/** 历史页：按日期倒序的每日记录。 */
export function historyDays(document, profileId) {
  const byDay = new Map()
  const push = (day, key, row) => {
    if (!day) return
    if (!byDay.has(day)) byDay.set(day, { day, sets: [], sports: [] })
    byDay.get(day)[key].push(row)
  }
  for (const set of document.sets) if (set.profileId === profileId) push(set.day, 'sets', set)
  for (const sport of document.sports) if (sport.profileId === profileId) push(sport.day, 'sports', sport)
  return [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day))
}
