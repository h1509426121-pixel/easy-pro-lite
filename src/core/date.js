// 本机日期一律用「本地日历日」字符串（YYYY-MM-DD），不做时区换算。

export const DAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

export function localDate(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const last = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
  return y >= 1000 && m >= 1 && m <= 12 && d >= 1 && d <= last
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

export function shortDate(iso) {
  if (typeof iso !== 'string') return ''
  const [, m, d] = iso.split('-').map(Number)
  return `${m}月${d}日`
}

export const isoNow = () => new Date().toISOString()
