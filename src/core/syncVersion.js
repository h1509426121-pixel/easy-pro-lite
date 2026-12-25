// Shared clock-version parsing for cloud sync and complete backup validation.
export const ISO_STAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|([+-])(\d{2}):?(\d{2}))$/

// PostgreSQL timestamptz 以微秒保存；Date.parse 则只保留毫秒。将整秒与微秒分开
// 比较，可保持 4 位年份全范围的整数精度，也无需依赖较新 WebView 的 BigInt。
export function parsedStamp(value) {
  const match = typeof value === 'string' && ISO_STAMP_PATTERN.exec(value)
  if (!match) return null
  const [, y, m, d, h, min, sec, fraction = '', , sign, tzH = '0', tzM = '0'] = match
  const [year, month, day, hour, minute, second, offsetHour, offsetMinute] = [y, m, d, h, min, sec, tzH, tzM].map(Number)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (!year || month < 1 || month > 12 || day < 1 || day > days[month - 1]
    || hour > 24 || minute > 59 || second > 60 || offsetHour > 15 || offsetMinute > 59
    || (hour === 24 && (minute || second || /[1-9]/.test(fraction)))) return null

  const offset = (offsetHour * 60 + offsetMinute) * (sign === '-' ? -1 : 1)
  let seconds = Date.parse(`${y}-${m}-${d}T00:00:00Z`) / 1000 + hour * 3600 + minute * 60 + second - offset * 60
  if (!Number.isSafeInteger(seconds)) return null
  let micros = Number(fraction.slice(0, 6).padEnd(6, '0'))
  // 额外的精度按 PostgreSQL 的微秒舍入（正好半微秒时取偶数），不是截断。
  const remainder = fraction.slice(6)
  if (remainder && (remainder[0] > '5' || (remainder[0] === '5' && (/[1-9]/.test(remainder.slice(1)) || micros % 2)))) micros++
  if (micros === 1000000) { seconds++; micros = 0 }
  return { seconds, micros }
}

export const isIsoStamp = (value) => parsedStamp(value) !== null
