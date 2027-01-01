// Presentation-only helpers: no normalizing, merging, recalculating or writing records.
import { equipmentLabel, displayName, compactEquipmentLabel } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, modeLabel, movementName } from '../core/movements.js'
import { loadContextLabel, equipmentContextKey } from '../core/loadContext.js'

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
export function movementListLabels(rows, movements) {
  const entries = rows.map(set => {
    const known = typeof set.movementId === 'string' && Boolean(set.movementId.trim())
    const current = known ? movementName(set.movementId, movements) : '未识别动作'
    const name = ['自定义动作','未命名动作',''].includes(current) ? set.movementName || current : current
    const item = EQUIPMENT_BY_ID[set.equipmentId]
    const stationKey = equipmentContextKey(set)
    const station = item ? displayName(item) : loadContextLabel(set) || (set.equipmentId ? `器械 ${set.equipmentId}` : set.mode === 'body' ? '自重' : '未标器械')
    return { name, set, item, stationKey, station, key: JSON.stringify([stationKey,set.mode,Boolean(set.perSide)]) }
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
    const stationLabel = distinctStation ? [entry.station,entry.item?.displayCode || entry.set.equipmentId].filter(Boolean).join(' ') : entry.station
    const mode = modeDiffers ? entry.set.mode === 'total' ? '总重' : modeLabel(entry.set.mode) : ''
    const side = sideDiffers ? entry.set.perSide ? '每侧次数' : '总次数' : ''
    return { name:entry.name, context:[...new Set([stationLabel,mode,side].filter(Boolean))].join(' · ') }
  })
}
export function strengthBestText(stream) {
  const best=stream.allTimeBest
  if (!best) return '—'
  const weight = stream.mode === 'body' ? '自重' : stream.mode === 'bar' ? '空杆' :
    Number.isFinite(best.weight) ? `${stream.isAssisted ? '助力 ' : ''}${displayNumber(best.weight)} ${stream.unit || 'kg'}${stream.mode === 'plates' ? '/侧' : stream.mode === 'dumbbell' ? '/只' : ''}` : '重量未填'
  return `${weight} × ${displayNumber(best.reps)} ${stream.perSide ? '次/侧' :'次'}`
}
