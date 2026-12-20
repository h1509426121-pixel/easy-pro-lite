// 动作选择器只暴露真实训练部位，保留全部动作及原始动作 ID。
import { EQUIPMENT, canonicalMovementId, equipmentMoves } from '../core/movements.js'
import { movementAliases, movementKeywords } from '../core/movementAliases.js'
import { orderedSets } from '../core/setReference.js'
import { CATEGORY_NAMES, BODY_CATEGORY_ORDER, MOVEMENT_HINTS } from '../data/catalog.js'

// 这些核心预设没有器械动作指导，不能因此从腹部筛选里消失。
const CORE_MOVES = new Set(['preset:dead-bug', 'preset:plank', 'preset:bird-dog', 'preset:core-training'])
const partLabel = (option) => CATEGORY_NAMES[MOVEMENT_HINTS[option.name]?.[0] || (CORE_MOVES.has(option.id) ? '腹' : '')] || ''

/** 保留原有库顺序，只有当前人最近练过的最多四个动作提前；不读取未来记录。 */
export function recentMovementItems(items, sets, profileId, day, limit = 4) {
  const byId = new Map(items.map(item => [canonicalMovementId(item.value), item]))
  const seen = new Set()
  const recent = []
  const rows = orderedSets(sets.filter(set => set.profileId === profileId && set.day <= day))
    .sort((a, b) => a.day.localeCompare(b.day)).reverse()
  for (const set of rows) {
    const id = canonicalMovementId(set.movementId)
    if (!byId.has(id) || seen.has(id)) continue
    seen.add(id)
    recent.push({ ...byId.get(id), badge: '近期使用' })
    if (recent.length >= limit) break
  }
  return [...recent, ...items.filter(item => !seen.has(canonicalMovementId(item.value)))]
}

export function markPlannedItems(items, moves) {
  const planned = new Set(moves.map(move => canonicalMovementId(move.id)))
  return items.map(item => planned.has(canonicalMovementId(item.value)) ? { ...item, disabled: true, badge: '已添加' } : item)
}

/** 把 movementOptions() 的 { id, name } 变成选择器选项，并给出部位筛选胶囊。 */
export function movementPickerOptions(options) {
  const items = options.map((option) => {
    const aliases = movementAliases(option.id)
    const id = canonicalMovementId(option.id)
    const equipment = EQUIPMENT.filter(item => equipmentMoves(item.id).includes(id) || id === 'equipment:' + item.id)
    const searchTerms = [...new Set([...movementKeywords(id), ...equipment.flatMap(item => [item.name, item.actionName, ...(item.searchAliases || [])]).filter(Boolean)])]
    return { value: option.id, label: option.name, movementChoice: true, category: partLabel(option), ...(aliases.length ? { aliases } : {}), ...(searchTerms.length ? { searchTerms } : {}) }
  })
  const filters = BODY_CATEGORY_ORDER.map((part) => CATEGORY_NAMES[part]).filter((label) => label && items.some((item) => item.category === label))
  return { items, filters }
}
