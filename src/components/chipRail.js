// 几何计算保持纯函数：拖动锁在起手那一行，竖向留给内容滚动。
export const chipCenter = (rect) => rect.x + rect.width / 2

export function chipRow(rects, index) {
  const selected = rects[index]
  return selected ? rects.filter((rect) => Math.abs(rect.y - selected.y) < 3) : []
}

export function nearestChip(row, x, current = -1, hysteresis = 0) {
  if (!row.length) return -1
  const distance = (rect) => Math.abs(chipCenter(rect) - x)
  const nearest = row.reduce((best, rect) => distance(rect) < distance(best) ? rect : best)
  const previous = row.find((rect) => rect.index === current)
  return previous && distance(previous) <= distance(nearest) + hysteresis ? previous.index : nearest.index
}

/** 在固定的行内跟随手指；按压位置保持原来的抓取偏移，不突然跳到指尖。 */
export function chipPlacement(rect, row = [rect], center = undefined) {
  if (!rect) return null
  const width = Math.max(0, rect.width - 4)
  const height = Math.max(0, rect.height - 10)
  const left = Math.min(...row.map((entry) => entry.x)) + 2
  const right = Math.max(...row.map((entry) => entry.x + entry.width)) - 2
  const x = center === undefined ? rect.x + 2 : Math.max(left, Math.min(right - width, center - width / 2))
  return { x, y: rect.y + 5, width, height }
}

/** 部位只用一两个字时保持单行，长标签及超过八项仍可自动换行。 */
export const singlePartRow = (items) => items.length <= 8 && items.every((item) => [...(item.shortLabel || item.label)].length <= 2)
