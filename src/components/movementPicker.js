// 动作选择器只暴露真实训练部位，保留全部动作及原始动作 ID。
import { CATEGORY_NAMES, BODY_CATEGORY_ORDER, MOVEMENT_HINTS } from '../data/catalog.js'

// 这些核心预设没有器械动作指导，不能因此从腹部筛选里消失。
const CORE_MOVES = new Set(['preset:dead-bug', 'preset:plank', 'preset:bird-dog', 'preset:core-training'])
const partLabel = (option) => CATEGORY_NAMES[MOVEMENT_HINTS[option.name]?.[0] || (CORE_MOVES.has(option.id) ? '腹' : '')] || ''

/** 把 movementOptions() 的 { id, name } 变成选择器选项，并给出部位筛选胶囊。 */
export function movementPickerOptions(options) {
  const items = options.map((option) => ({ value: option.id, label: option.name, category: partLabel(option) }))
  const filters = BODY_CATEGORY_ORDER.map((part) => CATEGORY_NAMES[part]).filter((label) => label && items.some((item) => item.category === label))
  return { items, filters }
}
