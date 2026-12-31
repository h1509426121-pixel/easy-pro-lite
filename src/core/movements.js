// 动作归一化：preset:* / equipment:eq-XX / custom:* 的解析、别名与默认计重方式。
// 别名规则：某台器械唯一对应一个预设动作时，equipment:eq-XX 归一化为该 preset:*，
// 使「从周计划点动作」与「从地图点器械」进入时，历史与完成状态口径一致。

import { GROUPS } from '../data/catalog.js'
import equipmentData from '../data/equipment.json'
import presetsData from '../data/presets.json'

export const EQUIPMENT = equipmentData.equipment
export const EQUIPMENT_BY_ID = Object.fromEntries(EQUIPMENT.map((item) => [item.id, item]))
export const isTrainingStation = id => Boolean(EQUIPMENT_BY_ID[id]) && !GROUPS['收纳'].includes(EQUIPMENT_BY_ID[id].displayCode) && !EQUIPMENT.some(item => item.parentId === id)

export const PRESETS = presetsData.presets
// Extra ordinary-gym movements have their own immutable preset IDs. Only the
// five reviewed Stage 1 aliases may join a legacy movement identity.
export const GENERIC_PRESETS = presetsData.genericPresets || []
export const TRAINING_PRESETS = presetsData.trainingPresets || []
export const PRESET_BY_ID = Object.fromEntries([...PRESETS, ...GENERIC_PRESETS, ...TRAINING_PRESETS].map((preset) => [preset.id, preset]))
export const FRIEND_TRIAL_CATALOG = import.meta.env?.VITE_EASY_FRIEND_TRIAL_STAGE1 === 'true'
const FRIEND_RELEASE_CATALOG = import.meta.env?.VITE_EASY_FRIEND_RELEASE === 'true'
const independentGeneric = document => Array.isArray(document?.profiles) && document.profiles.length === 1 &&
  typeof document.profiles[0]?.id === 'string' && document.profiles[0].id.trim() !== '' && document.profiles[0].gymMode === 'generic'
let boundReleaseCatalog = false
/** Explicit document readers never inherit another owner's scope. The active
 * StoreProvider binds its document before rendering any ordinary selectors. */
export function unifiedMovementCatalogEnabled(document) {
  return FRIEND_TRIAL_CATALOG || (FRIEND_RELEASE_CATALOG && (document && typeof document === 'object' ? independentGeneric(document) : boundReleaseCatalog))
}
export const PRESET_ID_BY_NAME = Object.fromEntries(PRESETS.map((preset) => [preset.name, preset.id]))

export const WEIGHT_TYPES = presetsData.weightTypes
export const SPORT_PRESETS = presetsData.sportPresets
export const MODE_ORDER = ['total', 'plates', 'dumbbell', 'assisted', 'bar', 'body']
export const WEIGHTED_MODES = new Set(['total', 'plates', 'dumbbell', 'assisted'])

/** 某台器械可做的动作（preset:* 列表）；actionName 命中预设名时排在最前。 */
export function equipmentMoves(equipmentId, document) {
  const item = EQUIPMENT_BY_ID[equipmentId]
  if (!item) return []
  const ids = []
  const byName = (unifiedMovementCatalogEnabled(document) && TRIAL_ALIASES['equipment:' + item.id]) || (item.actionName ? PRESET_ID_BY_NAME[item.actionName] : '')
  if (byName) ids.push(byName)
  for (const slug of item.suggestedMoves || []) {
    const id = `preset:${slug}`
    if (PRESET_BY_ID[id] && !ids.includes(id)) ids.push(id)
  }
  // Parent cards include every child station, without changing the original order.
  for (const child of EQUIPMENT) {
    if (child.parentId !== equipmentId) continue
    for (const id of equipmentMoves(child.id, document)) if (!ids.includes(id)) ids.push(id)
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
  // Historical raw ID only: future eq-35 records use movementForEquipment below.
  "equipment:eq-35": "preset:pec-deck-fly",
  "equipment:eq-34": "preset:machine-chest-press",
  "equipment:eq-29": "preset:bench-press",
  "equipment:eq-28": "preset:bench-press",
  "equipment:eq-36": "preset:machine-curl",
  "equipment:eq-33a": "preset:dumbbell-bench-press"
}

// Only exact, user-confirmed pairs; no name-based matching or raw-record rewrite.
// Keep production semantics entirely unchanged unless the trial build is enabled.
const TRIAL_ALIASES = {
  'equipment:eq-11': 'preset:machine-shoulder-press',
  'equipment:eq-41': 'preset:lying-leg-curl',
  'equipment:eq-12': 'preset:machine-calf-raise',
  'equipment:eq-16': 'preset:machine-hip-thrust',
  'equipment:eq-37': 'preset:hack-squat',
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
  boundReleaseCatalog = independentGeneric(document)
  const profiles = Array.isArray(document?.profiles) ? document.profiles : []
  const oldMapped = profiles.length > 0 && profiles.every(profile => profile?.gymMode !== 'generic')
  bindLegacyMovements(oldMapped && Array.isArray(document?.movements) ? document.movements : [])
}

/** equipment:eq-XX → preset:*（唯一对应时），其余原样返回。 */
export const equipmentAlias = (movementId, document) => ALIAS[movementId] || (unifiedMovementCatalogEnabled(document) ? TRIAL_ALIASES[movementId] : '') || ''
/** Personal-map records are already a generic-only schema. Validate their
 * approved movement identity independent of whichever account is mounted. */
export const personalGymMovementIdentity = movementId => ALIAS[movementId] || TRIAL_ALIASES[movementId] || LEGACY_CUSTOM_ALIASES[movementId] || movementId
// Keep the old exact custom alias and the uniquely reviewed name alias, but
// never inherit a name alias from an unrelated document being evaluated.
const documentLegacyAlias = (movementId, document) => {
  if (!movementId.startsWith('custom:')) return ''
  if (!Array.isArray(document?.profiles) || !Array.isArray(document?.movements)) return legacy.get(movementId)
  const oldMapped = document.profiles.length > 0 && document.profiles.every(p => p?.gymMode !== 'generic')
  if (!oldMapped) return ''
  const matched = document.movements.filter(m => m?.name === '悬垂举腿' && typeof m.id === 'string' && m.id.startsWith('custom:'))
  return matched.length === 1 && matched[0].id === movementId ? 'preset:hanging-leg-raise' : ''
}
export const canonicalMovementId = (movementId, document) => (typeof movementId === 'string' ? documentLegacyAlias(movementId, document) || LEGACY_CUSTOM_ALIASES[movementId] || equipmentAlias(movementId, document) || movementId : movementId)

export function movementName(movementId, customMovements = []) {
  if (typeof movementId !== 'string' || !movementId) return ''
  if (movementId.startsWith('preset:')) return PRESET_BY_ID[movementId]?.name || '未命名动作'
  if (movementId.startsWith('equipment:')) {
    // This raw historic movement predates the station correction. Do not rename it.
    if (movementId === 'equipment:eq-35') return '挂片夹胸机'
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
  // The shared action is not a shared load scale. For the five exact mapped
  // stations prefer the existing physical weight mode to the generic preset.
  if (unifiedMovementCatalogEnabled() && item?.weightMode && TRIAL_ALIASES['equipment:' + equipmentId] === canonicalMovementId(movementId)) return item.weightMode
  // Unmerged equipment-only movements still have their original definitions
  // when selected without a map; their equipment context is not assigned here.
  if (unifiedMovementCatalogEnabled() && !equipmentId && typeof movementId === 'string' && movementId.startsWith('equipment:') && !equipmentAlias(movementId)) {
    const original = EQUIPMENT_BY_ID[movementId.slice(10)]
    if (original?.weightMode) return original.weightMode
  }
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
export function equipmentOnlyMovements(document) {
  const storage = new Set(GROUPS['收纳'] || [])
  return EQUIPMENT.filter((item) => !storage.has(item.displayCode) && equipmentMoves(item.id, document).length === 0).map((item) => ({
    id: `equipment:${item.id}`,
    name: item.actionName || item.name,
  }))
}

/** 仅展示重量及计重方式，不把不同计重方式换算成同一重量。 */
export function describeSetWeight(set, { explicitTotal = false, missingAsDash = false } = {}) {
  if (set.mode === 'bar') return '空杆'
  if (set.mode === 'body') return '自重'
  if (!Number.isFinite(set.weight)) return missingAsDash ? '—' : '重量未填'
  const unit = set.mode === 'plates' ? ' kg/侧' : set.mode === 'dumbbell' ? ' kg/只' : explicitTotal && set.mode === 'total' ? ' kg 总重' : ' kg'
  return `${set.mode === 'assisted' ? '助力 ' : ''}${set.weight}${unit}`
}

/** 一组记录的展示文本，如「40 kg × 12 次」「空杆 × 12 次」「自重 × 45 秒」。 */
export function describeSet(set, options) {
  const timed = isTimed(set.movementId)
  const parts = [describeSetWeight(set, options)]
  if (Number.isInteger(set.reps)) parts.push(isDistance(set.movementId) ? set.reps + " 米" : timed ? `${set.reps} 秒` : set.perSide ? `每侧 ${set.reps} 次` : `${set.reps} 次`)
  else parts.push(options?.missingAsDash ? '—' : isDistance(set.movementId) ? "距离未填" : timed ? '时长未填' : '次数未填')
  return parts.join(' × ')
}

/** 周计划动作选择器的全部可选项。 */
export function movementOptions(customMovements = [], { gymMode, document } = {}) {
  const unified = unifiedMovementCatalogEnabled(document)
  return [
    ...((unified || gymMode === 'generic') ? [...PRESETS, ...GENERIC_PRESETS] : PRESETS).map((preset) => ({ id: preset.id, name: preset.name })),
    ...(unified || gymMode !== 'generic' ? equipmentOnlyMovements(document) : []),
    ...customMovements.filter(m => canonicalMovementId(m.id, document) === m.id).map((m) => ({ id: m.id, name: m.name })),
  ]
}

// Logical identity for discovery and new plan choices only. Never use this
// projection to re-key a historical set, choose its owner or compare loads.
export const trainingMovementKey = (id, document) => Object.hasOwn(TRIAL_ALIASES, id) ? TRIAL_ALIASES[id] : canonicalMovementId(id, document)
const originalTrainingIds = new Map(Object.entries(TRIAL_ALIASES).map(([raw, key]) => [key, raw]))
// Station-only entries never carry an assumed physical location.
const standaloneTrainingMovements = equipmentOnlyMovements().filter(({ id }) => !Object.hasOwn(TRIAL_ALIASES, id))
const standaloneTrainingIds = new Set(standaloneTrainingMovements.map(({ id }) => id))
/** Both the ordinary training and weekly-plan pickers use the same catalogue.
 * Legacy documents keep emitting their original five station movement IDs to
 * the existing writers. The logical display key carries no station/location. */
export function trainingMovementOptions(customMovements = [], { document } = {}) {
  const legacy = !unifiedMovementCatalogEnabled(document) && !independentGeneric(document)
  const presets = [...PRESETS, ...GENERIC_PRESETS, ...TRAINING_PRESETS].map(({ id, name }) => ({
    id: (legacy && originalTrainingIds.get(id)) || id, name,
  }))
  return [...presets,
    ...standaloneTrainingMovements,
    ...customMovements.filter(m => m && typeof m.id === 'string' && typeof m.name === 'string'
      && m.id.startsWith('custom:') && canonicalMovementId(m.id,document) === m.id)
      .map(({id,name})=>({id,name})),
  ].map(option => ({ ...option, trainingChoice: legacy ? 'legacy' : 'portable' }))
}

// New draft defaults only. Never recalculate an existing set or its units.
export function trainingDefaultMode(movementId, equipmentId = '') {
  const logical = trainingMovementKey(movementId)
  const station = EQUIPMENT_BY_ID[equipmentId]
  if (station && TRIAL_ALIASES['equipment:' + equipmentId] === logical)
    return station.movementModes?.[logical] || station.weightMode || PRESET_BY_ID[logical]?.mode || 'total'
  if (!equipmentId && originalTrainingIds.has(logical))
    return PRESET_BY_ID[logical].mode
  if (!equipmentId && standaloneTrainingIds.has(movementId))
    return EQUIPMENT_BY_ID[movementId.slice(10)]?.weightMode || 'total'
  return defaultMode(movementId, equipmentId)
}
