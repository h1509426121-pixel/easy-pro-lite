// 提取自 ref-assets/legacy-portrait-map-reference.js：竖屏示意坐标与纯展示几何，不含业务逻辑。
// 坐标系：390 × 592 的竖版场地。

export const PORTRAIT_FLOOR = Object.freeze({ width: 390, height: 592 })

// [id, x, y, width, height, ...名字的几行]
const STATIONS = [
  ['eq-09', 7, 7, 35, 75, '腹部', '举腿'],
  ['eq-08', 44.5, 7, 35, 75, '胸托', '划船'],
  ['eq-07', 82, 7, 35, 75, '二头', '弯举'],
  ['eq-12', 119.5, 7, 35, 75, '提踵'],
  ['eq-03d', 157, 7, 30, 153, '龙门架'],
  ['eq-13', 189, 7, 22, 75, '胸托', '划船'],
  ['eq-14', 213.5, 7, 22, 75, '辅助', '引体'],
  ['eq-15', 238, 7, 22, 75, '坐姿', '腿弯', '举'],
  ['eq-17', 262.5, 7, 22, 75, '坐姿', '推胸'],
  ['eq-21', 287, 7, 22, 75, '内收', '外展'],
  ['eq-22', 311.5, 7, 22, 75, '分动', '下拉'],
  ['eq-24', 336, 7, 22, 75, '宽握', '下拉'],
  ['eq-25', 360.5, 7, 22, 75, 'T杠', '划船'],
  ['eq-10', 7, 87, 35, 73, '红色', '推胸'],
  ['eq-10b', 44.5, 87, 35, 73, '挂片', '划船'],
  ['eq-11', 82, 87, 35, 73, '推肩'],
  ['eq-42', 119.5, 87, 35, 73, '胸托', '划船'],
  ['eq-41', 7, 184, 30.5, 105, '俯卧', '腿弯举'],
  ['eq-44', 39.75, 184, 30.5, 105, '下胸', '飞鸟'],
  ['eq-43', 72.5, 184, 30.5, 105, '坐姿', '推胸'],
  ['eq-02', 105.25, 184, 30.5, 105, '过顶', '臂屈伸'],
  ['eq-03', 140, 184, 64, 105, '综合训练器'],
  ['eq-03b', 140, 188, 30.5, 47, '绳索', '划船'],
  ['eq-03a-2', 173.5, 188, 30.5, 47, '高位', '下拉'],
  ['eq-03a-1', 156.75, 239, 30.5, 47, '高位', '下拉'],
  ['eq-16', 221, 184, 30.5, 105, '臀桥'],
  ['eq-18', 253.75, 184, 30.5, 105, '臀部', '深蹲'],
  ['eq-23', 286.5, 184, 30.5, 105, '前置', '下拉'],
  ['eq-26', 319.25, 184, 30.5, 105, '臀部', '推蹬'],
  ['eq-27', 352, 184, 30.5, 105, '绳索', '划船'],
  ['eq-20', 40, 317, 30.5, 92, '龙门架'],
  ['eq-01', 72.75, 317, 30.5, 92, '分动', '下拉'],
  ['eq-04', 105.5, 317, 30.5, 92, '站姿', '侧平举'],
  ['eq-05', 138.25, 317, 30.5, 92, '夹胸', '飞鸟'],
  ['eq-06', 171, 317, 30.5, 92, '坐姿', '侧平举'],
  ['eq-38', 221, 317, 21.5, 92, '腰带', '深蹲'],
  ['eq-37', 244.5, 317, 21.5, 92, '哈克', '深蹲'],
  ['eq-35', 268, 317, 21.5, 92, '挂片', '上斜', '推胸'],
  ['eq-34', 291.5, 317, 21.5, 92, '坐姿', '推胸'],
  ['eq-29', 315, 317, 21.5, 92, '室内', '卧推'],
  ['eq-r01', 338.5, 317, 21.5, 92, '杠铃', '杆'],
  ['eq-28', 362, 317, 21.5, 92, '靠墙', '卧推'],
  ['eq-33a', 225, 423, 34, 54, '平板凳'],
  ['eq-33b', 262, 423, 34, 54, '牧师凳'],
  ['eq-33c', 299, 423, 36, 54, '调节凳'],
  ['eq-36', 195, 491, 30, 92, '二头', '弯举'],
  ['eq-31', 228, 519, 75.5, 64, '哑铃区'],
  ['eq-32', 306, 491, 24.5, 92, '固定', '杠铃'],
  ['eq-30b', 333, 491, 24.5, 92, '史密', '斯架'],
  ['eq-30a', 360, 491, 24, 92, '史密', '斯架'],
]

export const PORTRAIT_STATIONS = Object.freeze(
  Object.fromEntries(
    STATIONS.map(([id, x, y, width, height, ...lines]) => [
      id,
      Object.freeze({ bounds: Object.freeze({ x, y, width, height }), lines: Object.freeze(lines) }),
    ]),
  ),
)

// 画法：普通器械写名字；训练凳按需出现；史密斯架、杠铃杆收纳架、固定杠铃区画符号不写名字。
export const MAP_PRESENTATION = Object.freeze({
  // 聚合目录保留原 ID 供搜索与历史兼容，地图只画真实训练站。
  'eq-03': 'hidden',
  'eq-33a': 'on-demand',
  'eq-33b': 'on-demand',
  'eq-33c': 'on-demand',
  'eq-30a': 'smith',
  'eq-30b': 'smith',
  'eq-r01': 'bar-rack',
  'eq-32': 'fixed-bar',
})

export const presentationType = (id) => MAP_PRESENTATION[id] || 'label'

// 楼梯口
export const PORTRAIT_STAIRS = Object.freeze([
  Object.freeze({ x: 94, y: 432, width: 88.5, height: 48 }),
  Object.freeze({ x: 94, y: 491, width: 88.5, height: 92 }),
])

export const portraitBounds = (id) => PORTRAIT_STATIONS[id]?.bounds || null
export const stationLines = (id) => PORTRAIT_STATIONS[id]?.lines || []

/** 符号路径：史密斯架是两根立柱加一根横杠，杠铃杆架是一根竖杆加两道横档，固定杠铃区是四道横杠。 */
export function symbolPath(type, b) {
  const { x, y, width: w, height: h } = b
  const c = x + w / 2
  const mid = y + h / 2
  if (type === 'smith') {
    return `M${x + w * 0.24} ${y + h * 0.15} V${y + h * 0.85} M${x + w * 0.76} ${y + h * 0.15} V${y + h * 0.85} M${x + w * 0.12} ${mid} H${x + w * 0.88} M${x + w * 0.15} ${mid - 4} v8 M${x + w * 0.85} ${mid - 4} v8`
  }
  if (type === 'bar-rack') {
    return `M${c} ${y + h * 0.15} V${y + h * 0.85} M${x + w * 0.25} ${y + h * 0.23} H${x + w * 0.75} M${x + w * 0.25} ${y + h * 0.77} H${x + w * 0.75}`
  }
  if (type === 'fixed-bar') {
    return [0.2, 0.4, 0.6, 0.8].map((t) => `M${x + w * 0.23} ${y + h * t} H${x + w * 0.77}`).join(' ')
  }
  return null
}

/** 名字字号：按最宽的一行和行数收紧。lineUnits 为每行字数。 */
export function nameTypography(width, height, lineUnits, maxName) {
  const pad = Math.min(2, width * 0.08, height * 0.08)
  return Math.max(
    0.01,
    Math.min(maxName, (width - 2 * pad) / Math.max(0.1, ...lineUnits), (height - 2 * pad) / (lineUnits.length * 1.25)),
  )
}
