// 器械检索、部位归类、动作要点、📍 目标解析与「器材被占」替代候选。

import { CATEGORY_NAMES, CATEGORY_ORDER, GROUPS, MOVEMENT_HINTS, STATION_HINTS } from '../data/catalog.js'
import { EQUIPMENT, EQUIPMENT_BY_ID, PRESET_BY_ID, canonicalMovementId, equipmentMoves } from './movements.js'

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

export function locationText(item) {
  const area = STATION_HINTS[item.id] ?? (item.zone ? `${item.zone} 区` : '')
  const legacy = item.legacyCodes?.length ? `原编号 ${item.legacyCodes.join('／')}` : ''
  return [area, legacy].filter(Boolean).join(' · ')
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
  for (const set of sets) if (predicate(set) && (!best || set.day >= best.day)) best = set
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

/** 📍 定位目标：计划指定器械 > 该人该动作最近用过的器械 > 支持该动作的器械。 */
export function resolveEquipmentForMove(sets, { profileId, move }) {
  if (move.pointId && EQUIPMENT_BY_ID[move.pointId]) return move.pointId
  if (move.id.startsWith('equipment:')) return move.id.slice(10)
  const last = lastEquipmentForMove(sets, { profileId, movementId: move.id })
  if (last) return last
  const canonical = canonicalMovementId(move.id)
  return EQUIPMENT.find((item) => equipmentMoves(item.id).includes(canonical))?.id || ''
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
