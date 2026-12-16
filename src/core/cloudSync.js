// 按条增量云备份：每条记录一行（kind + id + updatedAt + deleted），客户端不做整份文档合并。
// 时间规则：任何 ISO 时间戳都新于旧版不透明值（UUID / 32 位哈希）；同为 ISO 时新的胜出；旧值只有完全相同才算一致。
// 房间隔离：room_key = 用户自设口令的 SHA-256；不填口令的设备根本不联网。

import { cloneTemplateDays } from '../data/planTemplates.js'
import { emptyDocument, normalizeSchemes } from './schema.js'

export const CLOUD_KEY = 'easy-pro-cloud-v1'
export const KINDS = ['profile', 'movement', 'set', 'sport', 'body', 'scheme']
export const KIND_FIELD = { profile: 'profiles', movement: 'movements', set: 'sets', sport: 'sports', body: 'bodyStats', scheme: 'plans' }
export const PAGE_SIZE = 1000

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/

export const isIsoStamp = (value) => typeof value === 'string' && ISO.test(value)

/** incoming 是否严格新于 existing；旧版不透明值永远不会赢。 */
export function isNewer(incoming, existing) {
  if (!isIsoStamp(incoming)) return false
  if (!isIsoStamp(existing)) return true
  return Date.parse(incoming) > Date.parse(existing)
}

/** 档案与自定义动作自身没有 updatedAt，用本机时间戳旁路记录它们的版本。 */
export const stampKey = (kind, id) => `${kind}:${id}`

const isScheme = (entry) => Boolean(entry && entry.entryType === 'planScheme')

/** 文档拆成一条条记录与墓碑。 */
export function collectItems(document, stamps = {}) {
  const items = []
  const live = new Set()
  for (const kind of KINDS) {
    for (const row of document[KIND_FIELD[kind]]) {
      if (!row || typeof row.id !== 'string') continue
      if (kind === 'scheme' && !isScheme(row)) continue
      live.add(stampKey(kind, row.id))
      items.push({ kind, id: row.id, payload: row, deleted: false, updatedAt: row.updatedAt ?? stamps[stampKey(kind, row.id)] ?? '' })
    }
  }
  for (const [id, tomb] of Object.entries(document._tombstones ?? {})) {
    if (!tomb?.deleted || !KIND_FIELD[tomb.kind] || live.has(stampKey(tomb.kind, id))) continue
    items.push({ kind: tomb.kind, id, payload: null, deleted: true, updatedAt: tomb.updatedAt ?? stamps[stampKey(tomb.kind, id)] ?? '' })
  }
  return items
}

/** 待推送的增量：只有比上次成功推送更新的条目；首次同步（since 为空）推全部。 */
export function outbox(document, stamps = {}, since = '') {
  const items = collectItems(document, stamps)
  return since ? items.filter((item) => isNewer(item.updatedAt, since) || item.updatedAt === since) : items
}

function upsert(list, row) {
  const index = list.findIndex((entry) => entry.id === row.id)
  if (index < 0) return [...list, row]
  const next = [...list]
  next[index] = row
  return next
}

/** 删除一条并写墓碑；删档案连带删它的全部记录，墓碑统一用远端时间戳，避免来回翻转。 */
function dropItem(document, kind, id, stamp) {
  const tombstones = { ...(document._tombstones ?? {}), [id]: { kind, deleted: true, updatedAt: stamp } }
  let next = { ...document, [KIND_FIELD[kind]]: document[KIND_FIELD[kind]].filter((entry) => entry.id !== id), _tombstones: tombstones }
  if (kind !== 'profile') return next
  for (const child of ['set', 'sport', 'body', 'scheme']) {
    const field = KIND_FIELD[child]
    for (const entry of next[field]) {
      if (entry.profileId === id) tombstones[entry.id] = { kind: child, deleted: true, updatedAt: stamp }
    }
    next = { ...next, [field]: next[field].filter((entry) => entry.profileId !== id) }
  }
  return next
}

/** 逐条套用远端增量：远端更新的覆盖本机，本机更新的保持不动。 */
export function applyRemote(document, rows, stamps = {}) {
  let next = document
  let nextStamps = stamps
  let changed = false
  for (const row of rows) {
    const field = KIND_FIELD[row.kind]
    if (!field || typeof row.item_id !== 'string') continue
    const key = stampKey(row.kind, row.item_id)
    const remote = row.updated_at || ''
    const local = next[field].find((entry) => entry.id === row.item_id)
    const tomb = next._tombstones?.[row.item_id]
    if (row.deleted) {
      if (local && isNewer(remote, local.updatedAt ?? nextStamps[key] ?? '')) {
        next = dropItem(next, row.kind, row.item_id, remote)
        changed = true
      } else if (!local && isNewer(remote, tomb?.updatedAt || '')) {
        next = { ...next, _tombstones: { ...next._tombstones, [row.item_id]: { kind: row.kind, deleted: true, updatedAt: remote } } }
        changed = true
      }
      continue
    }
    const payload = row.payload
    if (!payload || typeof payload !== 'object' || payload.id !== row.item_id) continue
    if (tomb && !isNewer(remote, tomb.updatedAt || '')) continue
    if (local && !isNewer(remote, local.updatedAt ?? nextStamps[key] ?? '')) continue
    const tombstones = { ...(next._tombstones ?? {}) }
    delete tombstones[row.item_id]
    next = { ...next, [field]: upsert(next[field], payload), _tombstones: tombstones }
    if (payload.updatedAt === undefined) nextStamps = { ...nextStamps, [key]: remote }
    changed = true
  }
  // 合并后统一规范化：多套生效或完全重复的方案在这里去重并写墓碑。
  const before = next.plans.map((plan) => `${plan.id}:${plan.active ? 1 : 0}`).join('|')
  const normalized = normalizeSchemes(next)
  const after = normalized.plans.map((plan) => `${plan.id}:${plan.active ? 1 : 0}`).join('|')
  return { document: normalized, stamps: nextStamps, changed: changed || before !== after }
}

/** 全新设备（只有空白档案「我」和默认通用周计划）加入已有房间时，直接采用房间内容。 */
export function isPristineDevice(document) {
  const [profile, ...rest] = document.profiles
  if (rest.length || profile?.name !== '我') return false
  if (document.sets.length || document.sports.length || document.bodyStats.length || document.movements.length) return false
  const schemes = document.plans.filter((entry) => entry.profileId === profile.id)
  if (schemes.length !== 1 || schemes[0].source !== 'balanced' || !schemes[0].active) return false
  return JSON.stringify(schemes[0].days) === JSON.stringify(cloneTemplateDays('balanced'))
}

async function rpc({ endpoint, anonKey, name, body, fetchImpl }) {
  const response = await fetchImpl(`${String(endpoint).replace(/\/+$/, '')}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`云同步请求失败（${response.status}）`)
  return response.json()
}

/** 拉取 rev 游标之后的增量；单页到上限时继续翻页。 */
export async function pull({ endpoint, anonKey, roomKey, cursor = 0, fetchImpl = fetch }) {
  const rows = []
  let rev = cursor
  for (let page = 0; page < 50; page += 1) {
    const batch = await rpc({ endpoint, anonKey, name: 'easy_lite_pull', body: { p_room_key: roomKey, p_rev: rev }, fetchImpl })
    if (!Array.isArray(batch)) throw new Error('云同步返回格式不正确')
    rows.push(...batch)
    rev = batch.reduce((max, row) => Math.max(max, Number(row.rev) || 0), rev)
    if (batch.length < PAGE_SIZE) break
  }
  return { rows, cursor: rev }
}

export async function push({ endpoint, anonKey, roomKey, items, fetchImpl = fetch }) {
  return rpc({ endpoint, anonKey, name: 'easy_lite_push', body: { p_room_key: roomKey, p_items: items }, fetchImpl })
}

/** 一次同步 = 先拉后推：远端增量逐条套用，本机增量逐条上传，冲突一律由时间规则裁决。 */
export async function syncOnce({ endpoint, anonKey, roomKey, document, cursor = 0, lastPushAt = '', stamps = {}, fetchImpl = fetch }) {
  if (!endpoint || !anonKey || !roomKey) throw new Error('云备份还没有配置完整')
  const startedAt = new Date().toISOString()
  const pulled = await pull({ endpoint, anonKey, roomKey, cursor, fetchImpl })
  const adopt = isPristineDevice(document) && pulled.rows.some((row) => row.kind === 'profile' && !row.deleted)
  const merged = applyRemote(adopt ? emptyDocument() : document, pulled.rows, stamps)
  const items = adopt ? [] : outbox(merged.document, merged.stamps, lastPushAt)
  const pushed = items.length ? await push({ endpoint, anonKey, roomKey, items, fetchImpl }) : { applied: 0, kept: 0 }
  return {
    document: merged.document,
    changed: merged.changed,
    pushed: Number(pushed?.applied) || 0,
    pulled: pulled.rows.length,
    progress: { cursor: pulled.cursor, lastPushAt: startedAt, stamps: merged.stamps },
  }
}

export async function roomKeyFromPassphrase(passphrase) {
  const text = String(passphrase ?? '').trim()
  if (!text) return ''
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export const emptyCloudState = () => ({ endpoint: '', anonKey: '', roomKey: '', cursor: 0, lastPushAt: '', stamps: {} })

export function loadCloudState(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(CLOUD_KEY) || 'null')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyCloudState()
    return { ...emptyCloudState(), ...parsed, stamps: parsed.stamps && typeof parsed.stamps === 'object' ? parsed.stamps : {} }
  } catch {
    return emptyCloudState()
  }
}

export function saveCloudState(storage, state) {
  const raw = JSON.stringify(state)
  storage.setItem(CLOUD_KEY, raw)
  if (storage.getItem(CLOUD_KEY) !== raw) throw new Error('云备份设置写入校验失败')
}

/** 单客户端串行同步。请求期间本机文档或同步配置有变化，旧结果不得回写或推进游标。 */
export function createSyncRunner({ snapshot, run, apply, onStart = () => {}, onError = () => {}, onFinish = () => {} }) {
  let running = false
  let pending = false
  return async function request() {
    pending = true
    if (running) return
    running = true
    try {
      while (pending) {
        pending = false
        const before = snapshot()
        if (!before.config.roomKey) break
        onStart()
        try {
          const result = await run(before)
          const current = snapshot()
          if (current.config !== before.config || current.document !== before.document) {
            pending = Boolean(current.config.roomKey)
            continue
          }
          apply(result, before)
        } catch (error) {
          const current = snapshot()
          if (current.config === before.config) onError(error)
        } finally {
          onFinish()
        }
      }
    } finally {
      running = false
    }
  }
}
