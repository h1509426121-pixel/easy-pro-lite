// 器械检索、部位归类、动作要点、📍 目标解析与「器材被占」替代候选。

import { CATEGORY_NAMES, BODY_CATEGORY_ORDER, GROUPS, MOVEMENT_HINTS, STATION_HINTS } from '../data/catalog.js'
import { EQUIPMENT, EQUIPMENT_BY_ID, PRESET_BY_ID, canonicalMovementId, equipmentMoves, movementForEquipment, isTrainingStation } from './movements.js'
import { exactMovementForEquipment, isArchivedMovement } from './movementPresentation.js'
import { movementAliases, movementKeywords } from './movementAliases.js'
import { orderedSets } from './setReference.js'
import { personalGymMapFor } from './personalGymMap.js'

const validGymMode = value => value === 'generic' || value === 'mapped'
const profileGymModes = device => {
  const modes = device?.gymModeByProfile
  return modes && typeof modes === 'object' && !Array.isArray(modes) ? modes : {}
}

// A generic profile must never inherit an ambiguous old device-wide map opt-in.
// Existing profiles without an explicit mode retain their configured-map default.
export function gymModeFor(device, profile) {
  const choices = profileGymModes(device)
  const own = typeof profile?.id === 'string' && Object.hasOwn(choices, profile.id) ? choices[profile.id] : ''
  return validGymMode(own) ? own : validGymMode(profile?.gymMode) ? profile.gymMode : validGymMode(device?.gymMode) ? device.gymMode : 'mapped'
}

// Settings are device-local and profile-scoped; toggling the optional map has
// no effect on the profile, training history, plan or another person's choice.
export function gymModePatchFor(device, profile, mode) {
  if (typeof profile?.id !== 'string' || !profile.id || !validGymMode(mode)) return {}
  return { gymModeByProfile: { ...profileGymModes(device), [profile.id]: mode } }
}

// This describes the map tab, not who is logged in or whose sets are visible.
// A built-in station ID and a personal map label are never interchangeable.
export function mapViewFor(device, profile, personalMapsEnabled = false) {
  if (personalMapsEnabled && profile?.gymMode === 'generic') {
    if (device?.personalMapHiddenByProfile?.[profile.id] === true) return 'personal-hidden'
    return personalGymMapFor(profile).stations.length ? 'personal' : 'personal-empty'
  }
  return gymModeFor(device, profile) === 'mapped' ? 'built-in' : 'built-in-hidden'
}

export function mapVisibilityPatchFor(device, profile, visible, personalMapsEnabled = false) {
  if (typeof profile?.id !== 'string' || !profile.id || typeof visible !== 'boolean') return {}
  if (personalMapsEnabled && profile.gymMode === 'generic') {
    // Old generic/mapped preferences predate personal maps and neither means
    // “hide my saved map”. Keep this reversible view setting device-local.
    const previous = device?.personalMapHiddenByProfile
    const hidden = previous && typeof previous === 'object' && !Array.isArray(previous) ? { ...previous } : {}
    if (visible) delete hidden[profile.id]
    else hidden[profile.id] = true
    return { personalMapHiddenByProfile: hidden }
  }
  return gymModePatchFor(device, profile, visible ? 'mapped' : 'generic')
}

const CATEGORY_BY_CODE = {}
for (const [category, codes] of Object.entries(GROUPS)) {
  for (const code of codes) CATEGORY_BY_CODE[code] = category
}

export const categoryOf = (item) => CATEGORY_BY_CODE[item.displayCode] || '待核'
export const categoryLabel = (category) => CATEGORY_NAMES[category] || category

/** 地图部位按器械本身及其已确认支持的动作归类；设施不参与训练筛选。 */
export function equipmentBodyParts(item) {
  const base = categoryOf(item)
  if (base === '收纳') return []
  const names = [item.actionName, ...equipmentMoves(item.id).map((id) => PRESET_BY_ID[id]?.name)]
  const parts = new Set([base, ...names.map((name) => MOVEMENT_HINTS[name]?.[0])])
  return BODY_CATEGORY_ORDER.filter((key) => parts.has(key))
}

export const mapBodyCategories = () =>
  BODY_CATEGORY_ORDER.map((key) => ({ key, label: categoryLabel(key), count: EQUIPMENT.filter((item) => equipmentBodyParts(item).includes(key)).length }))
    .filter((entry) => entry.count > 0)

export function displayName(item) {
  return item.name.replace(/（(?:[①②③④⑤⑥⑦⑧⑨⑩]?柱侧|室内侧|靠墙侧|楼梯侧)）$/u, '')
}

/** 已知的地图方位：保留真实位置提示，不依赖对用户展示内部编码。 */
export function locationText(item) {
  return STATION_HINTS[item.id] ?? ''
}

/** 面向用户的器械名称：保留原有方位词，不暴露内部编码。 */
export function equipmentLabel(item) {
  return [displayName(item), locationText(item)].filter(Boolean).join(' · ')
}

/** Preview: show location only when distinct stations share a display name. */
export function compactEquipmentLabel(item, choices) {
  const name = displayName(item)
  const ambiguous = choices.some(other => other.id !== item.id && displayName(other) === name)
  return ambiguous ? equipmentLabel(item) : name
}

// 多动作器械按正在选择的动作展示目标肌群；不改变器械归类、替代候选或记录数据。
const ROW_MUSCLES = '背阔肌、斜方肌中部、菱形肌'
const MOVE_MUSCLES = {
  'preset:lat-pulldown': '背阔肌',
  'preset:seated-cable-row': ROW_MUSCLES,
  'preset:pull-up': '背阔肌',
  'preset:assisted-pull-up': '背阔肌',
  'preset:assisted-dip': '胸大肌、肱三头肌',
  'preset:cable-fly': '胸大肌',
  'preset:cable-lateral-raise': '三角肌中束',
  'preset:triceps-pushdown': '肱三头肌',
  'preset:face-pull': '三角肌后束、斜方肌中部、菱形肌',
  'preset:seated-leg-curl': '腘绳肌',
  'preset:leg-extension': '股四头肌',
  'preset:hip-adduction': '髋内收肌群',
  'preset:hip-abduction': '臀中肌、臀小肌',
  'preset:pec-deck-fly': '胸大肌',
  'preset:machine-reverse-fly': '三角肌后束',
  'preset:dumbbell-shoulder-press': '三角肌、肱三头肌',
  'preset:dumbbell-curl': '肱二头肌',
  'preset:dumbbell-incline-curl': '肱二头肌',
  'preset:hammer-curl': '肱肌、肱桡肌、肱二头肌',
  'preset:dumbbell-extension': '肱三头肌',
  'preset:dumbbell-bench-press': '胸大肌、肱三头肌',
  'preset:dumbbell-incline-press': '胸大肌锁骨部、三角肌前束',
  'preset:dumbbell-row': ROW_MUSCLES,
  'preset:dumbbell-lateral-raise': '三角肌中束',
  'preset:goblet-squat': '股四头肌、臀大肌',
  'preset:dumbbell-romanian-deadlift': '腘绳肌、臀大肌',
  'preset:barbell-curl': '肱二头肌',
  'preset:barbell-row': ROW_MUSCLES,
  'preset:barbell-overhead-press': '三角肌、肱三头肌',
  'preset:smith-squat': '股四头肌、臀大肌',
  'preset:smith-bench-press': '胸大肌、肱三头肌',
  'preset:smith-romanian-deadlift': '腘绳肌、臀大肌',
}

/** 仅用于详情展示，中背部改为更具体的肌群名称。 */
export function targetMusclesText(item, movementId = '') {
  if (equipmentMoves(item.id).length > 1) {
    return PRESET_BY_ID[canonicalMovementId(movementId)]?.muscles || MOVE_MUSCLES[canonicalMovementId(movementId)] || item.muscleNote || ''
  }
  if (item.muscleNote === '背阔肌、中背部' || item.muscleNote === '中上背（背阔肌、菱形肌、斜方肌中部）') {
    return ROW_MUSCLES
  }
  return item.muscleNote || ''
}

/** 动作要点：优先器械自身动作名，其次它支持的预设动作名。 */
export function hintsFor(item) {
  const names = [item.actionName, ...equipmentMoves(item.id).map((id) => PRESET_BY_ID[id]?.name)]
  for (const name of names) {
    const hint = name ? MOVEMENT_HINTS[name] : null
    if (hint) return { category: hint[0], lines: hint.slice(1) }
  }
  return { category: categoryOf(item), lines: [] }
}

/** 某个动作自己的动作要点；没有就返回 null，由调用方决定回退到器械要点。 */
export function hintsForMove(movementId) {
  const name = PRESET_BY_ID[canonicalMovementId(movementId)]?.name
  const hint = name ? MOVEMENT_HINTS[name] : null
  return hint ? { category: hint[0], lines: hint.slice(1) } : null
}

export function filterEquipment({ category = '', query = '', bodyFilter = false, trainingOnly = false } = {}) {
  const text = query.trim().toLowerCase()
  return EQUIPMENT.filter((item) => {
    if (trainingOnly && !isTrainingStation(item.id)) return false
    if (category && (bodyFilter ? !equipmentBodyParts(item).includes(category) : categoryOf(item) !== category)) return false
    if (!text) return true
    const exact = exactMovementForEquipment(item.id, text)
    const haystack = [
      item.name,
      EQUIPMENT_BY_ID[item.parentId]?.name,
      locationText(item),
      displayName(item),
      item.actionName,
      item.displayCode,
      ...(item.legacyCodes || []),
      ...(item.searchAliases || []),
      ...(item.primaryMuscles || []),
      categoryLabel(categoryOf(item)),
      ...equipmentMoves(item.id).filter(id => !isArchivedMovement(id) || exact === id).flatMap(id => [PRESET_BY_ID[id]?.name, ...movementAliases(id), ...movementKeywords(id), MOVE_MUSCLES[id]]),
      ...movementKeywords('equipment:' + item.id),
      ...(bodyFilter ? equipmentBodyParts(item).map(categoryLabel) : []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return haystack.includes(text)
  })
}

export const equipmentSupports = (equipmentId, movementId, document) =>
  isTrainingStation(equipmentId) && (equipmentMoves(equipmentId, document).includes(canonicalMovementId(movementId, document)) || canonicalMovementId(movementId, document) === 'equipment:' + equipmentId)

// Keep the old sort-first behavior for imported rows whose date/ID values
// do not have a consistent comparison order. Valid history uses one pass.
const pickLatestSorted = (sets, predicate) => {
  let best = null
  for (const set of orderedSets(sets)) if (predicate(set) && (!best || set.day >= best.day)) best = set
  return best
}

const pickLatest = (sets, predicate) => {
  let best = null
  let bestStamp = NaN
  for (const set of sets) {
    // A malformed ID can also affect the global timestamp sort for OTHER
    // rows, so even a nonmatching malformed timed row requires the fallback.
    if (typeof set.id !== 'string' && typeof set.createdAt === 'string' && Number.isFinite(Date.parse(set.createdAt))) {
      return pickLatestSorted(sets, predicate)
    }
    if (!predicate(set)) continue
    if (typeof set.day !== 'string') return pickLatestSorted(sets, predicate)
    const stamp = typeof set.createdAt === 'string' ? Date.parse(set.createdAt) : NaN
    const timed = Number.isFinite(stamp)
    const bestTimed = Number.isFinite(bestStamp)
    // orderedSets keeps legacy rows first (in input order), then timed rows
    // by timestamp + ID. A completely equal key retains input order. On the
    // newest day, pick the last row in precisely that order.
    const laterWithinDay = (!timed && !bestTimed) || (timed && (!bestTimed || stamp > bestStamp || (stamp === bestStamp && set.id >= best.id)))
    if (!best || set.day > best.day || (set.day === best.day && laterWithinDay)) {
      best = set
      bestStamp = stamp
    }
  }
  return best
}

/** 上次记录严格匹配已指定的动作、计重方式与日期。 */
export function lastRecordOn(sets, { profileId, equipmentId, movementId = '', mode = '', day = '' }) {
  if (!equipmentId) return null
  const canonical = movementId ? canonicalMovementId(movementId) : ''
  const strict = (set) =>
    set.profileId === profileId &&
    set.equipmentId === equipmentId &&
    (!day || set.day <= day) &&
    (!canonical || canonicalMovementId(set.movementId) === canonical) &&
    (!mode || set.mode === mode)
  return pickLatest(sets, strict)
}

export function lastEquipmentForMove(sets, { profileId, movementId }) {
  const canonical = canonicalMovementId(movementId)
  // Most rows belong to other actions or other profiles. Resolve the
  // static catalog support just once per distinct matching station.
  const supported = new Map()
  const found = pickLatest(sets, (set) => {
    if (set.profileId !== profileId || canonicalMovementId(set.movementId) !== canonical) return false
    if (!supported.has(set.equipmentId)) supported.set(set.equipmentId, equipmentSupports(set.equipmentId, canonical))
    return supported.get(set.equipmentId)
  })
  return found?.equipmentId || ''
}

/**
 * 📍 定位目标：个人习惯优先于模板写死。
 * 该人该动作最近实际记录过的器械 > 计划模板指定器械（pointId） > 动作自带器械（equipment:） > 任意支持该动作的器械。
 * 模板 pointId 只在从没练过这个动作时兜底推荐；用顺手的机器一旦保存过记录，之后每次自动记住。
 * 单日偶发换机器仍走当天「换器械」（device.subs）临时覆盖。
 */
export function resolveEquipmentForMove(sets, { profileId, move, gymMode }) {
  // Old schema-1 imports may preserve an incomplete set without movementId.
  // Never invent a physical station or crash rendering that original.
  if (gymMode === 'generic' || typeof move?.id !== 'string' || !move.id.trim()) return ''
  const last = lastEquipmentForMove(sets, { profileId, movementId: move.id })
  if (last) return last
  if (move.pointId && equipmentSupports(move.pointId, move.id)) return move.pointId
  if (move.id.startsWith('equipment:') && equipmentSupports(move.id.slice(10), move.id)) return move.id.slice(10)
  const canonical = canonicalMovementId(move.id)
  const matched = EQUIPMENT.filter(item => isTrainingStation(item.id) && equipmentMoves(item.id).includes(canonical))
  return (matched.find(item => item.parentId === matched[0]?.id) || matched[0])?.id || ''
}

/** 恢复当天默认，不把当天临时用过的器械变成默认。 */
export function defaultEquipmentForDay(sets, { profileId, move, day, free = false, gymMode }) {
  if (gymMode === 'generic' || typeof move?.id !== 'string' || !move.id.trim()) return ''
  const previous = sets.filter((set) => set.day < day)
  if (free) {
    const first = orderedSets(sets.filter((set) => set.profileId === profileId && set.day === day && canonicalMovementId(set.movementId) === canonicalMovementId(move.id) && set.equipmentId))[0]
    return first?.equipmentId || resolveEquipmentForMove(previous, { profileId, move })
  }
  return resolveEquipmentForMove(previous, { profileId, move })
}

/** 只允许已确认支持的同一动作换器械；其它器械必须选择自己的真实动作。 */
export function replacementChoice(equipmentId, originalMovementId, selectedMovementId = '') {
  if (!isTrainingStation(equipmentId)) return null
  if (equipmentSupports(equipmentId, originalMovementId) && (!selectedMovementId || canonicalMovementId(selectedMovementId) === canonicalMovementId(originalMovementId))) {
    return { equipmentId, movementId: originalMovementId, sameMove: true }
  }
  const movementId = selectedMovementId || movementForEquipment(equipmentId)
  if (!equipmentSupports(equipmentId, movementId)) return null
  return { equipmentId, movementId, sameMove: false }
}

// 同部位下按动作模式筛选，只有明确同类的动作进入快捷替换。
export const patterns = [
  ['cable-lateral-raise','machine-lateral-raise','dumbbell-lateral-raise'],
  ['machine-reverse-fly','reverse-cable','db-reverse','face-pull'],
  ['dumbbell-shoulder-press','smith-press','barbell-overhead-press','equipment:eq-11'],
  ['bench-press','machine-chest-press','smith-bench-press','dumbbell-bench-press'],
  ['cable-fly','pec-deck-fly','high-fly','low-fly','lower-chest-fly'],
  ['lat-pulldown','pull-up','assisted-pull-up','chin-up','neutral-pull','one-pulldown','equipment:eq-24'],
  ['seated-cable-row','chest-supported-row','barbell-row','dumbbell-row','one-cable-row','prone-row','equipment:eq-25'],
  ['hanging-leg-raise','hanging-knee-raise','hanging-straight','equipment:eq-09'],
  ['seated-leg-curl','equipment:eq-41'],
  ['leg-press','smith-squat','goblet-squat','equipment:eq-37','equipment:eq-38','equipment:eq-18'],
  ['hip-abduction','cable-abduction'], ['hip-adduction'], ['leg-extension'],
  ['smith-calf','equipment:eq-12'],
  ['triceps-pushdown','rope-extension','dumbbell-extension','equipment:eq-02'],
  ['dumbbell-curl','dumbbell-incline-curl','barbell-curl','hammer-curl','machine-curl','cable-curl','rope-curl','equipment:eq-33b'],
  ['smith-romanian-deadlift','dumbbell-romanian-deadlift','deadlift'],
  ['smith-incline','dumbbell-incline-press'],
].map(group => group.map(id => canonicalMovementId(id.includes(':') ? id : 'preset:' + id)))
export const substitutes = id => patterns.map(group => group.map(move => canonicalMovementId(move))).find(group => group.includes(canonicalMovementId(id))) || []

/** 替代器械：同动作 > 同部位 > 同肌群；每项带该人上次记录。 */
export function alternatives(sets, { profileId, movementId, equipmentId = '', mode = '', day = '' }) {
  const canonical = canonicalMovementId(movementId)
  const current = EQUIPMENT_BY_ID[equipmentId]
  const currentMuscles = new Set(current?.primaryMuscles || [])
  const candidates = []
  for (const item of EQUIPMENT) {
    if (item.id === equipmentId || !isTrainingStation(item.id)) continue
    const sameMove = equipmentSupports(item.id, canonical)
    const related = substitutes(canonical)
    const choices = equipmentMoves(item.id)
    if (!sameMove && related.length && ![...choices, 'equipment:' + item.id].some(id => related.includes(id))) continue
    if (current && (current.id === item.parentId || item.id === current.parentId)) continue
    const sameCategory = current ? categoryOf(item) === categoryOf(current) : false
    const sameMuscle = (item.primaryMuscles || []).some((muscle) => currentMuscles.has(muscle))
    if (!sameMove && !related.length && !sameCategory && !sameMuscle) continue
    candidates.push({
      item,
      reason: sameMove ? '同动作' : sameCategory ? '同部位' : '同肌群',
      rank: sameMove ? 0 : sameCategory ? 1 : 2,
      last: lastRecordOn(sets, { profileId, equipmentId: item.id, movementId: canonical, mode, day }),
    })
  }
  // 同级候选里，有该人上次记录的排前面，方便直接接着上次重量练。
  return candidates.sort(
    (a, b) => a.rank - b.rank || (b.last ? 1 : 0) - (a.last ? 1 : 0) || a.item.displayCode.localeCompare(b.item.displayCode),
  )
}
