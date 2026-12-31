// Unified body data reader merging:
// 1. Easy Pro manual entries (document.bodyStats)
// 2. Imported Xiaomi body scale CSV / JSON (healthStore body_comp & weight records)
// 3. Future Health Connect / authorized sources
// Strictly separates skeletal muscle mass, total muscle mass, and lean body mass,
// excludes anomalous weights (e.g. 0kg), keeps ALL same-day weigh-ins raw,
// and picks a transparent representative daily value for trends.

import { isAnomalyRecord } from './healthDataSchema.js'

const conditionScore = (r) => {
  if (r.measureCondition === '晨起空腹') return 5
  if (r.measureCondition === '饭前') return 4
  if (r.dataSource === 'manual' || r.source === 'manual') return 3
  if (r.measureCondition === '训练前') return 2
  return 1
}

/** Merge manual bodyStats + private healthStore body/weight records for one profile. */
export function buildUnifiedBodyMeasurements({ documentBodyStats = [], healthRecords = [], profileId, today = '' }) {
  const all = []
  // 1) Easy Pro manual entries (strictly filtered to profileId)
  for (const b of documentBodyStats || []) {
    if (!b || b.profileId !== profileId || !b.day) continue
    if (today && b.day > today) continue
    const anomaly = Number.isFinite(b.weight) && (b.weight <= 0 || b.weight < 20 || b.weight > 300)
    all.push({
      id: b.id,
      profileId,
      day: b.day,
      weight: Number.isFinite(b.weight) ? b.weight : null,
      bodyFat: Number.isFinite(b.bodyFat) ? b.bodyFat : null,
      skeletalMuscle: Number.isFinite(b.skeletalMuscle) ? b.skeletalMuscle : null,
      muscleMass: null,
      leanMass: Number.isFinite(b.leanMass) ? b.leanMass : null,
      fatMass: Number.isFinite(b.fatMass) ? b.fatMass : null,
      boneMass: null,
      bodyWater: Number.isFinite(b.bodyWater) ? b.bodyWater : null,
      bodyWaterMass: null,
      bmr: Number.isFinite(b.bmr) ? b.bmr : null,
      visceralFat: Number.isFinite(b.visceralFat) ? b.visceralFat : null,
      bmi: null,
      proteinRate: null,
      bodyAge: null,
      bodyScore: null,
      bodyType: null,
      height: Number.isFinite(b.height) ? b.height : null,
      chest: Number.isFinite(b.chest) ? b.chest : null,
      waist: Number.isFinite(b.waist) ? b.waist : null,
      hips: Number.isFinite(b.hips) ? b.hips : null,
      arm: Number.isFinite(b.arm) ? b.arm : null,
      thigh: Number.isFinite(b.thigh) ? b.thigh : null,
      calf: Number.isFinite(b.calf) ? b.calf : null,
      neck: Number.isFinite(b.neck) ? b.neck : null,
      measureCondition: b.measureCondition || '',
      measureDevice: b.measureDevice || 'manual',
      measuredAt: b.measuredAt || b.updatedAt || null,
      dataSource: b.dataSource || 'manual',
      source: 'manual',
      anomaly,
    })
  }

  // 2) Imported healthStore body_comp & weight records (strictly filtered to profileId)
  for (const r of healthRecords || []) {
    if (!r || r.profileId !== profileId || !r.day) continue
    if (today && r.day > today) continue
    if (r.kind !== 'weight' && r.kind !== 'body_comp') continue
    const anomaly = isAnomalyRecord(r) || (Number.isFinite(r.normalizedValue) && (r.normalizedValue <= 0 || r.normalizedValue < 20 || r.normalizedValue > 300))
    const m = r.meta || {}
    const weight = r.kind === 'weight'
      ? (Number.isFinite(r.normalizedValue) ? r.normalizedValue : null)
      : (Number.isFinite(m.weightKg) ? m.weightKg : (Number.isFinite(r.normalizedValue) ? r.normalizedValue : null))
    all.push({
      id: r.id,
      profileId,
      day: r.day,
      weight,
      bodyFat: Number.isFinite(m.bodyFatRate) ? m.bodyFatRate : null,
      skeletalMuscle: Number.isFinite(m.skeletalMuscleKg) ? m.skeletalMuscleKg : null,
      muscleMass: Number.isFinite(m.muscleMassKg) ? m.muscleMassKg : null,
      leanMass: Number.isFinite(m.leanBodyMassKg) ? m.leanBodyMassKg : null,
      fatMass: Number.isFinite(m.fatMassKg) ? m.fatMassKg : null,
      boneMass: Number.isFinite(m.boneMassKg) ? m.boneMassKg : null,
      bodyWater: Number.isFinite(m.bodyWaterRate) ? m.bodyWaterRate : null,
      bodyWaterMass: Number.isFinite(m.bodyWaterMassKg) ? m.bodyWaterMassKg : null,
      bmr: Number.isFinite(m.bmr) ? m.bmr : null,
      visceralFat: Number.isFinite(m.visceralFat) ? m.visceralFat : null,
      bmi: Number.isFinite(m.bmi) ? m.bmi : null,
      proteinRate: Number.isFinite(m.proteinRate) ? m.proteinRate : null,
      bodyAge: Number.isFinite(m.bodyAge) ? m.bodyAge : null,
      bodyScore: Number.isFinite(m.bodyScore) ? m.bodyScore : null,
      bodyType: m.bodyType || null,
      segmentalFat: m.segmentalFat ?? null,
      segmentalMuscle: m.segmentalMuscle ?? null,
      limbBalance: m.limbBalance ?? null,
      trunkComposition: m.trunkComposition ?? null,
      height: null,
      chest: null,
      waist: null,
      hips: null,
      arm: null,
      thigh: null,
      calf: null,
      neck: null,
      measureCondition: r.measureCondition || '',
      measureDevice: r.sourceDeviceModel || r.sourceDeviceId || r.source,
      measuredAt: r.startTime || r.importedAt || null,
      dataSource: r.source,
      source: r.source,
      anomaly,
    })
  }

  // Deduplicate exact same source+day+timestamp+weight rows if both body_comp and weight arrived from same rich Mi scale row.
  const deduped = []
  const seenRich = new Set()
  for (const row of all.sort((a, b) => (b.dataSource === 'mi_scale') - (a.dataSource === 'mi_scale'))) {
    const key = `${row.day}:${row.measuredAt || ''}:${row.weight ?? ''}:${row.source}`
    if (seenRich.has(key)) continue
    seenRich.add(key)
    deduped.push(row)
  }

  // Pick one daily representative row for trend calculations (preserving ALL raw rows!).
  const byDay = new Map()
  for (const row of deduped) {
    if (row.anomaly) continue
    if (!byDay.has(row.day)) byDay.set(row.day, [])
    byDay.get(row.day).push(row)
  }
  const dailyRepresentatives = [...byDay.entries()].map(([day, rows]) => {
    rows.sort((a, b) => conditionScore(b) - conditionScore(a) || String(a.measuredAt || '').localeCompare(String(b.measuredAt || '')))
    const best = { ...rows[0] }
    // Merge complementary non-conflicting manual fields (e.g. height/waist) onto representative view without altering raw rows.
    for (const r of rows.slice(1)) {
      for (const f of ['height', 'chest', 'waist', 'hips', 'arm', 'thigh', 'calf', 'neck']) {
        if (best[f] === null && r[f] !== null) best[f] = r[f]
      }
      for (const f of ['bodyFat', 'skeletalMuscle', 'muscleMass', 'leanMass', 'fatMass', 'boneMass', 'bodyWater', 'bmr', 'visceralFat', 'bmi']) {
        if (best[f] === null && r[f] !== null && r.measureDevice === best.measureDevice) best[f] = r[f]
      }
    }
    return { ...best, day, sameDayCount: rows.length }
  }).sort((a, b) => a.day.localeCompare(b.day))

  // Build segmented device trends (warns when switching devices!).
  const devices = [...new Set(dailyRepresentatives.map(r => r.measureDevice))]
  const perDevice = {}
  for (const dev of devices) {
    perDevice[dev] = dailyRepresentatives.filter(r => r.measureDevice === dev)
  }

  return {
    allRaw: deduped.sort((a, b) => a.day.localeCompare(b.day)),
    dailyRepresentatives,
    anomalyCount: deduped.filter(r => r.anomaly).length,
    devices,
    deviceSwitched: devices.length > 1,
    perDevice,
    selectionPolicy: '优先选用晨起空腹/饭前标准记录，其次手动记录；同一天多次称重全部保留原始记录；跨设备不直接混算体脂趋势。',
  }
}
