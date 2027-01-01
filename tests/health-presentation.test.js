import { describe, expect, it } from 'vitest'
import { buildHealthBaselines, makeHealthRecord } from '../src/core/healthDataSchema.js'
import { healthConnectHint, healthDateRange, healthImportError, healthReferenceRows } from '../src/components/healthPresentation.js'

const today = '2026-12-29'
const record = (kind, day, normalizedValue, metricType = '') => makeHealthRecord({
  profileId: 'synthetic',
  source: 'manual',
  sourceRecordId: kind + day + metricType,
  kind,
  day,
  metricType,
  normalizedValue,
  normalizedUnit: { steps:'steps', sleep:'min', weight:'kg', hrv:'ms' }[kind],
})

describe('简洁健康数据呈现', () => {
  it('没有记录就不显示对应指标或虚构零值', () => {
    const stats = buildHealthBaselines([], { profileId:'synthetic', today })
    expect(healthReferenceRows(stats,today)).toEqual([])
  })
  it('近7天日均步数使用真实的近7天汇总，另保留此前参考值及采样日数', () => {
    const stats = buildHealthBaselines([
      record('steps','2026-12-20',5000),
      record('steps','2026-12-28',6200),
      record('steps','2026-12-29',6300),
      record('weight','2026-12-29',72.5),
    ], { profileId:'synthetic', today })
    const result = healthReferenceRows(stats,today)
    expect(result).toHaveLength(2)
    expect(result[0]).toMatchObject({ label:'近7天日均步数', value:'6,250 步', coverage:'12月23日 — 12月29日 · 2 天有记录', prior:'此前 5,000 步 · 1 天' })
    expect(result[1]).toMatchObject({ label:'近7天平均体重', value:'72.5 kg', prior:'' })
  })
  it('只有此前参考数据时不冒称近7天，睡眠以小时分钟显示', () => {
    const stats = buildHealthBaselines([record('sleep','2026-12-20',432)], { profileId:'synthetic', today })
    expect(healthReferenceRows(stats,today)).toMatchObject([{ label:'参考平均睡眠', value:'7 小时 12 分', prior:'' }])
  })
  it('不同 HRV 测量方法分别显示，不被普通数据或缺失值混合', () => {
    const stats = buildHealthBaselines([
      record('hrv','2026-12-28',50,'RMSSD'),
      record('hrv','2026-12-28',80,'SDNN'),
      record('hrv','2026-12-29',60,'RMSSD'),
      record('hrv','2026-12-28',65,'avg_hrv'),
    ], { profileId:'synthetic', today })
    expect(healthReferenceRows(stats,today)).toMatchObject([
      { label:'近7天HRV（RMSSD）', value:'55 ms', isHrv:true },
      { label:'近7天HRV（SDNN）', value:'80 ms', isHrv:true },
      { label:'近7天HRV（设备平均值）', value:'65 ms', isHrv:true },
    ])
  })
  it('单日不重复日期，跨年保留必要的年份', () => {
    expect(healthDateRange({ start:'2026-12-29',end:'2026-12-29' },today)).toBe('12月29日')
    expect(healthDateRange({ start:'2025-12-31',end:'2026-01-01' },today)).toBe('2025年12月31日 — 1月1日')
  })
  it('导入格式异常给出下一步，不输出原始程序错误', () => {
    expect(healthImportError({ format:'unsupported_excel',message:'binary parser error'})).toBe('暂不支持 Excel 文件，请另存为 CSV 后导入。')
    expect(healthImportError({ format:'unknown_json',message:'records / sleepRecords' })).not.toMatch(/records/)
    expect(healthImportError({ aborted:true })).toBe('已取消导入')
    expect(healthConnectHint({ requiresApkRebuild:true,message:'signature APK' })).toBe('当前版本不能直接读取手机健康数据，可通过文件导入。')
  })
})
