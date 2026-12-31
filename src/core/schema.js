import { loadContextOf } from './loadContext.js'
import { validatePersonalGymMap } from './personalGymMap.js'
// Schema 1 兼容模型：文档结构、记录工厂、导入导出与文档级操作。
// 原则：导入的 8 个数组逐对象原样保留（不排序、不补默认值、不改 updatedAt、不把 null 变 0）。

import { TEMPLATES, cloneTemplateDays } from '../data/planTemplates.js'
import { isoNow } from './date.js'
import { isIsoStamp } from './syncVersion.js'
import { sanitizeSetCaptureFields } from './trainingMetricsMeta.js'

export const SCHEMA_VERSION = 1
export const TRAINING_ARRAYS = ['profiles', 'movements', 'sets', 'activities', 'sports', 'bodyStats', 'plans', 'correctionBackups']

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

// 同步待传与旁路版本只记录行标识，不保存空间地址、房间口令或密钥。
// 恢复备份仍默认离线；保留此元数据避免连接房间时悄悄丢掉尚未确认的本机修改。
const SYNC_KINDS = new Set(['profile', 'movement', 'set', 'sport', 'body', 'scheme'])
const SIDE_VERSION_KINDS = new Set(['profile', 'movement'])
const SAFE_TEXT = /^[^\x00-\x1F\x7F]*$/
function validSyncKey(key, allowed) {
  const colon = key.indexOf(':')
  const id = key.slice(colon + 1)
  return colon > 0 && allowed.has(key.slice(0, colon)) && id.trim().length > 0
    && id.length <= 1024 && SAFE_TEXT.test(id)
}
function validSideVersion(value) {
  // 旧房间也可能存空字符串、UUID、哈希等不透明版本。形似 ISO 的值则需要严格有效。
  return typeof value === 'string' && value.length <= 256 && SAFE_TEXT.test(value)
    && (!/^\d{4}-\d{2}-\d{2}[Tt ]/.test(value) || isIsoStamp(value))
}
export function validateSyncMetadata(value) {
  if (value._syncPending !== undefined && (!isObject(value._syncPending) ||
    Object.entries(value._syncPending).some(([key, pending]) => !validSyncKey(key, SYNC_KINDS) || pending !== true))) {
    return '备份同步待确认记录格式不正确，请核对原件'
  }
  if (value._syncVersions !== undefined && (!isObject(value._syncVersions) ||
    Object.entries(value._syncVersions).some(([key, version]) => !validSyncKey(key, SIDE_VERSION_KINDS) || !validSideVersion(version)))) {
    return '备份同步记录版本格式不正确，请核对原件'
  }
  return ''
}

function copyBackupSyncMetadata(target, source) {
  for (const field of ['_syncPending', '_syncVersions']) {
    if (Object.hasOwn(source, field)) target[field] = source[field]
  }
  return target
}

export function validCalendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value + 'T00:00:00Z')
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

function validSchemeShape(plan) {
  if (plan.entryType !== 'planScheme' || plan.days === undefined) return true
  return isObject(plan.days) && Object.values(plan.days).every(day => isObject(day)
    && (day.moves === undefined || (Array.isArray(day.moves)
      && day.moves.every(move => isObject(move) && typeof move.id === 'string' && Boolean(move.id.trim())))))
}

export function newId() {
  const c = globalThis.crypto
  if (c?.randomUUID) return c.randomUUID()
  if (c?.getRandomValues) {
    const bytes = new Uint8Array(16)
    c.getRandomValues(bytes)
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 18)}`.slice(0, 32)
}

export function emptyDocument() {
  return {
    _schemaVersion: SCHEMA_VERSION,
    profiles: [],
    movements: [],
    sets: [],
    activities: [],
    sports: [],
    bodyStats: [],
    plans: [],
    correctionBackups: [],
    _tombstones: {},
  }
}

/** 与旧版 validTrainingPayload 同口径；返回空串表示通过。 */
export function validateDocument(value) {
  if (!isObject(value)) return '备份格式不正确'
  if (value._schemaVersion !== undefined && value._schemaVersion !== SCHEMA_VERSION) return '备份版本不兼容'
  for (const field of TRAINING_ARRAYS) {
    if (value[field] !== undefined && (!Array.isArray(value[field]) || value[field].some(row => !isObject(row)))) return `备份字段 ${field} 格式不正确`
  }
  if (value.profiles?.some(p => typeof p.id !== 'string' || !p.id.trim() || typeof p.name !== 'string')) return '备份训练人缺少有效的 ID 或文字姓名；请核对文件，本机数据未替换'
  if (value.profiles?.some(p => Object.hasOwn(p,'gymMap') && (p.gymMode !== 'generic' || !validatePersonalGymMap(p.gymMap)))) return '健身房地图数据异常，请核对备份；训练记录未替换'
  if (value.profiles && new Set(value.profiles.map(p => p.id)).size !== value.profiles.length) return '备份训练人 ID 重复，请核对原件'
  for (const field of ['sets', 'sports', 'bodyStats']) {
    if (value[field]?.some(row => row.day !== undefined && !validCalendarDay(row.day))) return '备份记录日期不正确，请核对原件'
  }
  if (value.plans?.some(plan => !validSchemeShape(plan))) return '备份周计划动作格式不正确，请核对原件'
  if (value._tombstones !== undefined && !isObject(value._tombstones)) return '备份字段 _tombstones 格式不正确'
  return validateSyncMetadata(value)

}

export const defaultTemplateKeyForName = () => 'balanced'

// 仅迁移这次有明确前后关系的旧计划。保留原始日期、内容与历史引用。
function cleanPlanNames(plans) {
  const pairs = new Map([['何 · 肩胸强化', '何 · 力量'], ['玉 · 臀腿强化', '玉 · 均衡']])
  const retired = new Set()
  const renamed = new Set()
  for (const plan of plans) {
    if (plan?.entryType !== 'planScheme' || !plan.weekStart || !plan.previousSchemeId || (!pairs.has(plan.name) && plan.name !== '全身训练')) continue
    const old = plans.find(p => p?.entryType === 'planScheme' && p.profileId === plan.profileId && p.id === plan.previousSchemeId)
    if (old && (old.name === pairs.get(plan.name) || (plan.name === '全身训练' && [...pairs.values()].includes(old.name))) && !old.active) retired.add(old)
    if (old && pairs.has(plan.name)) renamed.add(plan)
  }
  return plans.map(p => retired.has(p) ? { ...p, archived: true } : renamed.has(p) ? { ...p, name: '全身训练' } : p)
}

// ---------- 记录工厂 ----------

// Fresh local profile IDs must keep the same UUID shape in Android WebView
// where randomUUID can be unavailable but getRandomValues still works.
// Existing stored IDs are never regenerated. Local IDs are not credentials.
function localProfileId(){
  const c=globalThis.crypto
  if(c?.randomUUID)return c.randomUUID()
  const bytes=new Uint8Array(16)
  if(c?.getRandomValues)c.getRandomValues(bytes)
  else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256)
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128
  const h=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('')
  return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)
}
export function makeProfile(name) {
  return { id: localProfileId(), name: String(name ?? '').trim() || '我' }
}

/** 自定义动作：只有 id 与 name（Schema-1 原样，不加多余字段）；没有时间戳，云同步靠 touch('movement', id) 记一笔。 */
export function makeMovement(name) {
  return { id: `custom:${newId()}`, name: String(name ?? '').trim() }
}

// 创建时间只用于新记录的稳定组序；同一毫秒内连续记组也保持先后顺序。
let lastSetCreatedAt = 0
function setCreatedAt() {
  lastSetCreatedAt = Math.max(Date.now(), lastSetCreatedAt + 1)
  return new Date(lastSetCreatedAt).toISOString()
}

export function makeSet({ profileId, day, movementId, movementName, equipmentId = '', mode, weight = null, reps = null, perSide = false, note = '', loadContext, planSlotId, planIntentVersion, ...rest }) {
  const context = loadContextOf({ movementId, equipmentId, mode, loadContext })
  const createdAt = setCreatedAt()
  const extra = sanitizeSetCaptureFields(rest)
  return {
    id: newId(),
    createdAt,
    profileId,
    day,
    movementId,
    movementName: movementName || '',
    equipmentId: equipmentId || '',
    mode,
    weight: Number.isFinite(weight) ? weight : null,
    reps: Number.isInteger(reps) ? reps : null,
    perSide: Boolean(perSide),
    note: note || '',
    ...(context ? { loadContext: context } : {}),
    ...(planIntentVersion === 1 ? { planIntentVersion: 1 } : {}),
    ...(planSlotId === null || (typeof planSlotId === 'string' && planSlotId.length > 0 && planSlotId.length <= 1024) ? { planSlotId } : planIntentVersion === 1 ? { planSlotId: null } : {}),
    ...extra,
    updatedAt: isoNow(),
  }
}

export function makeSport({ profileId, day, sportName, duration = null, intensity = '', note = '' }) {
  return {
    id: `sport:${newId()}`,
    profileId,
    day,
    sportName: String(sportName ?? '').trim(),
    duration: Number.isFinite(duration) ? duration : null,
    intensity: intensity || '',
    note: note || '',
    updatedAt: isoNow(),
  }
}

export const BODY_EXTRA_NUMERIC_FIELDS = ['height', 'leanMass', 'fatMass', 'bodyWater', 'bmr', 'visceralFat', 'arm', 'thigh', 'calf', 'neck']
export const BODY_EXTRA_TEXT_FIELDS = ['measureDevice', 'measuredAt', 'measureCondition', 'dataSource']

export function makeBodyStat({ profileId, day, weight = null, bodyFat = null, skeletalMuscle = null, chest = null, waist = null, hips = null, ...rest }) {
  const num = (v) => (Number.isFinite(v) ? v : null)
  const extra = {}
  for (const key of BODY_EXTRA_NUMERIC_FIELDS) {
    if (Object.hasOwn(rest, key) && Number.isFinite(rest[key]) && rest[key] >= 0) extra[key] = rest[key]
  }
  for (const key of BODY_EXTRA_TEXT_FIELDS) {
    if (typeof rest[key] === 'string' && rest[key].trim()) extra[key] = rest[key].trim().slice(0, 128)
  }
  return {
    id: `body:${profileId}:${day}`,
    profileId,
    day,
    weight: num(weight),
    bodyFat: num(bodyFat),
    skeletalMuscle: num(skeletalMuscle),
    chest: num(chest),
    waist: num(waist),
    hips: num(hips),
    ...extra,
    updatedAt: isoNow(),
  }
}

export function makeScheme({ id = '', profileId, name, days, source = 'custom', active = false }) {
  return {
    id: id || `scheme:${newId()}`,
    entryType: 'planScheme',
    profileId,
    name: String(name ?? '').trim() || '周计划',
    days,
    source,
    active: Boolean(active),
    updatedAt: isoNow(),
  }
}

// ---------- 导入 / 导出 ----------

export function parseBackup(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('备份内容为空')
  let value
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('不是有效的 JSON 备份文件')
  }
  const error = validateDocument(value)
  if (error) throw new Error(error)
  // 字段校验允许旧版缺省集合，但任意 JSON（例如 AI 计划）不能作为整库备份。
  if (!TRAINING_ARRAYS.some(field => Array.isArray(value[field]))) throw new Error('不是训练数据备份：缺少训练数据集合')
  // 旧版可以省略空集合，但有归属的记录没有档案时，新建「我」不会让它们出现在任何人的历史里。
  // 只约束用户发起的整库替换；不对已有本机数据猜测、重写或删除归属。
  const profileIds = new Set((value.profiles || []).map(profile => profile.id))
  if (['sets', 'sports', 'bodyStats', 'plans'].some(field =>
    value[field]?.some(row => typeof row.profileId === 'string' && row.profileId.length > 0 && !profileIds.has(row.profileId)))) {
    throw new Error('备份含有个人记录却缺少对应的训练人档案。请使用包含训练人的完整备份；本机数据未替换。')
  }
  const document = emptyDocument()
  for (const field of TRAINING_ARRAYS) {
    if (Array.isArray(value[field])) document[field] = value[field]
  }
  document._tombstones = isObject(value._tombstones) ? value._tombstones : {}
  return copyBackupSyncMetadata(document, value)
}

/**
 * 方案规范化与去重自愈（读盘、导入、云同步合并后统一执行）：
 * 1) 同一档案同一时刻只保留一套 active（多套或零套时按更新时间、稳定 ID 决定）；
 * 2) 只归一同一实体 ID 的重复行；同名同内容也可能是独立方案或历史前驱，不得据此删除。
 */
export function normalizeSchemes(document) {
  // 规范化按行处理；调用方的内存数组可能两次引用了同一个方案对象。
  const plansByRow = cleanPlanNames(document.plans).map(plan => plan?.entryType === 'planScheme' ? { ...plan } : plan)
  document = { ...document, plans: plansByRow }
  const byProfile = new Map()
  for (const plan of document.plans) {
    if (!isObject(plan) || plan.archived || plan.entryType !== 'planScheme' || typeof plan.profileId !== 'string') continue
    if (!byProfile.has(plan.profileId)) byProfile.set(plan.profileId, [])
    byProfile.get(plan.profileId).push(plan)
  }
  const removed = new Set()
  const activeId = new Map()
  const newer = (a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))
  for (const [profileId, schemes] of byProfile) {
    const seenIds = new Set()
    const kept = []
    for (const scheme of [...schemes].sort((a, b) => newer(a, b) || Number(Boolean(b.active)) - Number(Boolean(a.active)))) {
      if (scheme.id && seenIds.has(scheme.id)) { removed.add(scheme); continue }
      if (scheme.id) seenIds.add(scheme.id)
      kept.push(scheme)
    }
    const candidates = kept.filter(scheme => scheme.active)
    // 两台设备的行顺序可以不同；相同时间用稳定 ID 打破平局。
    const prefer = (a, b) => newer(a, b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    activeId.set(profileId, (candidates.length ? candidates : kept).sort(prefer)[0]?.id)
  }
  const plans = document.plans.filter(plan => !removed.has(plan))
    .map((plan) => (isObject(plan) && !plan.archived && plan.entryType === 'planScheme' && activeId.has(plan.profileId) ? { ...plan, active: plan.id === activeId.get(plan.profileId) } : plan))
  // 归一同一实体的重复行不是删除操作。只保留显式的删除墓碑。
  return { ...document, plans, _tombstones: document._tombstones ?? {} }
}

/** 每个档案保证有且只有一套当前方案；没有方案时建通用模板（确定性 ID，多设备不会各建一份）。 */
function ensureSchemes(document) {
  for (const profile of document.profiles) {
    if (!isObject(profile) || typeof profile.id !== 'string') continue
    const schemes = document.plans.filter((p) => isObject(p) && p.entryType === 'planScheme' && p.profileId === profile.id)
    if (schemes.length) continue
    const key = profile.gymMode==='generic'?'blank':defaultTemplateKeyForName(profile.name)
    document.plans.push(
      makeScheme({ id: `scheme:default:${profile.id}`, profileId: profile.id, name: TEMPLATES[key].name, days: cloneTemplateDays(key), source: key, active: true }),
    )
  }
  return normalizeSchemes(document)
}

export function importBackup(text) {
  return ensureSchemes(parseBackup(text))
}

export function exportBackup(document) {
  const out = { _schemaVersion: SCHEMA_VERSION }
  for (const field of TRAINING_ARRAYS) out[field] = document[field] ?? []
  out._tombstones = document._tombstones ?? {}
  return JSON.stringify(copyBackupSyncMetadata(out, document), null, 2)
}

export function summarize(document) {
  const profiles = document.profiles.map((profile) => {
    const sets = document.sets.filter((s) => s.profileId === profile.id)
    return {
      id: profile.id,
      name: profile.name,
      sets: sets.length,
      days: new Set(sets.map((s) => s.day)).size,
      sports: document.sports.filter((s) => s.profileId === profile.id).length,
      bodyStats: document.bodyStats.filter((s) => s.profileId === profile.id).length,
    }
  })
  return {
    profiles,
    movements: document.movements.length,
    sets: document.sets.length,
    sports: document.sports.length,
    bodyStats: document.bodyStats.length,
    plans: document.plans.length,
  }
}

export function newDeviceDocument() {
  const profile = makeProfile('我')
  const document = emptyDocument()
  document.profiles.push(profile)
  document.plans.push(
    makeScheme({ id: `scheme:default:${profile.id}`, profileId: profile.id, name: TEMPLATES.balanced.name, days: cloneTemplateDays('balanced'), source: 'balanced', active: true }),
  )
  return document
}

// ---------- 文档级操作（不可变更新） ----------

const withArray = (document, field, next) => ({ ...document, [field]: next })

function tombstone(document, kind, id) {
  return { ...document, _tombstones: { ...(document._tombstones ?? {}), [id]: { kind, deleted: true, updatedAt: isoNow() } } }
}

export function withSet(document, set) {
  const index = document.sets.findIndex((s) => s.id === set.id)
  if (index < 0) return withArray(document, 'sets', [...document.sets, set])
  const next = [...document.sets]
  next[index] = set
  return withArray(document, 'sets', next)
}

export function patchSet(document, id, patch) {
  const old = document.sets.find((s) => s.id === id)
  if (!old) return document
  return withSet(document, { ...old, ...patch, id: old.id, updatedAt: isoNow() })
}

export function withoutRecord(document, kind, id) {
  const field = { set: 'sets', sport: 'sports', body: 'bodyStats' }[kind]
  if (!field) return document
  const next = document[field].filter((r) => r.id !== id)
  if (next.length === document[field].length) return document
  return tombstone(withArray(document, field, next), kind, id)
}

export function withSport(document, sport) {
  const index = document.sports.findIndex((s) => s.id === sport.id)
  if (index < 0) return withArray(document, 'sports', [...document.sports, sport])
  const next = [...document.sports]
  next[index] = sport
  return withArray(document, 'sports', next)
}

export function withBodyStat(document, stat) {
  const index = document.bodyStats.findIndex((s) => s.id === stat.id)
  if (index < 0) return withArray(document, 'bodyStats', [...document.bodyStats, stat])
  const next = [...document.bodyStats]
  next[index] = stat
  return withArray(document, 'bodyStats', next)
}

export function withProfile(document, profile) {
  const index = document.profiles.findIndex((p) => p.id === profile.id)
  if (index < 0) return withArray(document, 'profiles', [...document.profiles, profile])
  const next = [...document.profiles]
  next[index] = profile
  return withArray(document, 'profiles', next)
}

export function withMovement(document, movement) {
  const index = document.movements.findIndex((m) => m.id === movement.id)
  if (index < 0) return withArray(document, 'movements', [...document.movements, movement])
  const next = [...document.movements]
  next[index] = movement
  return withArray(document, 'movements', next)
}

export function countProfileRecords(document, profileId) {
  return {
    sets: document.sets.filter((s) => s.profileId === profileId).length,
    sports: document.sports.filter((s) => s.profileId === profileId).length,
    bodyStats: document.bodyStats.filter((s) => s.profileId === profileId).length,
    plans: document.plans.filter((p) => p.profileId === profileId).length,
  }
}

/** 删除档案并连带删除其全部记录，逐条写墓碑。 */
export function withoutProfile(document, profileId) {
  const drop = (rows) => rows.filter((r) => r.profileId !== profileId)
  let next = {
    ...document,
    profiles: document.profiles.filter((p) => p.id !== profileId),
    sets: drop(document.sets),
    sports: drop(document.sports),
    bodyStats: drop(document.bodyStats),
    plans: drop(document.plans),
  }
  const tombstones = { ...(next._tombstones ?? {}) }
  const stamp = isoNow()
  const mark = (rows, kind) => rows.filter((r) => r.profileId === profileId).forEach((r) => (tombstones[r.id] = { kind, deleted: true, updatedAt: stamp }))
  mark(document.sets, 'set')
  mark(document.sports, 'sport')
  mark(document.bodyStats, 'body')
  mark(document.plans, 'scheme')
  tombstones[profileId] = { kind: 'profile', deleted: true, updatedAt: stamp }
  next._tombstones = tombstones
  return next
}
