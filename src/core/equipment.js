// 器械检索、部位归类、动作要点、📍 目标解析与「器材被占」替代候选。

import { CATEGORY_NAMES, CATEGORY_ORDER, GROUPS, MOVEMENT_HINTS, STATION_HINTS } from '../data/catalog.js'
import { EQUIPMENT, EQUIPMENT_BY_ID, PRESET_BY_ID, canonicalMovementId, equipmentMoves } from './movements.js'
import { orderedSets } from './setReference.js'

const CATEGORY_BY_CODE = {}
for (const [category, codes] of Object.entries(GROUPS)) {
  for (const code of codes) CATEGORY_BY_CODE[code] = category
}

export const categoryOf = (item) => CATEGORY_BY_CODE[item.displayCode] || '待核'
export const categoryLabel = (category) => CATEGORY_NAMES[category] || category

export const equipmentCategories = () =>
  CATEGORY_ORDER.map((key) => ({
    key,
    label: categoryLabel(key),
    count: EQUIPMENT.filter((item) => categoryOf(item) === key).length,
  }))

export function displayName(item) {
  return item.name.replace(/（(?:[①②③④⑤⑥⑦⑧⑨⑩]?柱侧|室内侧|靠墙侧|楼梯侧)）$/u, '')
}

/** 器械在哪：只写编码没说清的地图方位。编码首字母就是分区（A09 = A 区），再补一句「A 区」是重复；同名器械才需要方位来区分。 */
export function locationText(item) {
  return STATION_HINTS[item.id] ?? ''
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

export function filterEquipment({ category = '', query = '' } = {}) {
  const text = query.trim().toLowerCase()
  return EQUIPMENT.filter((item) => {
    if (category && categoryOf(item) !== category) return false
    if (!text) return true
    const haystack = [
      item.name,
      displayName(item),
      item.actionName,
      item.displayCode,
      ...(item.legacyCodes || []),
      ...(item.primaryMuscles || []),
      categoryLabel(categoryOf(item)),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return haystack.includes(text)
  })
}

export const equipmentSupports = (equipmentId, movementId) =>
  equipmentMoves(equipmentId).includes(canonicalMovementId(movementId))

const pickLatest = (sets, predicate) => {
  let best = null
  for (const set of orderedSets(sets)) if (predicate(set) && (!best || set.day >= best.day)) best = set
  return best
}

/** 某人在某器械上的上次记录：先按动作 + 计重方式严格匹配，否则退回该器械任意记录。 */
export function lastRecordOn(sets, { profileId, equipmentId, movementId = '', mode = '' }) {
  if (!equipmentId) return null
  const canonical = movementId ? canonicalMovementId(movementId) : ''
  const strict = (set) =>
    set.profileId === profileId &&
    set.equipmentId === equipmentId &&
    (!canonical || canonicalMovementId(set.movementId) === canonical) &&
    (!mode || set.mode === mode)
  const loose = (set) => set.profileId === profileId && set.equipmentId === equipmentId
  const found = pickLatest(sets, strict)
  return found || (canonical || mode ? pickLatest(sets, loose) : null)
}

export function lastEquipmentForMove(sets, { profileId, movementId }) {
  const canonical = canonicalMovementId(movementId)
  const found = pickLatest(sets, (set) => set.profileId === profileId && Boolean(set.equipmentId) && canonicalMovementId(set.movementId) === canonical)
  return found?.equipmentId || ''
}

/**
 * 📍 定位目标：个人习惯优先于模板写死。
 * 该人该动作最近实际记录过的器械 > 计划模板指定器械（pointId） > 动作自带器械（equipment:） > 任意支持该动作的器械。
 * 模板 pointId 只在从没练过这个动作时兜底推荐；用顺手的机器一旦保存过记录，之后每次自动记住。
 * 单日偶发换机器仍走当天「换器械」（device.subs）临时覆盖。
 */
export function resolveEquipmentForMove(sets, { profileId, move }) {
  const last = lastEquipmentForMove(sets, { profileId, movementId: move.id })
  if (last) return last
  if (move.pointId && EQUIPMENT_BY_ID[move.pointId]) return move.pointId
  if (move.id.startsWith('equipment:')) return move.id.slice(10)
  const canonical = canonicalMovementId(move.id)
  return EQUIPMENT.find((item) => equipmentMoves(item.id).includes(canonical))?.id || ''
}

/** 恢复当天默认，不把当天临时用过的器械变成默认。 */
export function defaultEquipmentForDay(sets, { profileId, move, day, free = false }) {
  const previous = sets.filter((set) => set.day < day)
  if (free) {
    const first = orderedSets(sets.filter((set) => set.profileId === profileId && set.day === day && canonicalMovementId(set.movementId) === canonicalMovementId(move.id) && set.equipmentId))[0]
    return first?.equipmentId || resolveEquipmentForMove(previous, { profileId, move })
  }
  return resolveEquipmentForMove(previous, { profileId, move })
}

/** 替代器械：同动作 > 同部位 > 同肌群；每项带该人上次记录。 */
export function alternatives(sets, { profileId, movementId, equipmentId = '', mode = '' }) {
  const canonical = canonicalMovementId(movementId)
  const current = EQUIPMENT_BY_ID[equipmentId]
  const currentMuscles = new Set(current?.primaryMuscles || [])
  const candidates = []
  for (const item of EQUIPMENT) {
    if (item.id === equipmentId || categoryOf(item) === '收纳') continue
    const sameMove = equipmentSupports(item.id, canonical)
    const sameCategory = current ? categoryOf(item) === categoryOf(current) : false
    const sameMuscle = (item.primaryMuscles || []).some((muscle) => currentMuscles.has(muscle))
    if (!sameMove && !sameCategory && !sameMuscle) continue
    candidates.push({
      item,
      reason: sameMove ? '同动作' : sameCategory ? '同部位' : '同肌群',
      rank: sameMove ? 0 : sameCategory ? 1 : 2,
      last: lastRecordOn(sets, { profileId, equipmentId: item.id, movementId: canonical, mode }),
    })
  }
  // 同级候选里，有该人上次记录的排前面，方便直接接着上次重量练。
  return candidates.sort(
    (a, b) => a.rank - b.rank || (b.last ? 1 : 0) - (a.last ? 1 : 0) || a.item.displayCode.localeCompare(b.item.displayCode),
  )
}
