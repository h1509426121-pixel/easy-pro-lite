// 本机日期一律用「本地日历日」字符串（YYYY-MM-DD），不做时区换算。

export const DAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

export function localDate(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

export function addDays(iso, offset) {
  const [y, m, d] = iso.split('-').map(Number)
  return localDate(new Date(y, m - 1, d + offset))
}

/** 周一 = 1 … 周日 = 7 */
export function weekdayNumber(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  const jsDay = new Date(y, m - 1, d).getDay()
  return jsDay === 0 ? 7 : jsDay
}

export function weekStart(iso) {
  return addDays(iso, -(weekdayNumber(iso) - 1))
}

export function weekDates(iso) {
  const start = weekStart(iso)
  return Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((w) => [w, addDays(start, w - 1)]))
}

/** 周历已有七个日号；同月只显示月份，跨月/跨年补齐必要上下文。 */
export function weekMonthLabel(week) {
  const [startYear, startMonth] = week[1].split('-').map(Number)
  const [endYear, endMonth] = week[7].split('-').map(Number)
  if (startYear !== endYear) return `${startYear}年${startMonth}月 / ${endYear}年${endMonth}月`
  return startMonth === endMonth ? `${startMonth}月` : `${startMonth}月 / ${endMonth}月`
}

export function shortDate(iso) {
  if (typeof iso !== 'string') return ''
  const [, m, d] = iso.split('-').map(Number)
  return `${m}月${d}日`
}

/** 带年份的中文日期。 */
export function fullDate(iso) {
  if (typeof iso !== 'string') return ''
  const [y, m, d] = iso.split('-').map(Number)
  return `${y}年${m}月${d}日`
}

/** 列表里的日期：今年的不带年份，跨年的补上——只写「12月15日」分不清是哪一年，一整列都写年份又太长。 */
export function listDate(iso, today = localDate()) {
  return typeof iso === 'string' && iso.slice(0, 4) === today.slice(0, 4) ? shortDate(iso) : fullDate(iso)
}

export const isoNow = () => new Date().toISOString()

/**
 * 跨夜：系统今天已经变了，且当前停留的正是旧的系统今天（说明不是在补录历史日期），才跟着换到新的一天；
 * 用户正在翻看别的日期时一律不动。
 */
export function rolloverDay(previousToday, currentDay, nowToday) {
  return nowToday !== previousToday && currentDay === previousToday ? nowToday : currentDay
}
