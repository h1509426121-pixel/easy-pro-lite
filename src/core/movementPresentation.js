// 展示分类，绝不是动作归一化。所有成员保留自己的 ID、计重方式、历史、计划和指导。
import { canonicalMovementId, EQUIPMENT, PRESET_BY_ID, equipmentMoves } from './movements.js'
import { movementAliases } from './movementAliases.js'

export const MOVEMENT_FAMILIES = [
  ['cable-fly', 'low-fly', 'high-fly'],
  ['pull-up', 'chin-up', 'neutral-pull'],
  ['hanging-leg-raise', 'hanging-knee-raise', 'hanging-straight'],
  ['cable-curl', 'rope-curl'],
  ['dumbbell-curl', 'hammer-curl'],
  ['dumbbell-row', 'prone-row'],
  ['wrist', 'reverse-wrist'],
  ['farmers-walk', 'suitcase-carry'],
].map(group => group.map(id => 'preset:' + id))

export const ADDITIONAL_MOVEMENTS = new Set([
  'scapular-pull', 'hang', 'one-pulldown', 'front-cable',
  'woodchop', 'pallof', 'kickback', 'cable-abduction',
].map(id => 'preset:' + id))

const familyById = new Map(MOVEMENT_FAMILIES.flatMap(group => group.map(id => [id, group[0]])))

/** 只对当前真实可选项分组；不会凭空增加某台器械不支持的变式。
 * 搜索状态则保持完整的平铺结果。最近练过的动作和精确选中的动作优先呈现。
 */
export function movementFamilies(items, { preferred = '', searching = false, revealPreferred = true, scopedKey = () => '' } = {}) {
  const groups = new Map()
  for (const item of items) {
    const id = canonicalMovementId(item.movementId || item.value)
    const family = searching ? id : familyById.get(id) || id
    const key = JSON.stringify([scopedKey(item), family])
    if (!groups.has(key)) groups.set(key, { key, family, entries: [] })
    groups.get(key).entries.push(item)
  }
  return [...groups.values()].map(group => {
    const id = item => canonicalMovementId(item.movementId || item.value)
    const primary = group.entries.find(item => item.value === preferred)
      || group.entries.find(item => item.badge === '近期使用')
      || group.entries.find(item => id(item) === group.family)
      || group.entries[0]
    return {
      ...group, primary,
      variants: group.entries.filter(item => item !== primary),
      additional: !searching && group.entries.every(item => ADDITIONAL_MOVEMENTS.has(id(item))) && (!revealPreferred || primary.value !== preferred) && primary.badge !== '近期使用',
    }
  })
}

/** 精确名称或已知别名才自动选择；器械名、肌群等模糊命中不猜动作。 */
export function exactMovementForEquipment(equipmentId, query) {
  const text = String(query || '').trim().toLowerCase()
  if (!text) return ''
  const matches = equipmentMoves(equipmentId).filter(id => [PRESET_BY_ID[id]?.name, ...movementAliases(id)]
    .some(name => name?.trim().toLowerCase() === text))
  return matches.length === 1 ? matches[0] : ''
}

export const equipmentStations = equipmentId => EQUIPMENT.filter(item => item.parentId === equipmentId)

/** 搜索/替换入口优先用真实子站，不同时列出聚合父站的同一个候选。
 * 搜索明确输入父站名称时仍保留父站入口。
 */
export function physicalEquipmentChoices(items, query = '') {
  const text = query.trim().toLowerCase()
  return items.filter(item => {
    if (text && item.name.toLowerCase().includes(text)) return true
    return !items.some(child => child.parentId === item.id)
  })
}
