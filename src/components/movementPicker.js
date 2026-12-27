// 动作选择器只暴露真实训练部位，保留全部动作及原始动作 ID。
import { EQUIPMENT, PRESET_BY_ID, unifiedMovementCatalogEnabled, canonicalMovementId, trainingMovementKey, equipmentMoves } from '../core/movements.js'
import { movementAliases, movementKeywords } from '../core/movementAliases.js'
import { orderedSets } from '../core/setReference.js'
import { CATEGORY_NAMES, BODY_CATEGORY_ORDER, MOVEMENT_HINTS } from '../data/catalog.js'

// 这些核心预设没有器械动作指导，不能因此从腹部筛选里消失。
const CORE_MOVES = new Set(['preset:dead-bug', 'preset:plank', 'preset:bird-dog', 'preset:core-training'])
const partLabel = (option) => CATEGORY_NAMES[MOVEMENT_HINTS[option.name]?.[0] || PRESET_BY_ID[option.id]?.part || (CORE_MOVES.has(option.id) ? '腹' : '')] || ''

// Common equipment terms describe training types, not a particular mapped gym.
const genericTypeTerms = (id, name) => {
  if (['preset:cable-fly','preset:low-fly','preset:high-fly','preset:face-pull','preset:woodchop','preset:pallof','preset:kickback'].includes(id) || /绳索/.test(name)) return ['绳索','龙门架','钢索','拉索','滑轮']
  if (/史密斯/.test(name)) return ['史密斯机']
  if (/哑铃/.test(name)) return ['哑铃','自由重量']
  if (/杠铃/.test(name)) return ['杠铃','自由重量']
  return []
}
// Search only; these equipment colloquialisms must not silently merge identities.
const commonTrainingTerms = {
  'preset:pec-deck-fly':['夹胸机','蝴蝶夹胸'],
  'preset:leg-press':['蹬腿机','腿举机'],
  'preset:lat-pulldown':['下拉机','高位下拉机'],
  'preset:seated-cable-row':['坐姿划船'],
  'preset:machine-chest-press':['推胸机','胸推机'],
  'preset:machine-shoulder-press':['推肩机','肩推机'],
  'preset:hip-adduction':['夹腿机','大腿内侧'],
  'preset:hip-abduction':['开腿机','大腿外侧'],
}
const genericPartTerms = {
  胸部:['胸','胸肌'], 背部:['背','背肌'], 肩部:['肩','肩肌'], 手臂:['臂','手臂'],
  腹部:['腹','腹肌','核心'], 臀部:['臀','臀肌'], 腿部:['腿','腿部'],
}

/** 保留原有库顺序，只有当前人最近练过的最多四个动作提前；不读取未来记录。 */
export function recentMovementItems(items, sets, profileId, day, limit = 4) {
  const key = items.some(item => item.trainingChoice) ? trainingMovementKey : canonicalMovementId
  const byId = new Map(items.map(item => [key(item.value), item]))
  const seen = new Set()
  const recent = []
  const rows = orderedSets(sets.filter(set => set.profileId === profileId && set.day <= day))
    .sort((a, b) => a.day.localeCompare(b.day)).reverse()
  for (const set of rows) {
    const id = key(set.movementId)
    if (!byId.has(id) || seen.has(id)) continue
    seen.add(id)
    recent.push({ ...byId.get(id), badge: '近期使用' })
    if (recent.length >= limit) break
  }
  return [...recent, ...items.filter(item => !seen.has(key(item.value)))]
}

export function markPlannedItems(items, moves) {
  const key = items.some(item => item.trainingChoice) ? trainingMovementKey : canonicalMovementId
  const planned = new Set(moves.map(move => key(move.id)))
  return items.map(item => planned.has(key(item.value)) ? { ...item, disabled: true, badge: '已添加' } : item)
}

/** 把 movementOptions() 的 { id, name } 变成选择器选项，并给出部位筛选胶囊。 */
export function movementPickerOptions(options, { gymMode } = {}) {
  const shared = options.some(option => option?.trainingChoice)
  const generic = shared || unifiedMovementCatalogEnabled() || gymMode === 'generic'
  const normalizeName = name => String(name ?? '').trim().toLowerCase()
  // Imports may preserve incomplete historical movement definitions. Keep the
  // raw data, but do not let missing IDs become a selectable training target.
  const choices = generic ? options.filter(option => typeof option?.id === 'string' && option.id.trim() && typeof option.name === 'string' && option.name.trim()) : options
  const builtInNames = generic ? new Set(choices.filter(option => !option.id.startsWith('custom:'))
    .flatMap(option => [option.name, ...movementAliases(shared ? trainingMovementKey(option.id) : option.id)].map(normalizeName))) : new Set()
  const items = choices.map((option) => {
    const id = shared ? trainingMovementKey(option.id) : canonicalMovementId(option.id)
    const aliases = movementAliases(id)
    const category = partLabel({...option,id})
    const equipment = (shared ? gymMode === 'mapped' && option.trainingChoice === 'legacy' : !generic) ? EQUIPMENT.filter(item => equipmentMoves(item.id).includes(id) || option.id === 'equipment:' + item.id) : []
    const neutral = generic ? [...genericTypeTerms(id, option.name), ...(genericPartTerms[category] || []), ...(shared ? commonTrainingTerms[id] || [] : [])] : []
    const searchTerms = [...new Set([...movementKeywords(id), ...neutral, ...equipment.flatMap(item => [item.name, item.actionName, ...(item.searchAliases || [])]).filter(Boolean)])]
    const customCollision = generic && option.id.startsWith('custom:') && builtInNames.has(normalizeName(option.name))
    return { value: option.id, label: option.name, category, ...(shared ? {trainingChoice:true} : {}), ...(generic ? { genericDiscovery: true } : {}), ...(customCollision ? { sub: '自定义动作' } : {}), ...(aliases.length ? { aliases } : {}), ...(searchTerms.length ? { searchTerms } : {}) }
  })
  const filters = BODY_CATEGORY_ORDER.map((part) => CATEGORY_NAMES[part]).filter((label) => label && items.some((item) => item.category === label))
  return { items, filters }
}
