// Presentation-only helpers: no normalizing, merging, recalculating or writing records.
import { equipmentLabel, displayName, compactEquipmentLabel } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, describeSet, modeLabel, movementName } from '../core/movements.js'
import { loadContextLabel, equipmentContextKey } from '../core/loadContext.js'
import { orderedSetOrdinals } from '../core/setReference.js'
import { groupTrainingSessions, setTimeInfo } from '../core/trainingSessionTiming.js'
import { normalizeWeightUnit } from '../core/trainingMetricsMeta.js'
import { growthKey, movementHistoryGroups } from '../core/growth.js'

export const displayNumber = value => Number.isFinite(value) ? String(Number(value.toPrecision(12))) : '—'
export function dayRangeText(min,max) {
  return min === max ? `${min} 天` : `${min}–${max} 天`
}
export function movementContextText(set, { source = false, compact = false } = {}) {
  const station = EQUIPMENT_BY_ID[set.equipmentId] ? (compact ? compactEquipmentLabel(EQUIPMENT_BY_ID[set.equipmentId], Object.values(EQUIPMENT_BY_ID)) : equipmentLabel(EQUIPMENT_BY_ID[set.equipmentId]))
    : loadContextLabel(set) || (set.equipmentId ? `器械 ${set.equipmentId}` : set.mode === 'body' ? '自重' : '未区分器械')
  const mode = set.mode === 'total' ? '总重' : modeLabel(set.mode)
  const provenance = source && (set.recordSource === 'backfill' ? '补录' : set.recordSource === 'live' ? '现场记录' : '')
  return [...new Set([station, mode, set.perSide ? '每侧次数' : '', provenance].filter(Boolean))].join(' · ')
}
/** Ordinary data lists contain only an action name. When the same name
 * denotes multiple independent comparison contexts, add only the minimal
 * distinguishing label; the full location, provenance and load description
 * remain in the chart/edit detail. No record identities are changed. */
export function movementListLabels(rows, movements, { distinguishUnit = false } = {}) {
  const entries = rows.map(set => {
    const known = typeof set.movementId === 'string' && Boolean(set.movementId.trim())
    const current = known ? movementName(set.movementId, movements) : '未识别动作'
    const name = ['自定义动作','未命名动作',''].includes(current) ? set.movementName || current : current
    const item = EQUIPMENT_BY_ID[set.equipmentId]
    const stationKey = equipmentContextKey(set)
    const station = item ? displayName(item) : loadContextLabel(set) || (set.equipmentId ? `器械 ${set.equipmentId}` : set.mode === 'body' ? '自重' : '未标器械')
    const unit = recordWeightUnit(set)
    const contextKey = JSON.stringify([stationKey,set.mode,Boolean(set.perSide)])
    return { name, set, item, stationKey, station, unit, contextKey, key: distinguishUnit ? JSON.stringify([contextKey,unit]) : contextKey }
  })
  const groups = new Map()
  entries.forEach(entry => {
    if (!groups.has(entry.name)) groups.set(entry.name, [])
    groups.get(entry.name).push(entry)
  })
  return entries.map(entry => {
    const group = groups.get(entry.name)
    if (new Set(group.map(x=>x.key)).size <= 1) return { name:entry.name, context:'' }
    const sameLabel = group.filter(x=>x.station === entry.station)
    const sameStation = group.filter(x=>x.stationKey === entry.stationKey)
    const distinctStation = new Set(sameLabel.map(x=>x.stationKey)).size > 1
    const modeDiffers = new Set(sameStation.map(x=>x.set.mode)).size > 1
    const sameMode = sameStation.filter(x=>x.set.mode === entry.set.mode)
    const sideDiffers = new Set(sameMode.map(x=>Boolean(x.set.perSide))).size > 1
    const sameSide = sameMode.filter(x=>Boolean(x.set.perSide)===Boolean(entry.set.perSide))
    const unitDiffers = distinguishUnit && new Set(sameSide.map(x=>x.unit)).size > 1
    const onlyUnit = unitDiffers && new Set(group.map(x=>x.contextKey)).size === 1
    const stationLabel = onlyUnit ? '' : distinctStation ? [entry.station,entry.item?.displayCode || entry.set.equipmentId].filter(Boolean).join(' ') : entry.station
    const mode = modeDiffers ? entry.set.mode === 'total' ? '总重' : modeLabel(entry.set.mode) : ''
    const side = sideDiffers ? entry.set.perSide ? '每侧次数' : '总次数' : ''
    return { name:entry.name, context:[...new Set([stationLabel,mode,side,unitDiffers ? rawWeightUnitLabel(entry.unit) : ''].filter(Boolean))].join(' · ') }
  })
}
export function strengthBestText(stream) {
  const best=stream.allTimeBest
  if (!best) return '—'
  const weight = stream.mode === 'body' ? '自重' : stream.mode === 'bar' ? '空杆' :
    Number.isFinite(best.weight) ? `${stream.isAssisted ? '助力 ' : ''}${displayNumber(best.weight)} ${rawWeightUnitLabel(stream.unit)}${stream.mode === 'plates' ? '/侧' : stream.mode === 'dumbbell' ? '/只' : ''}` : '重量未填'
  return `${weight} × ${displayNumber(best.reps)} ${stream.perSide ? '次/侧' :'次'}`
}

/** Display runs only: keep the existing chronological row order and ordinals.
 * Split on every intervening action/context and on inferred or explicit
 * session boundaries; do not reinterpret, deduplicate or modify stored sets. */
export function historyRecordRuns(sets, { sessionOverrides } = {}) {
  const sessionBySet = new Map()
  groupTrainingSessions(sets, {sessionOverrides}).forEach((session, index) => {
    session.setIds.forEach(id => sessionBySet.set(id, index))
  })
  const runs = []
  for (const row of orderedSetOrdinals(sets)) {
    const { set } = row
    const key = JSON.stringify([
      set.profileId, set.day, set.movementId ? canonicalMovementId(set.movementId) : set.id,
      equipmentContextKey(set), set.gymId || '', set.mode, Boolean(set.perSide),
      normalizeWeightUnit(set.weightUnit) || 'kg', sessionBySet.get(set.id),
      set.sessionId || '',
      // No timestamp and no explicit/corrected session membership is not enough
      // evidence to combine two independently saved historical records.
      setTimeInfo(set).ms === null && !sessionOverrides?.[set.id] && !set.sessionId ? set.id : '',
    ])
    const previous = runs.at(-1)
    if (previous?.key === key) previous.rows.push(row)
    else runs.push({ key, rows: [row] })
  }
  return runs
}

/** History values display the original recorded unit; no load conversion. */
export function historySetText(set) {
  const unit = normalizeWeightUnit(set.weightUnit)
  const label = unit === 'jin' ? '斤' : unit
  const result = describeSet(set, { missingAsDash: true })
  return label && label !== 'kg' ? result.replace(' kg', ' ' + label) : result
}

/** Legacy records without an explicit unit were entered in kg. */
export const recordWeightUnit = set => normalizeWeightUnit(set?.weightUnit) || 'kg'
export const rawWeightUnitLabel = unit => unit === 'jin' ? '斤' : unit || 'kg'

/** Present all raw-unit streams using the existing history representative selector.
 * This does not modify the records or recent-growth/strength algorithms. */
export function trendHistoryGroups(rows, profileId, today) {
  const units = new Map()
  for (const row of rows) {
    const unit = recordWeightUnit(row)
    if (!units.has(unit)) units.set(unit, [])
    units.get(unit).push(row)
  }
  return [...units.values()].flatMap(unitRows => movementHistoryGroups(unitRows, profileId, today))
    .sort((a,b)=>b.day.localeCompare(a.day))
}

export const trendRowsForUnit = (rows,set) => rows.filter(row => recordWeightUnit(row) === recordWeightUnit(set))

// Recovery comparisons must not combine raw-weight streams after the user
// changes gyms or verifies a different bar/resistance/plate convention.
// Keep the general DataPage/GrowthList grouping untouched.
export function recoveryContextKey(set) {
  const snap=set?.loadSnapshot
  return JSON.stringify([growthKey(set),set.gymId||'',snap ? [
    snap.equipmentCategory,snap.manufacturer,snap.model,snap.barWeightKg,snap.baseWeightKg,
    snap.startingResistanceKg,snap.weightUnit,snap.isPerSide,!!snap.isAssisted,!!snap.loadVerified,snap.loadContextVersion
  ] : null])
}
export function recoveryTrendGroups(rows,profileId,today) {
  const buckets=new Map()
  for (const row of rows) {
    if(row.deleted)continue
    const key=recoveryContextKey(row)
    if(!buckets.has(key))buckets.set(key,[])
    buckets.get(key).push(row)
  }
  return [...buckets.values()].flatMap(group=>movementHistoryGroups(group,profileId,today)).sort((a,b)=>b.day.localeCompare(a.day))
}
export function recoveryTrendRows(rows,set) {
  const key=recoveryContextKey(set)
  return rows.filter(row=>!row.deleted&&recoveryContextKey(row)===key)
}
export function recoveryMovementLabels(rows,movements) {
  const labels=movementListLabels(rows,movements,{distinguishUnit:true})
  const groups=new Map()
  labels.forEach((entry,i)=>{
    const key=JSON.stringify([entry.name,entry.context])
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(i)
  })
  for(const indexes of groups.values()){
    if(indexes.length<2)continue
    const conditions=indexes.map(i=>{
      const s=rows[i].loadSnapshot
      if(!s)return '规格未记录'
      return [
        Number.isFinite(s.barWeightKg)?'杆重 '+displayNumber(s.barWeightKg)+' kg':'',
        Number.isFinite(s.baseWeightKg)?'基础 '+displayNumber(s.baseWeightKg)+' kg':'',
        Number.isFinite(s.startingResistanceKg)?'起始阻力 '+displayNumber(s.startingResistanceKg)+' kg':'',
        s.model||'',typeof s.isPerSide==='boolean'?(s.isPerSide?'每侧挂片':'总挂片'):'',
        !s.loadVerified?'规格未核实':''
      ].filter(Boolean).join(' · ')||'器械规格'
    })
    indexes.forEach((i,j)=>{
      const detail=conditions[j]+(conditions.filter(v=>v===conditions[j]).length>1?' · 条件 '+(j+1):'')
      labels[i]={...labels[i],conditionLabel:detail,context:[labels[i].context,detail].filter(Boolean).join(' · ')}
    })
  }
  return labels
}
