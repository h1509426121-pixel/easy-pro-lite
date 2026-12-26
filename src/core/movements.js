// 动作归一化：preset:* / equipment:eq-XX / custom:* 的解析、别名与默认计重方式。
// 别名规则：某台器械唯一对应一个预设动作时，equipment:eq-XX 归一化为该 preset:*，
// 使「从周计划点动作」与「从地图点器械」进入时，历史与完成状态口径一致。

import { GROUPS } from '../data/catalog.js'
import equipmentData from '../data/equipment.json'
import presetsData from '../data/presets.json'

export const EQUIPMENT = equipmentData.equipment
export const EQUIPMENT_BY_ID = Object.fromEntries(EQUIPMENT.map((item) => [item.id, item]))
export const FLOORPLAN_VIEWBOX = equipmentData.viewBox // 旧备份与地图核对工具兼容
export const isTrainingStation = id => Boolean(EQUIPMENT_BY_ID[id]) && !GROUPS['收纳'].includes(EQUIPMENT_BY_ID[id].displayCode) && !EQUIPMENT.some(item => item.parentId === id)

export const PRESETS = presetsData.presets
// Extra ordinary-gym movements have their own immutable preset IDs. Do not
// map these by name onto a legacy physical station or change its identity.
export const GENERIC_PRESETS = presetsData.genericPresets || []
export const PRESET_BY_ID = Object.fromEntries([...PRESETS, ...GENERIC_PRESETS].map((preset) => [preset.id, preset]))
export const PRESET_ID_BY_NAME = Object.fromEntries(PRESETS.map((preset) => [preset.name, preset.id]))

export const WEIGHT_TYPES = presetsData.weightTypes
export const SPORT_PRESETS = presetsData.sportPresets
export const MODE_ORDER = ['total', 'plates', 'dumbbell', 'assisted', 'bar', 'body']
export const WEIGHTED_MODES = new Set(['total', 'plates', 'dumbbell', 'assisted'])

/** 某台器械可做的动作（preset:* 列表）；actionName 命中预设名时排在最前。 */
export function equipmentMoves(equipmentId) {
  const item = EQUIPMENT_BY_ID[equipmentId]
  if (!item) return []
  const ids = []
  const byName = item.actionName ? PRESET_ID_BY_NAME[item.actionName] : ''
  if (byName) ids.push(byName)
  for (const slug of item.suggestedMoves || []) {
    const id = `preset:${slug}`
    if (PRESET_BY_ID[id] && !ids.includes(id)) ids.push(id)
  }
  // Parent cards include every child station, without changing the original order.
  for (const child of EQUIPMENT) {
    if (child.parentId !== equipmentId) continue
    for (const id of equipmentMoves(child.id)) if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

// Historical equipment identities must survive adding or removing supported movements.
const ALIAS = {
  "equipment:eq-08": "preset:chest-supported-row",
  "equipment:eq-07": "preset:machine-curl",
  "equipment:eq-10": "preset:machine-chest-press",
  "equipment:eq-10b": "preset:chest-supported-row",
  "equipment:eq-42": "preset:chest-supported-row",
  "equipment:eq-44": "preset:lower-chest-fly",
  "equipment:eq-43": "preset:machine-chest-press",
  "equipment:eq-03b": "preset:seated-cable-row",
  "equipment:eq-03a-1": "preset:lat-pulldown",
  "equipment:eq-03a-2": "preset:lat-pulldown",
  "equipment:eq-13": "preset:chest-supported-row",
  "equipment:eq-17": "preset:machine-chest-press",
  "equipment:eq-22": "preset:lat-pulldown",
  "equipment:eq-23": "preset:lat-pulldown",
  "equipment:eq-26": "preset:leg-press",
  "equipment:eq-27": "preset:seated-cable-row",
  "equipment:eq-01": "preset:lat-pulldown",
  "equipment:eq-04": "preset:machine-lateral-raise",
  "equipment:eq-06": "preset:machine-lateral-raise",
  "equipment:eq-35": "preset:pec-deck-fly",
  "equipment:eq-34": "preset:machine-chest-press",
  "equipment:eq-29": "preset:bench-press",
  "equipment:eq-28": "preset:bench-press",
  "equipment:eq-36": "preset:machine-curl",
  "equipment:eq-33a": "preset:dumbbell-bench-press"
}

// 已核对：旧「何 · 力量」方案引用的原自定义农夫行走，现由正式预设承接。
const LEGACY_CUSTOM_ALIASES = { 'custom:fcbc77a5-b618-4b25-9ace-e3378a5c0b6c': 'preset:farmers-walk' }
const legacy = new Map()
export function bindLegacyMovements(movements) {
  legacy.clear()
  const matched = movements.filter(m => m.name === '悬垂举腿' && m.id.startsWith('custom:'))
  if (matched.length === 1) legacy.set(matched[0].id, 'preset:hanging-leg-raise')
}

/** Only legacy mapped documents retain the old name-based compatibility.
 * A name is not a movement identity for independent or mixed generic users. */
export function bindDocumentLegacyMovements(document) {
  const profiles = Array.isArray(document?.profiles) ? document.profiles : []
  const oldMapped = profiles.length > 0 && profiles.every(profile => profile?.gymMode !== 'generic')
  bindLegacyMovements(oldMapped && Array.isArray(document?.movements) ? document.movements : [])
}

/** equipment:eq-XX → preset:*（唯一对应时），其余原样返回。 */
export const equipmentAlias = (movementId) => ALIAS[movementId] || ''
export const canonicalMovementId = (movementId) => (typeof movementId === 'string' ? legacy.get(movementId) || LEGACY_CUSTOM_ALIASES[movementId] || ALIAS[movementId] || movementId : movementId)

export function movementName(movementId, customMovements = []) {
  if (typeof movementId !== 'string' || !movementId) return ''
  if (movementId.startsWith('preset:')) return PRESET_BY_ID[movementId]?.name || '未命名动作'
  if (movementId.startsWith('equipment:')) {
    const item = EQUIPMENT_BY_ID[movementId.slice(10)]
    return item?.actionName || item?.name || '未命名动作'
  }
  if (movementId.startsWith('custom:')) {
    return customMovements.find((m) => m.id === movementId)?.name || PRESET_BY_ID[canonicalMovementId(movementId)]?.name || '自定义动作'
  }
  return '未命名动作'
}

export const isDistance = id => Boolean(PRESET_BY_ID[canonicalMovementId(id)]?.distance)
export const isTimed = (movementId) => Boolean(PRESET_BY_ID[canonicalMovementId(movementId)]?.timed)
export const isPerSide = (movementId) => Boolean(PRESET_BY_ID[canonicalMovementId(movementId)]?.perSide)

/** 预设自带计重方式 > 器械标注 > 总重量。 */
export function defaultMode(movementId, equipmentId = '') {
  const preset = PRESET_BY_ID[canonicalMovementId(movementId)]
  const item = EQUIPMENT_BY_ID[equipmentId]
  const override = item?.movementModes?.[canonicalMovementId(movementId)]
  if (override) return override
  if (preset?.mode) return preset.mode
  if (item?.weightMode) return item.weightMode
  return 'total'
}

export const isWeightedMode = (mode) => WEIGHTED_MODES.has(mode)
export const modeLabel = (mode) => WEIGHT_TYPES[mode]?.name || mode
export const weightFieldLabel = (mode) => WEIGHT_TYPES[mode]?.field || ''
export const weightIncrement = (mode) => WEIGHT_TYPES[mode]?.increment || 2.5

/** 从地图点器械进入时应当记录的动作；多动作器械由调用方先让用户选。 */
export function movementForEquipment(equipmentId, chosenMovementId = '') {
  if (chosenMovementId) return chosenMovementId
  const moves = equipmentMoves(equipmentId)
  if (moves.length) return moves[0]
  return `equipment:${equipmentId}`
}

/** 只有器械自身动作、没有对应预设的动作（用于周计划动作选择器）；收纳设施不算动作。 */
export function equipmentOnlyMovements() {
  const storage = new Set(GROUPS['收纳'] || [])
  return EQUIPMENT.filter((item) => !storage.has(item.displayCode) && equipmentMoves(item.id).length === 0).map((item) => ({
    id: `equipment:${item.id}`,
    name: item.actionName || item.name,
  }))
}

/** 一组记录的展示文本，如「40 kg × 12 次」「空杆 × 12 次」「自重 × 45 秒」。 */
export function describeSet(set) {
  const timed = isTimed(set.movementId)
  const parts = []
  if (set.mode === 'bar') parts.push('空杆')
  else if (set.mode === 'body') parts.push('自重')
  else if (Number.isFinite(set.weight)) {
    const unit = set.mode === 'plates' ? ' kg/侧' : set.mode === 'dumbbell' ? ' kg/只' : ' kg'
    parts.push(`${set.mode === 'assisted' ? '助力 ' : ''}${set.weight}${unit}`)
  } else parts.push('重量未填')
  if (Number.isInteger(set.reps)) parts.push(isDistance(set.movementId) ? set.reps + " 米" : timed ? `${set.reps} 秒` : set.perSide ? `每侧 ${set.reps} 次` : `${set.reps} 次`)
  else parts.push(isDistance(set.movementId) ? "距离未填" : timed ? '时长未填' : '次数未填')
  return parts.join(' × ')
}

/** 周计划动作选择器的全部可选项。 */
export function movementOptions(customMovements = [], { gymMode } = {}) {
  return [
    ...(gymMode === 'generic' ? [...PRESETS, ...GENERIC_PRESETS] : PRESETS).map((preset) => ({ id: preset.id, name: preset.name })),
    ...(gymMode === 'generic' ? [] : equipmentOnlyMovements()),
    ...customMovements.filter(m => canonicalMovementId(m.id) === m.id).map((m) => ({ id: m.id, name: m.name })),
  ]
}
