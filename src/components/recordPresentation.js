// Presentation-only helpers: no normalizing, merging, recalculating or writing records.
import { equipmentLabel } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, modeLabel } from '../core/movements.js'
import { loadContextLabel } from '../core/loadContext.js'

export const displayNumber = value => Number.isFinite(value) ? String(Number(value.toPrecision(12))) : '—'
export function dayRangeText(min,max) {
  return min === max ? `${min} 天` : `${min}–${max} 天`
}
export function movementContextText(set, { source = false } = {}) {
  const station = EQUIPMENT_BY_ID[set.equipmentId] ? equipmentLabel(EQUIPMENT_BY_ID[set.equipmentId])
    : loadContextLabel(set) || (set.equipmentId ? `器械 ${set.equipmentId}` : set.mode === 'body' ? '自重' : '未区分器械')
  const mode = set.mode === 'total' ? '总重' : modeLabel(set.mode)
  const provenance = source && (set.recordSource === 'backfill' ? '补录' : set.recordSource === 'live' ? '现场记录' : '')
  return [...new Set([station, mode, set.perSide ? '每侧次数' : '', provenance].filter(Boolean))].join(' · ')
}
export function strengthBestText(stream) {
  const best=stream.allTimeBest
  if (!best) return '—'
  const weight = stream.mode === 'body' ? '自重' : stream.mode === 'bar' ? '空杆' :
    Number.isFinite(best.weight) ? `${stream.isAssisted ? '助力 ' : ''}${displayNumber(best.weight)} ${stream.unit || 'kg'}${stream.mode === 'plates' ? '/侧' : stream.mode === 'dumbbell' ? '/只' : ''}` : '重量未填'
  return `${weight} × ${displayNumber(best.reps)} ${stream.perSide ? '次/侧' :'次'}`
}
