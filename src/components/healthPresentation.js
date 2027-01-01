// Plain-language presentation only. The importer, baseline algorithms and export
// formats retain their original fields and values.
import { listDate } from '../core/date.js'

export function healthDateRange(range, today) {
  if (!range?.start || !range?.end) return ''
  const start = listDate(range.start, today)
  return range.start === range.end ? start : `${start} — ${listDate(range.end, today)}`
}

const IMPORT_ERRORS = {
  unsupported_excel: '暂不支持 Excel 文件，请另存为 CSV 后导入。',
  unsupported_zip: '请先解压，再选择 CSV 文件导入。',
  empty: '文件内容为空，请重新选择。',
  unknown: '无法识别文件格式，请选择小米健康导出的 CSV 或 JSON。',
  invalid_json: 'JSON 文件格式有误，请检查后重新导入。',
  unknown_json: '文件中没有可识别的健康记录，请检查后重新导入。',
}

export function healthImportError(parsed) {
  if (parsed?.aborted) return '已取消导入'
  return IMPORT_ERRORS[parsed?.format] || '导入失败，请检查文件后重试。'
}

const CONNECT_HINTS = {
  device_unsupported: '当前设备不能直接读取手机健康数据。',
  os_unsupported: '当前系统版本不支持 Health Connect。',
  not_installed: '未找到 Health Connect，请安装或更新。',
  update_required: '请更新 Health Connect 后再读取。',
  permission_not_granted: '尚未授予读取权限。',
  permission_denied: '未授予读取权限，可通过文件导入。',
  partial_permission_granted: '仅能读取已授权的健康数据。',
  history_permission_denied: '未授权读取历史数据，仅可读取近期记录。',
  background_permission_denied: '未授权后台读取，打开软件时检查新数据。',
  no_source_data: '已连接，但暂未收到健康记录。',
  read_failed: '读取失败，请稍后重试。',
  sync_complete: '已同步可读取的健康数据。',
}

export function healthConnectHint(status) {
  if (status?.requiresApkRebuild) return '当前版本不能直接读取手机健康数据，可通过文件导入。'
  return CONNECT_HINTS[status?.state] || status?.message || ''
}

const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const valueLabel = (kind, value, unit) => {
  if (kind === 'sleep') {
    const minutes = Math.round(value)
    return minutes >= 60 ? `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分` : ''}` : `${minutes} 分钟`
  }
  const suffix = { steps: '步', weight: 'kg', resting_heart_rate: '次/分' }[kind] || unit
  return `${number.format(kind === 'steps' ? Math.round(value) : value)}${suffix ? ' ' + suffix : ''}`
}

const hrvLabel = type => ({
  RMSSD: 'RMSSD',
  SDNN: 'SDNN',
  avg_hrv: '设备平均值',
  hrv_median: '设备中位值',
  vendor_unspecified: '测量方法未说明',
}[type] || type)

// Prefer available recent measurements, otherwise label the original baseline
// for what it actually is. Never coerce null to zero or combine HRV methods.
export function healthReferenceRows(baselines, today) {
  const rows = []
  const add = (key, name, stat, kind) => {
    if (!stat?.samples || !Number.isFinite(stat.avg)) return
    const recent = Number.isFinite(stat.recent7Avg)
    const period = recent ? stat.recentWindow : stat.baselineWindow
    const samples = recent
      ? (stat.series || []).filter(row => row.day >= period.start && row.day <= period.end).length
      : stat.samples
    rows.push({
      key,
      label: (recent ? '近7天' : '参考') + name,
      value: valueLabel(kind, recent ? stat.recent7Avg : stat.avg, stat.unit),
      coverage: `${healthDateRange(period, today)} · ${samples} 天有记录`,
      prior: recent && stat.baselineWindow ? `此前 ${valueLabel(kind, stat.avg, stat.unit)} · ${stat.samples} 天` : '',
      isHrv: kind === 'hrv',
    })
  }
  add('steps', '日均步数', baselines.steps, 'steps')
  add('weight', '平均体重', baselines.weight, 'weight')
  add('sleep', '平均睡眠', baselines.sleep, 'sleep')
  add('rhr', '静息心率', baselines.restingHeartRate, 'resting_heart_rate')
  Object.entries(baselines.hrvByType || {}).forEach(([type, stat]) =>
    add(`hrv:${type}`, `HRV（${hrvLabel(type)}）`, stat, 'hrv'))
  return rows
}
