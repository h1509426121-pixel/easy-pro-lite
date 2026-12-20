import { MOVEMENT_HINTS, CATEGORY_NAMES, GROUPS } from '../data/catalog.js'
import { canonicalMovementId, PRESET_BY_ID, EQUIPMENT_BY_ID } from './movements.js'
import { targetSets } from './plans.js'

const sports = { 瑜伽:'瑜伽训练', 普拉提:'普拉提', 羽毛球:'羽毛球', 网球:'网球', 跑步:'有氧训练', 游泳:'有氧训练', 骑行:'有氧训练', 爬坡:'有氧训练', 拉伸:'拉伸放松' }
const rules = [
  [/死虫|平板支撑|鸟狗|核心|卷腹|举腿/, '腹'],
  [/农夫行走|负重行走/, '综合'],
  [/反向飞鸟|侧平举|推肩|面拉/, '肩'],
  [/划船|引体向上|高位下拉/, '背'],
  [/卧推|夹胸|推胸/, '胸'],
  [/臀桥|臀推|罗马尼亚硬拉|髋外展/, '臀'],
  [/腿弯举|腿屈伸|倒蹬|腿举|深蹲|提踵/, '腿'],
  [/弯举|臂屈伸|绳索下压/, '臂'],
]
const clean = value => typeof value === 'string' ? value.trim() : ''
export function shortName(value) {
  const name = clean(value)
  return Array.from(name).length <= 5 ? name : ''
}

export function movementGroup(move) {
  const id = canonicalMovementId(clean(move?.id))
  const item = typeof id === 'string' && id.startsWith('equipment:') ? EQUIPMENT_BY_ID[id.slice(10)] : null
  const name = PRESET_BY_ID[id]?.name || item?.actionName || clean(move?.name)
  if (Object.hasOwn(sports, name)) return sports[name]
  return MOVEMENT_HINTS[name]?.[0] || rules.find(([pattern]) => pattern.test(name))?.[1]
    || Object.keys(GROUPS).find(key => GROUPS[key].includes(item?.displayCode)) || '未知'
}

function summarize(weights) {
  const keys = [...weights.keys()]
  if (!keys.length) return '待安排'
  const activities = keys.filter(key => Object.values(sports).includes(key))
  if (activities.length) return keys.length === 1 ? activities[0] : '综合训练'
  const parts = [...'胸背肩臂臀腿腹'].filter(key => weights.has(key))
  if (!parts.length) return weights.has('综合') ? '体能训练' : '力量训练'
  const sum = parts.reduce((n, key) => n + weights.get(key), 0)
  if ((weights.get('未知') || 0) > sum) return '力量训练'
  // 低占比的收尾动作不改变训练重点。固定顺序保证重排不改名。
  const main = parts.filter(key => weights.get(key) * 5 >= sum)
  const focus = main.length ? main : parts
  if (focus.length === 1) return focus[0] === '腹' ? '核心训练' : CATEGORY_NAMES[focus[0]] + '训练'
  const upper = focus.filter(key => '胸背肩臂'.includes(key))
  const lower = focus.filter(key => '臀腿'.includes(key))
  if (upper.length && lower.length) return '全身训练'
  if (lower.length) return lower.length === 2 ? '臀腿训练' : '下肢训练'
  if (upper.length === 2 && focus.length === 2) return upper.join('') + '训练'
  return '上肢训练'
}

export function planTitle(day) {
  if (day?.isFreeDay) return '自由日'
  const manual = shortName(day?.manualTitle)
  if (manual) return manual
  const seen = new Set()
  const weights = new Map()
  for (const move of Array.isArray(day?.moves) ? day.moves : []) {
    const key = canonicalMovementId(clean(move?.id)) || clean(move?.name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const group = movementGroup(move)
    weights.set(group, (weights.get(group) || 0) + (targetSets(move) ?? 1))
  }
  return summarize(weights)
}

export function historyTitle(entry) {
  const weights = new Map()
  for (const set of entry.sets) {
    const group = movementGroup({ id:set.movementId, name:set.movementName })
    weights.set(group, (weights.get(group) || 0) + 1)
  }
  if (entry.sports.length && weights.size) return '综合训练'
  const names = new Set(entry.sports.map(s => Object.hasOwn(sports, s.sportName) ? sports[s.sportName] : '其他运动'))
  return names.size > 1 ? '综合训练' : [...names][0] || summarize(weights)
}
