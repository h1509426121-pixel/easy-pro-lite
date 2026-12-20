// 展示分类，绝不是动作归一化。所有成员保留自己的 ID、计重方式、历史、计划和指导。
import { canonicalMovementId, EQUIPMENT, PRESET_BY_ID, equipmentMoves } from './movements.js'
import { movementAliases } from './movementAliases.js'

export const MOVEMENT_FAMILIES = [
  ['cable-fly', 'low-fly', 'high-fly'],
  ['pull-up', 'chin-up', 'neutral-pull'],
  ['hanging-leg-raise', 'hanging-knee-raise', 'hanging-straight'],
  ['cable-curl', 'rope-curl'],
  ['dumbbell-row', 'prone-row'],
  ['farmers-walk', 'suitcase-carry'],
  ['push-up', 'incline-push'],
  ['bridge', 'single-bridge'],
].map(group => group.map(id => 'preset:' + id))

// 退出常规目录，不删除动作定义或器械支持关系。精确名称仍可重新使用原 ID。
export const ADDITIONAL_MOVEMENTS = new Set([
  'scapular-pull', 'hang', 'one-pulldown', 'front-cable',
  'woodchop', 'pallof', 'kickback', 'cable-abduction',
  'wrist', 'reverse-wrist', 'reverse-crunch', 'lying-raise', 'dead-bug', 'core-training',
].map(id => 'preset:' + id))

const familyById = new Map(MOVEMENT_FAMILIES.flatMap(group => group.map(id => [id, group[0]])))

export const isArchivedMovement = id => ADDITIONAL_MOVEMENTS.has(canonicalMovementId(id))
export const isMovementVariant = id => familyById.has(canonicalMovementId(id)) && familyById.get(canonicalMovementId(id)) !== canonicalMovementId(id)

/** 使用过或安排过的归档动作自动回到这个人的目录；不增加同步字段，不影响另一个人。 */
export function enabledArchiveIds(document, profileId) {
  const enabled = new Set()
  const add = id => { if (isArchivedMovement(id)) enabled.add(canonicalMovementId(id)) }
  for (const set of document?.sets || []) if (set.profileId === profileId) add(set.movementId)
  for (const scheme of document?.plans || []) {
    if (scheme.profileId !== profileId || scheme.archived || scheme.active === false) continue
    for (const day of Object.values(scheme.days || {})) for (const move of day?.moves || []) add(move.id)
    for (const move of scheme.moves || []) add(move.id)
  }
  return enabled
}
export const exactChoice = (option, query) => {
  const text = String(query || '').trim().toLowerCase()
  return Boolean(text) && [option.label, ...(option.aliases || [])].some(name => String(name || '').trim().toLowerCase() === text)
}
export function visibleMovementChoice(option, query = '', enabled = new Set(), preferred = '') {
  return !isArchivedMovement(option.movementId || option.value)
    || enabled.has(canonicalMovementId(option.movementId || option.value))
    || option.value === preferred || ['近期使用','已添加'].includes(option.badge)
    || exactChoice(option, query)
}

/** 普通首屏只呈现完整的一行或两行。选中项永远不会被折叠藏起。 */
export function previewFamilies(families, selectedKey, limit = 4) {
  const preview = families.slice(0, limit)
  const active = families.find(family => family.key === selectedKey)
  if (active && !preview.includes(active)) preview.splice(Math.min(preview.length, limit - 1), 1, active)
  return preview
}
export const compactPreviewLimit = (height, hasReplacement = false) => height < (hasReplacement ? 406 : 350) ? 2 : 4

/** 只对当前真实可选项分组；不会凭空增加某台器械不支持的变式。
 * 搜索状态则保持完整的平铺结果。最近练过的动作和精确选中的动作优先呈现。
 */
export function movementFamilies(items, { preferred = '', searching = false, revealPreferred = true, enabled = new Set(), scopedKey = () => '' } = {}) {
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
      additional: !searching && group.entries.every(item => isArchivedMovement(id(item)) && !enabled.has(id(item))) && (!revealPreferred || primary.value !== preferred) && !['近期使用','已添加'].includes(primary.badge),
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
