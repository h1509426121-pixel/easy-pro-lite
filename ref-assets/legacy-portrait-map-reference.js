// 竖版示意图（手机上看到的器械地图）——旧版 Easy Pro 的手机示意图，原样搬过来。
//
// 这是一份「展示用」的几何：真实场馆数据（器械 id、名称、动作关联、平面图坐标）仍在
// lib/easy-gymmap-venue.js 与状态里的 S.gymMaps 里；这里只决定每台器械在竖版图上画在哪、
// 写哪几行名字。旧版就是这么做的（src/map.js：presentation geometry only, never persisted），
// 所以改位置仍然在平面图上做，竖版图不改动任何数据。
//
// 坐标系：390 × 592 的竖版场地，1 个单位在「适应宽度」时约等于 1 个 CSS 像素。

export const PORTRAIT_FLOOR = Object.freeze({ width: 390, height: 592 })

// [id, x, y, width, height, ...名字的几行]
const STATIONS = [
  ["eq-09",8,8,28,74,"腹部","举腿"],
  ["eq-08",39,8,27,74,"胸托","划船"],
  ["eq-07",69,8,27,74,"二头","弯举"],
  ["eq-12",99,8,26,74,"提踵"],
  ["eq-03d",128,8,26,149,"绳索","引体"],
  ["eq-13",157,8,25,74,"胸托","划船"],
  ["eq-14",185,8,25,74,"辅助","引体"],
  ["eq-15",225,8,24,74,"坐姿","腿弯举"],
  ["eq-17",252,8,24,74,"坐姿","推胸"],
  ["eq-21",279,8,24,74,"内收","外展"],
  ["eq-22",306,8,24,74,"分动","下拉"],
  ["eq-24",333,8,24,74,"宽握","下拉"],
  ["eq-25",360,8,24,74,"T杠","划船"],
  ["eq-10",8,87,30,70,"红色","推胸"],
  ["eq-10b",41,87,29,70,"挂片","划船"],
  ["eq-11",73,87,29,70,"推肩"],
  ["eq-41",8,178,31,108,"俯卧","腿弯举"],
  ["eq-42",42,178,31,108,"胸托","划船"],
  ["eq-43",76,178,31,108,"坐姿","推胸"],
  ["eq-02",110,178,29,108,"过顶","臂屈伸"],
  ["eq-03",142,178,68,27,"综合训练器"],
  ["eq-03b",142,208,32,37,"绳索","划船"],
  ["eq-03a-2",178,208,32,37,"高位","下拉"],
  ["eq-03a-1",160,249,32,37,"高位","下拉"],
  ["eq-16",225,178,30,108,"臀桥"],
  ["eq-18",258,178,30,108,"臀部","深蹲"],
  ["eq-23",291,178,30,108,"前置","下拉"],
  ["eq-26",324,178,29,108,"臀部","推蹬"],
  ["eq-27",356,178,28,108,"绳索","划船"],
  ["eq-20",42,308,31,93,"龙门架"],
  ["eq-01",76,308,31,93,"分动","下拉"],
  ["eq-04",110,308,31,93,"站姿","侧平举"],
  ["eq-05",144,308,31,93,"夹胸","飞鸟"],
  ["eq-06",178,308,32,93,"坐姿","侧平举"],
  ["eq-38",225,308,21,93,"腰带","深蹲"],
  ["eq-37",249,308,21,93,"哈克","深蹲"],
  ["eq-35",273,308,21,93,"挂片","夹胸"],
  ["eq-34",297,308,21,93,"坐姿","推胸"],
  ["eq-29",321,308,21,93,"室内","卧推"],
  ["eq-r01",345,308,16,93,"杠铃","杆"],
  ["eq-28",364,308,20,93,"靠墙","卧推"],
  ["eq-33a",225,423,34,54,"平板凳"],
  ["eq-33b",262,423,34,54,"牧师凳"],
  ["eq-33c",299,423,36,54,"调节凳"],
  ["eq-36",197,489,30,91,"二头","弯举"],
  ["eq-31",230,516,75,64,"哑铃区"],
  ["eq-32",308,489,24,91,"固定","杠铃"],
  ["eq-30b",335,489,23,91,"史密","斯架"],
  ["eq-30a",361,489,23,91,"史密","斯架"],
]

export const PORTRAIT_STATIONS = Object.freeze(Object.fromEntries(
  STATIONS.map(([id, x, y, width, height, ...lines]) => [id, Object.freeze({
    bounds: Object.freeze({ x, y, width, height }),
    lines: Object.freeze(lines),
  })]),
))

// 画法：普通器械写名字；训练凳按需出现；史密斯架、杠铃杆收纳架、固定杠铃区画符号不写名字。
export const MAP_PRESENTATION = Object.freeze({
  'eq-33a': 'on-demand', 'eq-33b': 'on-demand', 'eq-33c': 'on-demand',
  'eq-30a': 'smith', 'eq-30b': 'smith',
  'eq-r01': 'bar-rack',
  'eq-32': 'fixed-bar',
})
export const presentationType = id => MAP_PRESENTATION[id] || 'label'
export const stationVisible = (id, requested = false) => presentationType(id) !== 'on-demand' || requested

// 楼梯口（旧版 #map-orientation 里的两块）。
export const PORTRAIT_STAIRS = Object.freeze([
  Object.freeze({ x: 92, y: 423, width: 90, height: 48 }),
  Object.freeze({ x: 92, y: 481, width: 90, height: 99 }),
])

export const portraitBounds = id => PORTRAIT_STATIONS[id]?.bounds || null
export const stationLines = id => PORTRAIT_STATIONS[id]?.lines || []

/** 符号路径（旧版原样）：史密斯架是两根立柱加一根横杠，杠铃杆架是一根竖杆加两道横档，固定杠铃区是四道横杠。 */
export function symbolPath(type, b) {
  const { x, y, width: w, height: h } = b
  const c = x + w / 2, mid = y + h / 2
  if (type === 'smith') {
    return `M${x + w * .24} ${y + h * .15} V${y + h * .85} M${x + w * .76} ${y + h * .15} V${y + h * .85} M${x + w * .12} ${mid} H${x + w * .88} M${x + w * .15} ${mid - 4} v8 M${x + w * .85} ${mid - 4} v8`
  }
  if (type === 'bar-rack') {
    return `M${c} ${y + h * .15} V${y + h * .85} M${x + w * .25} ${y + h * .23} H${x + w * .75} M${x + w * .25} ${y + h * .77} H${x + w * .75}`
  }
  if (type === 'fixed-bar') {
    return [.2, .4, .6, .8].map(t => `M${x + w * .23} ${y + h * t} H${x + w * .77}`).join(' ')
  }
  return null
}

/** 名字的字号（单位与 width/height 相同）：宽高各留一点边，按最宽的一行和行数收紧。 */
export function nameTypography(width, height, lineUnits, maxName) {
  const pad = Math.min(2, width * .08, height * .08)
  return Math.max(.01, Math.min(maxName, (width - 2 * pad) / Math.max(.1, ...lineUnits), (height - 2 * pad) / (lineUnits.length * 1.25)))
}

/** 这份地图能不能画成竖版示意图：绝大多数器械都有竖版位置。 */
export function hasPortraitLayout(items) {
  const list = Array.isArray(items) ? items : []
  const known = list.filter(item => PORTRAIT_STATIONS[item?.id]).length
  return known >= 10 && known >= list.length * 0.9
}

/**
 * 离点击点最近的一台（在 slop 像素以内）；两台一样近时不猜。
 * stations: [{ item, bounds }]，point 是竖版坐标，scale 是「1 个单位 = 多少像素」。
 */
export function hitStation(stations, point, scale, slop = 7) {
  if (!point || !(scale > 0)) return null
  const candidates = (Array.isArray(stations) ? stations : []).map(station => {
    const b = station.bounds
    const d = Math.hypot(
      Math.max(b.x - point.x, 0, point.x - b.x - b.width),
      Math.max(b.y - point.y, 0, point.y - b.y - b.height),
    ) * scale
    return { station, d }
  }).filter(x => x.d <= slop).sort((a, b) => a.d - b.d)
  if (!candidates.length || (candidates[1] && candidates[1].d - candidates[0].d < 2)) return null
  return candidates[0].station
}

