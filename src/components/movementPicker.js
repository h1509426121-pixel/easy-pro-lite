// 动作选择器的选项与部位筛选：部位取自动作要点表（src/data/catalog.js，只读引用）。
import { CATEGORY_NAMES, CATEGORY_ORDER, MOVEMENT_HINTS } from '../data/catalog.js'

const partLabel = (name) => CATEGORY_NAMES[MOVEMENT_HINTS[name]?.[0]] || ''

/** 把 movementOptions() 的 { id, name } 变成选择器选项，并给出部位筛选胶囊。 */
export function movementPickerOptions(options) {
  const items = options.map((option) => ({ value: option.id, label: option.name, category: partLabel(option.name) }))
  const filters = CATEGORY_ORDER.map((part) => CATEGORY_NAMES[part]).filter((label) => label && items.some((item) => item.category === label))
  return { items, filters }
}
