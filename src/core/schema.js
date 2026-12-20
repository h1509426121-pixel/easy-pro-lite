// Schema 1 兼容模型：文档结构、记录工厂、导入导出与文档级操作。
// 原则：导入的 8 个数组逐对象原样保留（不排序、不补默认值、不改 updatedAt、不把 null 变 0）。

import { TEMPLATES, cloneTemplateDays } from '../data/planTemplates.js'
import { isoNow } from './date.js'

export const SCHEMA_VERSION = 1
export const TRAINING_ARRAYS = ['profiles', 'movements', 'sets', 'activities', 'sports', 'bodyStats', 'plans', 'correctionBackups']

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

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
  if (value._tombstones !== undefined && !isObject(value._tombstones)) return '备份字段 _tombstones 格式不正确'
  return ''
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

export function makeProfile(name) {
  return { id: newId(), name: String(name ?? '').trim() || '我' }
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

export function makeSet({ profileId, day, movementId, movementName, equipmentId = '', mode, weight = null, reps = null, perSide = false, note = '' }) {
  return {
    id: newId(),
    createdAt: setCreatedAt(),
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

export function makeBodyStat({ profileId, day, weight = null, bodyFat = null, skeletalMuscle = null, chest = null, waist = null, hips = null }) {
  const num = (v) => (Number.isFinite(v) ? v : null)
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
  const document = emptyDocument()
  for (const field of TRAINING_ARRAYS) {
    if (Array.isArray(value[field])) document[field] = value[field]
  }
  document._tombstones = isObject(value._tombstones) ? value._tombstones : {}
  return document
}

/**
 * 方案规范化与去重自愈（读盘、导入、云同步合并后统一执行）：
 * 1) 同一档案同一时刻只保留一套 active（多套时取 updatedAt 最新者；一套都没有时取首套）；
 * 2) 同一档案下名称、来源与 days 完全一致的重复副本只留最新一条，其余删除并写墓碑，避免云同步反复拉回。
 */
export function normalizeSchemes(document) {
  document = { ...document, plans: cleanPlanNames(document.plans) }
  const stamp = isoNow()
  const tombstones = { ...(document._tombstones ?? {}) }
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
    const groups = new Map()
    for (const scheme of schemes) {
      const key = JSON.stringify([scheme.name, scheme.source, scheme.days])
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(scheme)
    }
    const kept = []
    for (const group of groups.values()) {
      const sorted = [...group].sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)) || newer(a, b))
      kept.push(sorted[0])
      for (const extra of sorted.slice(1)) {
        removed.add(extra.id)
        tombstones[extra.id] = { kind: 'scheme', deleted: true, updatedAt: stamp }
      }
    }
    const actives = kept.filter((scheme) => scheme.active)
    activeId.set(profileId, (actives.length ? [...actives].sort(newer)[0] : [...kept].sort(newer)[0])?.id)
  }
  const plans = document.plans
    .filter((plan) => !removed.has(plan?.id))
    .map((plan) => (isObject(plan) && plan.entryType === 'planScheme' && activeId.has(plan.profileId) ? { ...plan, active: plan.id === activeId.get(plan.profileId) } : plan))
  return { ...document, plans, _tombstones: tombstones }
}

/** 每个档案保证有且只有一套当前方案；没有方案时建通用模板（确定性 ID，多设备不会各建一份）。 */
function ensureSchemes(document) {
  for (const profile of document.profiles) {
    if (!isObject(profile) || typeof profile.id !== 'string') continue
    const schemes = document.plans.filter((p) => isObject(p) && p.entryType === 'planScheme' && p.profileId === profile.id)
    if (schemes.length) continue
    const key = defaultTemplateKeyForName(profile.name)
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
  return JSON.stringify(out, null, 2)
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
