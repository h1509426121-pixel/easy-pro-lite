// 动作选择器只暴露真实训练部位，保留全部动作及原始动作 ID。
import { EQUIPMENT, PRESET_BY_ID, unifiedMovementCatalogEnabled, canonicalMovementId, trainingMovementKey, equipmentMoves } from '../core/movements.js'
import { movementAliases, movementKeywords, normalizeMovementSearchText } from '../core/movementAliases.js'
import { orderedSets } from '../core/setReference.js'
import { CATEGORY_NAMES, BODY_CATEGORY_ORDER, MOVEMENT_HINTS } from '../data/catalog.js'

// 这些核心预设没有器械动作指导，不能因此从腹部筛选里消失。
const CORE_MOVES = new Set(['preset:dead-bug', 'preset:plank', 'preset:bird-dog', 'preset:core-training'])
const partLabel = (option) => CATEGORY_NAMES[option.id === 'preset:farmers-walk' ? '臂' : (MOVEMENT_HINTS[option.name]?.[0] || PRESET_BY_ID[option.id]?.part || (CORE_MOVES.has(option.id) ? '腹' : ''))] || ''

// Common equipment terms describe training types, not a particular mapped gym.
const genericTypeTerms = (id, name) => {
  if (['preset:cable-fly','preset:low-fly','preset:high-fly','preset:face-pull','preset:woodchop','preset:pallof','preset:kickback'].includes(id) || /绳索/.test(name)) return ['绳索','龙门架','钢索','拉索','滑轮']
  if (/罗马椅/.test(name)) return ['罗马椅','挺身凳']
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
  'preset:barbell-romanian-deadlift':['RDL','罗马尼亚硬拉'],
  'preset:dumbbell-romanian-deadlift':['RDL','罗马尼亚硬拉'],
  'preset:smith-romanian-deadlift':['RDL','罗马尼亚硬拉'],
  'preset:dumbbell-shoulder-press':['肩部推举'],
  'preset:goblet-squat':['高脚杯深蹲','双手哑铃深蹲'],
  'preset:dumbbell-squat':['双手哑铃深蹲'],
  'preset:barbell-decline-press':['下斜卧推'],
  'preset:barbell-skull-crusher':['仰卧臂屈伸'],
  'preset:russian-twist':['坐姿转体'],
  'preset:triceps-pushdown':['绳索臂屈伸'],
  'preset:rope-extension':['绳索臂屈伸'],
  'preset:machine-calf-raise':['小腿提踵'],
  'preset:seated-calf-raise':['小腿提踵'],
}
// 标准动作库中的直接目标肌群。三头的简称不是小腿三头肌，
// 也不将仅协同发力的推胸或推肩算作手臂主训练。
const primaryArmMuscles = Object.fromEntries([
  ...['machine-curl','barbell-curl','dumbbell-curl','hammer-curl','cable-curl','rope-curl','equipment:eq-33b'].map(id=>[id.startsWith('equipment:')?id:'preset:'+id,'biceps']),
  ...['dumbbell-extension','triceps-pushdown','rope-extension','barbell-close-grip-press','barbell-skull-crusher','equipment:eq-02'].map(id=>[id.startsWith('equipment:')?id:'preset:'+id,'triceps']),
])
const shortArmQuery = new Map([
  ...['三头','三头肌','肱三头','肱三头肌'].map(q=>[q,'triceps']),
  ...['二头','二头肌','肱二头','肱二头肌'].map(q=>[q,'biceps']),
])
// 只影响部位目录初始顺序，不影响历史、计划身份和动作族成员。
// 先给常用核心动作，其他目录项仍能筛选/搜索到。
const commonRanks = new Map([
  'bench-press','dumbbell-bench-press','machine-chest-press','barbell-incline-press','dumbbell-incline-press','pec-deck-fly','cable-fly','push-up',
  'lat-pulldown','seated-cable-row','chest-supported-row','dumbbell-row','barbell-row','pull-up','assisted-pull-up','back-extension',
  'dumbbell-shoulder-press','machine-shoulder-press','dumbbell-lateral-raise','cable-lateral-raise','machine-reverse-fly','barbell-overhead-press','face-pull',
  'dumbbell-curl','hammer-curl','triceps-pushdown','barbell-curl','dumbbell-extension','machine-curl','rope-extension',
  'plank','crunch','sit-up','hanging-leg-raise','russian-twist','ab-wheel','cable-crunch','rope-crunch',
  'hip-abduction','barbell-hip-thrust','dumbbell-romanian-deadlift','barbell-romanian-deadlift','machine-hip-thrust','bridge','smith-hip-thrust',
  'barbell-squat','leg-press','leg-extension','seated-leg-curl','lying-leg-curl','goblet-squat','deadlift','dumbbell-bulgarian-split-squat','hack-squat',
].map((id,index)=>['preset:'+id,index]))
export const commonMovementRank = option => commonRanks.get(trainingMovementKey(option.movementId || option.value)) ?? Number.MAX_SAFE_INTEGER

// 可靠的检索等级只用于统一动作选择器；保留其它通用选择器和地图
// 搜索的原规则。不做拼音/任意字符近似，避免错荐其它动作。
export function trainingSearchRank(option,query) {
  const q = normalizeMovementSearchText(query)
  if (!q) return 1
  const label = normalizeMovementSearchText(option.label)
  const key = trainingMovementKey(option.movementId || option.value)
  const aliases = [...(option.aliases || []), ...(option.movementId ? movementAliases(key) : [])].map(normalizeMovementSearchText)
  const preferred = (option.preferredTerms || commonTrainingTerms[key] || []).map(normalizeMovementSearchText)
  const weak = [option.sub, ...(option.searchTerms || [])].filter(Boolean).map(normalizeMovementSearchText)
  if (label === q) return option.sub === '自定义动作' ? 590 : 600
  if (aliases.includes(q)) return 500
  if (shortArmQuery.has(q)) return (option.primaryArmMuscle || primaryArmMuscles[key]) === shortArmQuery.get(q) ? 470 : 0
  // 这些专有简称在本目录内明确指倒蹬机，不把举腿、提膝混入。
  if (q === '腿举' || q === '腿推') return key === 'preset:leg-press' ? 450 : 0
  if (preferred.includes(q)) return 450
  if (label.includes(q)) return 400
  if (aliases.some(term=>term.includes(q))) return 380
  if (preferred.some(term=>term.includes(q))) return 300
  if (weak.some(term=>term.includes(q))) return 200
  return 0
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
  return items.map(item => planned.has(key(item.value)) ? { ...item, disabled: true, ...(item.trainingChoice && item.badge === '近期使用' ? {recentlyUsed:true} : {}), badge: '已添加' } : item)
}

/** 把 movementOptions() 的 { id, name } 变成选择器选项，并给出部位筛选胶囊。 */
export function movementPickerOptions(options, { gymMode } = {}) {
  const shared = options.some(option => option?.trainingChoice)
  const generic = shared || unifiedMovementCatalogEnabled() || gymMode === 'generic'
  const normalizeName = normalizeMovementSearchText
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
    const preferredTerms = shared ? commonTrainingTerms[id] || [] : []
    const neutral = generic ? [...genericTypeTerms(id, option.name), ...(genericPartTerms[category] || []), ...preferredTerms] : []
    const searchTerms = [...new Set([...movementKeywords(id), ...neutral, ...equipment.flatMap(item => [item.name, item.actionName, ...(item.searchAliases || [])]).filter(Boolean)])]
    const customCollision = generic && option.id.startsWith('custom:') && builtInNames.has(normalizeName(option.name))
    return { value: option.id, label: option.name, category, ...(shared ? {trainingChoice:true, ...(preferredTerms.length ? {preferredTerms} : {}), ...(primaryArmMuscles[id] ? {primaryArmMuscle:primaryArmMuscles[id]} : {})} : {}), ...(generic ? { genericDiscovery: true } : {}), ...(customCollision ? { sub: '自定义动作' } : {}), ...(aliases.length ? { aliases } : {}), ...(searchTerms.length ? { searchTerms } : {}) }
  })
  const filters = BODY_CATEGORY_ORDER.map((part) => CATEGORY_NAMES[part]).filter((label) => label && items.some((item) => item.category === label))
  return { items, filters }
}
