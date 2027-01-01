// 按条增量云备份：每条记录一行（kind + id + updatedAt + deleted），客户端不做整份文档合并。
// 时间规则：任何 ISO 时间戳都新于旧版不透明值（UUID / 32 位哈希）；同为 ISO 时新的胜出；旧值只有完全相同才算一致。
// 房间隔离：room_key = 用户自设口令的 SHA-256；不填口令的设备根本不联网。

import { validateCloudConfig } from './cloudConfig.js'
import { ISO_STAMP_PATTERN, isIsoStamp, parsedStamp } from './syncVersion.js'
export { isIsoStamp } from './syncVersion.js'
import { orphanRecoveries, preserveOrphan } from './orphanRecovery.js'
import { TEMPLATES, cloneTemplateDays } from '../data/planTemplates.js'
import { SCHEMA_VERSION, TRAINING_ARRAYS, emptyDocument, normalizeSchemes, validateDocument, validateSyncMetadata } from './schema.js'

export const CLOUD_KEY = 'easy-pro-cloud-v1'
export const KINDS = ['profile', 'movement', 'set', 'sport', 'body', 'scheme']
export const KIND_FIELD = { profile: 'profiles', movement: 'movements', set: 'sets', sport: 'sports', body: 'bodyStats', scheme: 'plans' }
export const PAGE_SIZE = 1000

const compareParsed = (a, b) => a.seconds - b.seconds || a.micros - b.micros
const sameCommittedStamp = (a, b) => {
  const incoming = parsedStamp(a), existing = parsedStamp(b)
  return incoming !== null && existing !== null && compareParsed(incoming, existing) === 0
}

function assertValidStamp(value) {
  // 保留旧 UUID/哈希的语义，但不能把形似 ISO、实为无效日期的值发给 SQL cast，
  // 或推进游标并吞掉该条异常云记录。
  if (typeof value === 'string' && ISO_STAMP_PATTERN.test(value) && !isIsoStamp(value)) {
    throw new Error('同步记录的时间格式无效，进度未保存，请核对记录或版本后重试')
  }
}

/** incoming 是否严格新于 existing；旧版不透明值永远不会赢。 */
export function isNewer(incoming, existing) {
  const a = parsedStamp(incoming), b = parsedStamp(existing)
  return a !== null && (b === null || compareParsed(a, b) > 0)
}

/** 档案与自定义动作自身通常没有 updatedAt，用本机时间戳旁路记录它们的版本。 */
export const stampKey = (kind, id) => `${kind}:${id}`
const hasSideVersion = kind => kind === 'profile' || kind === 'movement'
function liveVersion(document, kind, row, stamps, key = stampKey(kind, row.id)) {
  const durable = document._syncVersions?.[key]
  if (hasSideVersion(kind) && typeof durable === 'string') return durable
  const side = stamps[key]
  // 旧备份可以自带任意 updatedAt；touch/已接受的服务器外层更新日期才是权威。
  // 不取两者最大值：否则夹带未来日期的旧 payload 会永久挡住后续云版本。
  if (hasSideVersion(kind) && typeof side === 'string') return side
  return row.updatedAt ?? side ?? ''
}

const isScheme = (entry) => Boolean(entry && entry.entryType === 'planScheme')
const CHILD_KINDS = ['set', 'sport', 'body', 'scheme']
const pendingChild = (document, kind, id) => document._syncPending?.[stampKey(kind,id)] === true
function preserveLocalOrphan(document,kind,row,version,ownerDeletedAt,childDeletedAt) {
  const preserved = preserveOrphan(document,kind,row,version,ownerDeletedAt,childDeletedAt)
  // 本机待传版本已经逐字保全于恢复原件且不再是活动记录，避免残留无对应实体的待传标记。
  if (!pendingChild(preserved,kind,row.id)) return preserved
  const pending = {...preserved._syncPending}
  delete pending[stampKey(kind,row.id)]
  return {...preserved,_syncPending:pending}
}
const atLeast = (a, b) => a === b || sameCommittedStamp(a, b) || isNewer(a, b)
const childTomb = (document, kind, id) => {
  const tomb = document._tombstones?.[id]
  return tomb?.kind === kind && tomb.deleted ? tomb : undefined
}
const deletedOwner = (document, row) => {
  const owner = row?.profileId
  return typeof owner === 'string' && owner && !document.profiles.some(profile => profile.id === owner)
    ? childTomb(document, 'profile', owner) : undefined
}

const canonicalPayload = value => JSON.stringify(value, (_, entry) =>
  entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]]))
    : entry)
const samePayload = (a, b) => a === b || canonicalPayload(a) === canonicalPayload(b)
const pendingKey = (document, key) => document._syncPending?.[key] === true

const crossKindError = () => new Error('旧版记录中不同类别使用同一编号，删除标记可能互相覆盖。已停止本次操作，请先导出备份并核对这些记录。')
const pendingIdentityError = () => new Error('本机有待同步编号缺少对应记录或删除标记。已暂停同步，请保留本机数据并导出备份核对。')
const validTomb = tomb => tomb?.deleted === true && KINDS.includes(tomb.kind)

function eachSyncLive(document, visit) {
  for (const kind of KINDS) for (const row of document[KIND_FIELD[kind]] ?? []) {
    if (row && typeof row.id === 'string' && (kind !== 'scheme' || isScheme(row))) visit(kind,row)
  }
}
function addIdentity(index, id, kind) {
  if (!index.has(id)) index.set(id,new Set())
  index.get(id).add(kind)
}
function liveIdentityIndex(document) {
  const index = new Map()
  eachSyncLive(document,(kind,row) => addIdentity(index,row.id,kind))
  return index
}
const otherKind = (index,id,kind) => [...(index.get(id) ?? [])].some(value => value !== kind)

/** 当前 schema 的墓碑按裸 id 保存（云端却按 kind+id 保存）。
 * 允许旧备份里正常的跨类别同 id 活记录，但若生成墓碑/覆盖墓碑会丢失其中一条，
 * 必须在本机持久提交前拒绝；不猜测改 ID，也不修改原始记录。 */
function assertLocalTombstoneSafety(previous, next) {
  const priorTombs = previous._tombstones ?? {}, nextTombs = next._tombstones ?? {}
  if (!Object.keys(priorTombs).length && !Object.keys(nextTombs).length) return
  const before = liveIdentityIndex(previous), after = liveIdentityIndex(next)
  for (const [id,tomb] of Object.entries(nextTombs)) {
    if (!validTomb(tomb)) continue
    const old = priorTombs[id]
    const beforeOther = otherKind(before,id,tomb.kind), afterOther = otherKind(after,id,tomb.kind)
    const changedTomb = !validTomb(old) || old.kind !== tomb.kind || !samePayload(old,tomb)
    // 也检查旧活动数组：同一次 withoutProfile 可能已生成两条同 id 墓碑，
    // 到这里的 next 只剩最后那一条，仍能识别被覆盖的子项或训练人。
    if ((validTomb(old) && old.kind !== tomb.kind) ||
      (changedTomb && (beforeOther || afterOther)) || (afterOther && !beforeOther)) throw crossKindError()
  }
}

/** 在每次合并/上传前检查整批身份，不能只看合并顺序中暂时存活的行。
 * 对已不完整的历史待传标记同样拒绝推进游标，不误报成功。 */
function assertSyncIdentitySafety(document, rows = [], stamps = {}, checkPending = true) {
  const localTombs = Object.entries(document._tombstones ?? {}).filter(([,tomb]) => validTomb(tomb))
  const pending = checkPending ? Object.entries(document._syncPending ?? {}).filter(([,value]) => value === true) : []
  if (!localTombs.length && !pending.length && !rows.some(row => row?.deleted)) return
  const identities = new Map(), represented = new Set(), tombIds = new Set()
  eachSyncLive(document,(kind,row) => {
    addIdentity(identities,row.id,kind)
    represented.add(stampKey(kind,row.id))
  })
  for (const [id,tomb] of localTombs) {
    addIdentity(identities,id,tomb.kind); tombIds.add(id)
    represented.add(stampKey(tomb.kind,id))
  }
  for (const row of rows) {
    if (!row || !KINDS.includes(row.kind) || typeof row.item_id !== 'string') continue
    addIdentity(identities,row.item_id,row.kind)
    if (row.deleted) tombIds.add(row.item_id)
  }
  // 删除训练人时现有规则可自动为子项写墓碑；若子项之间有裸 id 冲突，
  // 即便服务端只发了一条训练人墓碑，也不得触发有损级联。
  const ownerDeletes = new Set(rows.filter(row => {
    if (!row?.deleted || row.kind !== 'profile') return false
    const owner = document.profiles.find(entry => entry.id === row.item_id)
    return !owner || atLeast(row.updated_at || '',liveVersion(document,'profile',owner,stamps))
  }).map(row => row.item_id))
  if (ownerDeletes.size) {
    eachSyncLive(document,(kind,row) => {
      if (CHILD_KINDS.includes(kind) && ownerDeletes.has(row.profileId)) tombIds.add(row.id)
    })
    for (const row of rows) if (row && !row.deleted && CHILD_KINDS.includes(row.kind) && ownerDeletes.has(row.payload?.profileId)) tombIds.add(row.item_id)
  }
  if ([...tombIds].some(id => (identities.get(id)?.size ?? 0) > 1)) throw crossKindError()
  // 使用原活动行（而非过滤孤儿后的 collectItems）；正常孤儿恢复负责先归档
  // 本机记录再清标记，不能在保护流程之前误拒绝仍在主档的原件。
  if (pending.some(([key]) => !represented.has(key))) throw pendingIdentityError()
}

function localVersionAfter(previousVersion) {
  const previous = parsedStamp(previousVersion)
  // 只把实际编辑的此条记录拨到自己已知版本之后；不使用全局水位给所有新组
  // 强行加未来时间。新组可安全用回拨后的时间戳，由待传标记确保送达。
  const minimum = previous ? previous.seconds * 1000 + Math.floor(previous.micros / 1000) + 1 : -Infinity
  const stamp = new Date(Math.max(Date.now(), minimum)).toISOString()
  if (!isIsoStamp(stamp)) throw new Error('本机记录版本时间异常，请导出备份并核对系统时间')
  return stamp
}

/** 对本机实际提交的变化，在同一主档原子写中记录版本与待确认 ID。
 * 不改变训练日期/创建时间；不从整个文档的缺失项推断删除，只认明确墓碑。
 * 旧版 payload 原样读取；只有用户实际修改的行才写新版本。 */
export function prepareLocalCommit(previous, next, stamps = {}) {
  if (previous === next) return next
  assertLocalTombstoneSafety(previous,next)
  let result = next
  let pending = previous._syncPending || {}
  let versions = previous._syncVersions || {}
  let changed = false
  const mark = (key, kind, version) => {
    if (!changed) { pending = { ...pending }; versions = { ...versions }; changed = true }
    pending[key] = true
    if (hasSideVersion(kind)) versions[key] = version
  }
  for (const kind of KINDS) {
    const field = KIND_FIELD[kind]
    if (previous[field] === next[field]) continue
    const before = new Map(previous[field].map(row => [row.id, row]))
    let touched = false
    const rows = next[field].map(row => {
      if (!row || typeof row.id !== 'string' || (kind === 'scheme' && !isScheme(row))) return row
      const old = before.get(row.id)
      if (old && samePayload(old, row)) return row
      const tomb = previous._tombstones?.[row.id]
      const key = stampKey(kind, row.id)
      const priorVersion = old ? liveVersion(previous, kind, old, stamps, key) : tomb?.kind === kind ? tomb.updatedAt : ''
      const version = localVersionAfter(priorVersion)
      mark(key, kind, version); touched = true
      return { ...row, updatedAt: version }
    })
    if (touched) result = { ...result, [field]: rows }
  }
  if (previous._tombstones !== next._tombstones) {
    let tombstones
    for (const [id, tomb] of Object.entries(next._tombstones ?? {})) {
      if (!tomb?.deleted || !KIND_FIELD[tomb.kind]) continue
      const oldTomb = previous._tombstones?.[id]
      const oldLive = previous[KIND_FIELD[tomb.kind]].find(row => row.id === id)
      if (!oldLive && oldTomb && samePayload(oldTomb, tomb)) continue
      const key = stampKey(tomb.kind, id)
      const oldVersion = oldLive ? liveVersion(previous, tomb.kind, oldLive, stamps, key) : oldTomb?.updatedAt
      const version = localVersionAfter(oldVersion)
      mark(key, tomb.kind, version)
      if (!tombstones) tombstones = { ...next._tombstones }
      tombstones[id] = { ...tomb, updatedAt: version }
    }
    if (tombstones) result = { ...result, _tombstones: tombstones }
  }
  if (changed) {
    const metadata = { _syncPending: pending, ...(Object.keys(versions).length ? { _syncVersions: versions } : {}) }
    const error = validateSyncMetadata(metadata)
    if (error) throw new Error(error)
    return { ...result, ...metadata }
  }
  // 普通提交若由旧/未带内部元数据的对象派生，不能抹掉尚未确认的队列或权威版本。
  if (previous._syncPending && next._syncPending !== previous._syncPending) result = { ...result, _syncPending: previous._syncPending }
  if (previous._syncVersions && next._syncVersions !== previous._syncVersions) result = { ...result, _syncVersions: previous._syncVersions }
  return result
}

function clearPending(document, keys) {
  const pending = { ...document._syncPending }
  let changed = false
  for (const key of keys) {
    if (pending[key] === true) { delete pending[key]; changed = true }
  }
  if (!changed) return document
  const next = { ...document }
  if (Object.keys(pending).length) next._syncPending = pending
  else delete next._syncPending
  return next
}

const itemKey = item => stampKey(item.kind, item.id)
const matchingVersion = (a, b) => a === b || sameCommittedStamp(a, b)
const itemMatchesRow = (item, row) => item.deleted === row.deleted && matchingVersion(item.updatedAt, row.updated_at)
  && samePayload(item.payload, row.payload)

function pendingMatches(document, rows, stamps) {
  if (!Object.keys(document._syncPending ?? {}).length) return []
  const known = new Map(rows.map(row => [stampKey(row.kind, row.item_id), row]))
  return collectItems(document, stamps).filter(item => {
    const key = itemKey(item), row = known.get(key)
    return pendingKey(document, key) && row && itemMatchesRow(item, row)
  }).map(itemKey)
}

export const isPairScopedRoute = roomKey =>
  typeof roomKey === 'string' && (roomKey.startsWith('epd6_') || roomKey.startsWith('pair-v5:'))

const crossProfileCollision = (local, kind, payload) =>
  CHILD_KINDS.includes(kind) && Boolean(local && payload)
  && typeof local.profileId === 'string' && local.profileId.length > 0
  && typeof payload.profileId === 'string' && payload.profileId.length > 0
  && local.profileId !== payload.profileId

function preserveConflictRecord(document, entryType, item) {
  const entry = { entryType, ...item }
  const existing = (document.correctionBackups ?? []).filter(row => row?.entryType === entryType)
  if (existing.some(saved => canonicalPayload(saved) === canonicalPayload(entry))) return document
  return { ...document, correctionBackups: [...(document.correctionBackups ?? []), entry] }
}

/** 真正同时编辑同一条时旧云接口只有整条 LWW，无法可靠合并。
 * 新版已明确尚未确认的不同内容不得静默被覆盖，也不得阻断整批其他正常记录。
 * 返回冲突条目的 key 集合，由调用方隔离保留本机原件并继续同步其余记录。 */
function findPendingConflicts(document, rows, stamps) {
  const conflicts = new Set()
  if (!Object.keys(document._syncPending ?? {}).length) return conflicts
  const locals = new Map(collectItems(document, stamps).filter(item => pendingKey(document, itemKey(item))).map(item => [itemKey(item), item]))
  const ownerDeletes = new Map(rows.filter(row => row.kind === 'profile' && row.deleted).map(row => [row.item_id, row.updated_at]))
  for (const row of rows) {
    const key = stampKey(row.kind, row.item_id)
    const item = locals.get(key)
    if (!item || itemMatchesRow(item, row) || (item.deleted && row.deleted)) continue
    // 子记录/归属者删除与自定义动作删除另有隔离并保全原文的恢复流程，必须交给 applyRemote，
    // 不能被普通同一记录冲突的拦截阻止，也不得将该记录复活或重发。
    if (!item.deleted && CHILD_KINDS.includes(row.kind)) {
      const ownerId = item.payload?.profileId, owner = document.profiles.find(profile => profile.id === ownerId)
      const ownerDelete = ownerDeletes.get(ownerId)
      if (row.deleted || deletedOwner(document, item.payload) || (ownerDelete !== undefined &&
        (!owner || atLeast(ownerDelete, liveVersion(document, 'profile', owner, stamps))))) continue
    }
    if (!item.deleted && row.kind === 'movement' && row.deleted) continue
    if (isNewer(row.updated_at, item.updatedAt) || sameCommittedStamp(row.updated_at, item.updatedAt)) {
      conflicts.add(key)
    }
  }
  return conflicts
}

/** 文档拆成一条条记录与墓碑。 */
export function collectItems(document, stamps = {}) {
  const items = []
  const live = new Set()
  for (const kind of KINDS) {
    for (const row of document[KIND_FIELD[kind]]) {
      if (!row || typeof row.id !== 'string') continue
      if (kind === 'scheme' && !isScheme(row)) continue
      if (CHILD_KINDS.includes(kind) && deletedOwner(document, row)) continue
      live.add(stampKey(kind, row.id))
      const updatedAt = liveVersion(document, kind, row, stamps)
      assertValidStamp(updatedAt)
      items.push({ kind, id: row.id, payload: row, deleted: false, updatedAt })
    }
  }
  for (const [id, tomb] of Object.entries(document._tombstones ?? {})) {
    if (!tomb?.deleted || !KIND_FIELD[tomb.kind] || live.has(stampKey(tomb.kind, id))) continue
    const updatedAt = tomb.updatedAt ?? stamps[stampKey(tomb.kind, id)] ?? ''
    assertValidStamp(updatedAt)
    items.push({ kind: tomb.kind, id, payload: null, deleted: true, updatedAt })
  }
  return items
}

/** 待推送的增量：只有比上次成功推送更新的条目；首次同步（since 为空）推全部。 */
export function outbox(document, stamps = {}, since = '') {
  const items = collectItems(document, stamps)
  return since ? items.filter((item) => pendingKey(document, itemKey(item)) || isNewer(item.updatedAt, since) || sameCommittedStamp(item.updatedAt, since) || item.updatedAt === since) : items
}

function upsert(list, row) {
  const index = list.findIndex((entry) => entry.id === row.id)
  if (index < 0) return [...list, row]
  const next = [...list]
  next[index] = row
  return next
}

/** 删除记录并写墓碑。训练人删除同时隔离未知/更新冲突的原件，不能猜测归属。 */
function dropItem(document, kind, id, stamp, stamps, freshChildren, covered) {
  const tombstones = { ...(document._tombstones ?? {}), [id]: { kind, deleted: true, updatedAt: stamp } }
  let next = { ...document, [KIND_FIELD[kind]]: document[KIND_FIELD[kind]].filter((entry) => entry.id !== id), _tombstones: tombstones }
  if (kind !== 'profile') return next
  const hadOwner = document.profiles.some(profile => profile.id === id)
  for (const child of CHILD_KINDS) {
    const field = KIND_FIELD[child]
    for (const entry of next[field]) {
      if (entry.profileId !== id) continue
      const key = stampKey(child, entry.id)
      const version = freshChildren.get(key) ?? liveVersion(document, child, entry, stamps, key)
      const oldTomb = childTomb(document, child, entry.id)
      const conflict = pendingChild(document, child, entry.id) ||
        (!covered(document, child, entry.id, version) && (freshChildren.has(key) || !hadOwner || atLeast(version, stamp)))
      if (conflict) {
        next = preserveLocalOrphan(next, child, entry, version, stamp)
        // 未知/较新冲突只保全本机原件，不为了隐藏它而补发破坏性的云端删除。
        continue
      }
      const old = tombstones[entry.id]
      // 不用推断出的墓碑覆盖有明确更新日期的旧墓碑或其它类型，尤其是训练人。
      if ((!old || old.kind === child) && (!oldTomb || isNewer(stamp, oldTomb.updatedAt || ''))) {
        tombstones[entry.id] = { kind: child, deleted: true, updatedAt: stamp }
      }
    }
    next = { ...next, [field]: next[field].filter((entry) => entry.profileId !== id) }
  }
  return next
}

/** 逐条套用远端增量：保留较新的本机值，相同 ISO 版本有冲突时采用服务器已提交的值。 */
export function applyRemote(document, rows, stamps = {}, { skipKeys = null } = {}) {
  assertSyncIdentitySafety(document,rows,stamps,false)
  let next = document
  let nextStamps = stamps
  let changed = false
  const profileConflicts = []
  const freshChildren = new Map()
  // 同一批明确删除的子记录可能在训练人删除之后才到；先知道删除版本，避免把正常删除误标为冲突。
  const batchTombs = new Map()
  const batchOwners = new Map()
  for (const row of rows) if (row.deleted && (CHILD_KINDS.includes(row.kind) || row.kind === 'profile')) {
    const map = row.kind === 'profile' ? batchOwners : batchTombs
    const key = stampKey(row.kind,row.item_id)
    const version = row.updated_at || ''
    if (!map.has(key) || isNewer(version,map.get(key))) map.set(key,version)
  }
  const arrivingOwnerTomb = (doc, child) => {
    const existing = deletedOwner(doc,child)
    if (existing) return existing.updatedAt
    const stamp = batchOwners.get(stampKey('profile',child.profileId))
    if (stamp === undefined) return undefined
    const owner = doc.profiles.find(entry => entry.id === child.profileId)
    return (!owner || atLeast(stamp,liveVersion(doc,'profile',owner,nextStamps))) ? stamp : undefined
  }
  const covered = (doc, kind, id, version) => {
    const tomb = childTomb(doc,kind,id)
    const batch = batchTombs.get(stampKey(kind,id))
    return (tomb && atLeast(tomb.updatedAt || '',version)) || (batch !== undefined && atLeast(batch,version))
  }
  const isolateExistingOrphans = () => {
    for (const kind of CHILD_KINDS) {
      const field = KIND_FIELD[kind]
      const retained = []
      for (const child of next[field]) {
        const ownerTomb = deletedOwner(next,child)
        if (!ownerTomb) { retained.push(child); continue }
        const key = stampKey(kind,child.id)
        const version = freshChildren.get(key) ?? liveVersion(next,kind,child,nextStamps,key)
        if (pendingChild(next,kind,child.id) || !covered(next,kind,child.id,version)) next = preserveLocalOrphan(next,kind,child,version,ownerTomb.updatedAt)
        changed = true
      }
      if (retained.length !== next[field].length) next = {...next,[field]:retained}
    }
  }
  // 旧版本可能已经遗留孤儿。先隔离，再接受新的档案；即使本轮档案被恢复，也不自动恢复旧冲突。
  isolateExistingOrphans()
  for (const row of rows) {
    const field = KIND_FIELD[row.kind]
    if (!field || typeof row.item_id !== 'string') continue
    const key = stampKey(row.kind, row.item_id)
    if (skipKeys?.has(key)) continue
    const remote = row.updated_at || ''
    assertValidStamp(remote)
    const local = next[field].find((entry) => entry.id === row.item_id)
    const tomb = next._tombstones?.[row.item_id]
    const localStamp = local ? liveVersion(next, row.kind, local, nextStamps, key) : nextStamps[key] ?? ''
    if (row.deleted) {
      // UUID 类记录（set/sport/scheme）不会在原 ID 上重建；若另一设备已在云端删除且本机
      // 尚未收到删除前因时钟偏快做了离线修改，删除优先并保全本机修改原件，防止已删除记录复活。
      const uuidDeleteWins = Boolean(local) && isIsoStamp(remote)
        && (row.kind === 'set' || row.kind === 'sport' || row.kind === 'scheme')
        && !childTomb(next, row.kind, row.item_id)
        && isNewer(localStamp, remote)
      if (local && (isNewer(remote, localStamp) || sameCommittedStamp(remote, localStamp) || uuidDeleteWins)) {
        if (CHILD_KINDS.includes(row.kind) && (pendingChild(next,row.kind,row.item_id) || uuidDeleteWins)) {
          // 子记录墓碑可能先于档案墓碑，甚至在另一批到达。已知待上传的本机修改不能就此丢失。
          const ownerDelete = arrivingOwnerTomb(next,local)
          next = preserveLocalOrphan(next,row.kind,local,localStamp,ownerDelete ?? null,
            ownerDelete === undefined ? remote : undefined)
        } else if (row.kind === 'movement' && pendingChild(next, row.kind, row.item_id)) {
          next = preserveConflictRecord(next, 'syncDeleteConflictRecovery', { kind: row.kind, itemId: row.item_id, version: localStamp, deletedAt: remote, record: local })
          next = clearPending(next, [key])
        }
        next = dropItem(next, row.kind, row.item_id, remote, nextStamps, freshChildren, covered)
        changed = true
      } else if (!local && isNewer(remote, tomb?.updatedAt || '')) {
        next = dropItem(next, row.kind, row.item_id, remote, nextStamps, freshChildren, covered)
        changed = true
      }
      continue
    }
    const payload = row.payload
    if (!payload || typeof payload !== 'object' || payload.id !== row.item_id) continue
    if (CHILD_KINDS.includes(row.kind)) {
      const ownerTomb = deletedOwner(next,payload)
      // 先按严谨的已删除归属拦截，不向新建训练人重分配，不接受无归属记录进入活动数组。
      // 未明确删除的迟到子记录，即使时钟较旧，也可能是另一设备断网时新写的内容。
      const previousIsolation = orphanRecoveries(next).find(saved => saved.kind === row.kind && saved.itemId === row.item_id
        && saved.profileId === payload.profileId && !isNewer(remote,saved.version))
      if (ownerTomb || previousIsolation) {
        if (!covered(next,row.kind,row.item_id,remote)) {
          const preserved = preserveOrphan(next,row.kind,payload,remote,ownerTomb?.updatedAt ?? previousIsolation.ownerDeletedAt)
          changed ||= preserved !== next
          next = preserved
        }
        continue
      }
    }
    // 同 ID 但归属不同训练人时，绝不允许跨人覆盖/串号；保留本机原件并归档远端冲突副本。
    if (crossProfileCollision(local, row.kind, payload)) {
      const preserved = preserveConflictRecord(next, 'syncProfileConflictRecovery', {
        kind: row.kind, itemId: row.item_id, localProfileId: local.profileId,
        remoteProfileId: payload.profileId, version: remote, record: payload,
      })
      changed ||= preserved !== next
      next = preserved
      profileConflicts.push(key)
      continue
    }
    if (tomb && !isNewer(remote, tomb.updatedAt || '') && !sameCommittedStamp(remote, tomb.updatedAt)) continue
    if (local && !isNewer(remote, localStamp)) {
      if (!sameCommittedStamp(remote, localStamp) || samePayload(local, payload)) continue
    }
    if (local && CHILD_KINDS.includes(row.kind) && pendingChild(next,row.kind,row.item_id)) {
      const ownerDelete = arrivingOwnerTomb(next,local)
      if (ownerDelete !== undefined) next = preserveLocalOrphan(next,row.kind,local,localStamp,ownerDelete)
    }
    const tombstones = { ...(next._tombstones ?? {}) }
    delete tombstones[row.item_id]
    next = { ...next, [field]: upsert(next[field], payload), _tombstones: tombstones }
    if (hasSideVersion(row.kind)) next = { ...next, _syncVersions: { ...next._syncVersions, [key]: remote } }
    if (hasSideVersion(row.kind) || payload.updatedAt === undefined) nextStamps = { ...nextStamps, [key]: remote }
    if (CHILD_KINDS.includes(row.kind)) freshChildren.set(key,remote)
    changed = true
  }
  // 此轮无归属的记录即使没有有效上传批次，也必须先隔离再保存同步游标。
  isolateExistingOrphans()
  // 合并后统一规范化：只归一同 ID 重复行和多个生效标记，不推断用户删除。
  const before = JSON.stringify(next.plans)
  const normalized = normalizeSchemes(next)
  const after = JSON.stringify(normalized.plans)
  const documentChanged = changed || before !== after || next._tombstones == null
  // A quiet poll must not replace the current snapshot merely because
  // normalizeSchemes allocates new objects. Open edit/restore guards rely on
  // snapshot identity to detect genuine changes, not transport progress.
  return { document: documentChanged ? normalized : document, stamps: nextStamps, changed: documentChanged, profileConflicts }
}

/** 全新设备（只有空白档案「我」和默认通用周计划）加入已有房间时，直接采用房间内容。 */
export function isPristineDevice(document) {
  // 判定宁可保守：未识别的字段可能来自旧备份或新版客户端，不可随占位档案丢弃。
  const blank = emptyDocument()
  if (!document || document._schemaVersion !== SCHEMA_VERSION || Object.keys(document).some(key => !Object.hasOwn(blank, key))) return false
  if (!document._tombstones || Object.keys(document._tombstones).length) return false
  if (TRAINING_ARRAYS.some(key => !Array.isArray(document[key]) || document[key].length !== (key === 'profiles' || key === 'plans' ? 1 : 0))) return false
  const [profile] = document.profiles
  const [scheme] = document.plans
  if (!profile || typeof profile.id !== 'string' || !profile.id || profile.name !== '我' || Object.keys(profile).length !== 2) return false
  return isScheme(scheme) && scheme.profileId === profile.id && scheme.id === `scheme:default:${profile.id}`
    && scheme.name === TEMPLATES.balanced.name && scheme.source === 'balanced' && scheme.active === true
    && isIsoStamp(scheme.updatedAt) && Object.keys(scheme).length === 8
    && JSON.stringify(scheme.days) === JSON.stringify(cloneTemplateDays('balanced'))
}

export const RPC_TIMEOUT_MS = 15000
const monoNow = () => globalThis.performance?.now?.() ?? Date.now()
const cancelledSync = () => new Error('云同步已取消，进度未保存')
const networkSyncError = (message, cause) => Object.assign(new Error(message, { cause }), { syncRetryable: true })
const timedOutSync = () => networkSyncError('云同步超时，本机记录仍在，请检查网络后重试')
const transportFailure = error => error?.name === 'TypeError' || error?.name === 'NetworkError' || error?.name === 'TimeoutError' || ['NETWORK','TIMEOUT','RATE_LIMITED'].includes(error?.code) || error?.code==='SERVICE_UNAVAILABLE'&&error.status>=500
export const isRetryableSyncError = error => error?.syncRetryable === true

async function rpc({ endpoint, anonKey, name, body, fetchImpl, signal, timeoutMs = RPC_TIMEOUT_MS }) {
  const configError = validateCloudConfig({ endpoint, anonKey })
  if (configError) throw new Error(configError)
  if (signal?.aborted) throw cancelledSync()
  const controller = new AbortController()
  const deadline = monoNow() + (Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : RPC_TIMEOUT_MS)
  let timer, cancel, stopReason
  const stop = reason => {
    stopReason = reason
    controller.abort()
  }
  const checkActive = () => {
    if (stopReason) throw stopReason
    if (signal?.aborted) { stop(cancelledSync()); throw stopReason }
    if (monoNow() >= deadline) { stop(timedOutSync()); throw stopReason }
  }
  // 截止时间覆盖等待响应和读取 JSON，不能只依靠 fetch 尊重 signal；
  // 即使旧 WebView/桩迟到或永远不返回，也释放同步锁，不让迟到响应推进游标。
  const expired = new Promise((_, reject) => {
    cancel = () => {
      const reason = cancelledSync()
      reject(reason)
      stop(reason)
    }
    signal?.addEventListener('abort', cancel, { once: true })
    timer = setTimeout(() => {
      const reason = timedOutSync()
      reject(reason)
      stop(reason)
    }, Math.max(0, deadline - monoNow()))
  })
  const work = (async () => {
    let response
    try {
      checkActive()
      response = await fetchImpl(`${String(endpoint).replace(/\/+$/, '')}/rest/v1/rpc/${name}`, {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json', apikey: anonKey, Authorization: `Bearer ${anonKey}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      checkActive()
    } catch (error) {
      if (stopReason) throw stopReason
      if (transportFailure(error)) throw networkSyncError('云同步网络中断，本机记录仍在，请检查网络后重试', error)
      throw error
    }
    if (!response.ok) {
      const status = response.status
      const message = `云同步请求失败（${status}）`
      if (status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599)) throw networkSyncError(message)
      throw new Error(message)
    }
    try {
      const result = await response.json()
      checkActive()
      return result
    } catch (error) {
      if (stopReason) throw stopReason
      if (transportFailure(error)) throw networkSyncError('云同步网络中断，本机记录仍在，请检查网络后重试', error)
      throw error
    }
  })()
  try {
    return await Promise.race([work, expired])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

// 拿到一页 HTTP 200 不等于成功。不能解释的已知记录如果被跳过，
// 游标一旦落盘，以后再重试也取不回这次修改。
function checkedRevision(row, previous) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('云同步返回的记录格式不正确，进度未保存')
  const raw = row.rev
  if (!(typeof raw === 'number' || (typeof raw === 'string' && /^\d+$/.test(raw)))) throw new Error('云同步游标格式不正确，进度未保存')
  const revision = Number(raw)
  if (!Number.isSafeInteger(revision) || revision <= previous) throw new Error('云同步游标未按顺序前进，进度未保存')
  if (!KINDS.includes(row.kind)) throw new Error('云同步返回不支持的记录类型，请检查版本；进度未保存')
  if (typeof row.item_id !== 'string' || !row.item_id || typeof row.updated_at !== 'string' || typeof row.deleted !== 'boolean'
    || (row.deleted ? row.payload !== null : !row.payload || typeof row.payload !== 'object' || Array.isArray(row.payload) || row.payload.id !== row.item_id)) {
    throw new Error('云同步返回的记录内容不完整，进度未保存')
  }
  assertValidStamp(row.updated_at)
  // 已知的远端 profile/movement 版本会进入主档旁路版本。必须在合并和上传前
  // 用与下次回读/备份相同的口径校验，避免成功同步后主档却被视为损坏。
  if (!row.deleted && hasSideVersion(row.kind)) {
    const error = validateSyncMetadata({ _syncVersions: { [stampKey(row.kind, row.item_id)]: row.updated_at } })
    if (error) throw new Error('云端同步记录版本格式不正确，进度未保存')
  }
  // 已知类型与本机回读使用同一最低校验。否则落盘后下次启动会判该主档损坏，
  // 回退快照并隐藏刚保存的训练组。整页须在发出任何上传前拒绝。
  if (!row.deleted && validateDocument({ [KIND_FIELD[row.kind]]: [row.payload] })) {
    throw new Error(row.kind === 'profile' ? '云同步返回的训练人格式不正确，进度未保存' : '云同步返回的记录格式不正确，进度未保存')
  }
  return revision
}

/** 拉取 rev 游标之后的增量；单页到上限时继续翻页。 */
export async function pull({ endpoint, anonKey, roomKey, cursor = 0, fullBootstrap = false, fetchImpl = fetch, signal, timeoutMs }) {
  const rows = []
  let rev = cursor
  let page = 0
  for (; fullBootstrap || page < 50; page += 1) {
    const batch = await rpc({ endpoint, anonKey, name: 'easy_lite_pull', body: { p_room_key: roomKey, p_rev: rev }, fetchImpl, signal, timeoutMs })
    if (!Array.isArray(batch)) throw new Error('云同步返回格式不正确')
    for (const row of batch) rev = checkedRevision(row, rev)
    rows.push(...batch)
    if (batch.length < PAGE_SIZE) return { rows, cursor: rev }
  }
  throw new Error('云端记录页数过多，进度未保存，请重试')
}

export async function push({ endpoint, anonKey, roomKey, items, fetchImpl = fetch, signal, timeoutMs }) {
  for (const item of items) assertValidStamp(item.updatedAt)
  const ack = await rpc({ endpoint, anonKey, name: 'easy_lite_push', body: { p_room_key: roomKey, p_items: items }, fetchImpl, signal, timeoutMs })
  if (!ack || !Number.isSafeInteger(ack.applied) || ack.applied < 0 || !Number.isSafeInteger(ack.kept) || ack.kept < 0
    || ack.applied + ack.kept !== items.length) throw new Error('云端未完整确认上传，进度未保存，请重试')
  return ack
}

const sameStamps = (a, b) => a === b || canonicalPayload(a) === canonicalPayload(b)

/** 一次同步 = 先拉并落盘，再按差异上传：远端增量逐条套用，单条冲突或受限旧墓碑不得阻断其余记录。 */
export async function syncOnce({ endpoint, anonKey, roomKey, document, cursor = 0, lastPushAt = '', stamps = {}, fullReconcile = false, onPulled, fetchImpl = fetch, signal, timeoutMs }) {
  if (!endpoint || !anonKey || !roomKey) throw new Error('云备份还没有配置完整')
  if (signal?.aborted) throw cancelledSync()
  assertSyncIdentitySafety(document,[],stamps)
  const startedAt = new Date().toISOString()
  const pairScoped = isPairScopedRoute(roomKey)
  const bootstrap = cursor === 0 && lastPushAt === '' && Object.keys(stamps).length === 0 && isPristineDevice(document)
  const effectiveCursor = fullReconcile ? 0 : cursor
  const pulledFromZero = effectiveCursor === 0
  const pulled = await pull({ endpoint, anonKey, roomKey, cursor: effectiveCursor, fetchImpl, fullBootstrap: bootstrap || pulledFromZero, signal, timeoutMs })
  if (signal?.aborted) throw cancelledSync()
  // 增量从来不是整份房间快照。即使进度丢失，房间已认识本机档案时仍应做合并。
  const adopt = bootstrap && !pulled.rows.some(row => row.kind === 'profile' && row.item_id === document.profiles[0].id)
    && pulled.rows.some(row => row.kind === 'profile' && !row.deleted && typeof row.item_id === 'string' && row.item_id
      && row.payload?.id === row.item_id && typeof row.payload?.name === 'string' && row.payload.name.trim())
  const remoteMap = pulledFromZero ? new Map(pulled.rows.map(row => [stampKey(row.kind, row.item_id), row])) : null
  const allowedProfiles = pairScoped && pulledFromZero
    ? new Set(pulled.rows.filter(row => row.kind === 'profile' && !row.deleted).map(row => row.item_id))
    : null
  // 先保全未确认的本机冲突原件，其余正常记录照常合并与上传，不被单条冲突阻断。
  const pendingConflicts = findPendingConflicts(document, pulled.rows, stamps)
  const merged = applyRemote(adopt ? emptyDocument() : document, pulled.rows, stamps, { skipKeys: pendingConflicts })
  assertSyncIdentitySafety(merged.document,[],merged.stamps)
  const profileConflicts = merged.profileConflicts || []
  const confirmed = pendingMatches(merged.document, pulled.rows, merged.stamps)
  let resultDocument = clearPending(merged.document, confirmed)
  let resultStamps = merged.stamps
  let resultCursor = pendingConflicts.size ? cursor : pulled.cursor
  let downloadCount = pulled.rows.length
  const pullChanged = merged.changed || resultDocument !== merged.document
  // 下载结果先独立落盘，再执行上传：即使上传失败（如 403/断网/超时），已拉取的数据也已安全保存。
  if (onPulled && (pullChanged || resultCursor !== cursor || !sameStamps(resultStamps, stamps))) {
    onPulled({
      document: resultDocument,
      changed: pullChanged,
      progress: { cursor: resultCursor, stamps: resultStamps },
      conflicts: [...pendingConflicts, ...profileConflicts],
    })
  }
  const matched = new Set(confirmed)
  const blocked = new Set([...pendingConflicts, ...profileConflicts])
  const skippedItems = []
  const allowedForRoute = item => {
    if (!pairScoped) return true
    // V5/V6 受保护双人通道禁止删除双人档案或写入非本空间成员的记录；保留在本机但不随批次上传以免触发整批 403。
    if (item.kind === 'profile' && item.deleted) return false
    if (allowedProfiles && allowedProfiles.size === 2) {
      if (item.kind === 'profile' && !allowedProfiles.has(item.id)) return false
      if (!item.deleted && CHILD_KINDS.includes(item.kind) && !allowedProfiles.has(item.payload?.profileId)) return false
      if (!item.deleted && item.kind === 'movement' && item.payload?.profileId != null && !allowedProfiles.has(item.payload.profileId)) return false
    }
    return true
  }
  // 仍兼容旧文档水位；全量对账时严格按云端快照差集决定待上传条目：
  // 1) 刚下载或云端已有同/新版本的条目不重复上传；
  // 2) 本机有、云端无且无删除标记的历史条目安全补传（即使 lastPushAt 已超过记录时间）。
  const since = isNewer(lastPushAt, startedAt) ? '' : lastPushAt
  const candidates = adopt ? [] : (pulledFromZero ? collectItems(resultDocument, resultStamps) : outbox(resultDocument, resultStamps, since))
  const items = candidates.filter(item => {
    const key = itemKey(item)
    if (matched.has(key) || blocked.has(key)) return false
    if (!allowedForRoute(item)) {
      skippedItems.push(key)
      return false
    }
    if (remoteMap) {
      const remote = remoteMap.get(key)
      if (remote) return isNewer(item.updatedAt, remote.updated_at)
    }
    return true
  })
  const sentPending = items.filter(item => pendingKey(resultDocument, itemKey(item))).map(itemKey)
  const pushed = items.length ? await push({ endpoint, anonKey, roomKey, items, fetchImpl, signal, timeoutMs }) : { applied: 0, kept: 0 }
  if (signal?.aborted) throw cancelledSync()
  let allConflicts = [...pendingConflicts, ...profileConflicts]
  if (pushed.applied === items.length) {
    // 无 kept 时整个批次每条都已写入。提交时 runner 仍核对原文档身份，旧 ACK
    // 不能清掉同步期间新编辑的队列。
    resultDocument = clearPending(resultDocument, sentPending)
  } else if (sentPending.length) {
    // 后端只返回 applied/kept 总数，无法从混合回执猜测哪些条成功。
    // 保守全拉一次，逐条比对实际版本和 payload；先落盘可确认部分，仍不明确则完整保留本机与旧水位。
    const reconciled = await pull({ endpoint, anonKey, roomKey, cursor: 0, fullBootstrap: true, fetchImpl, signal, timeoutMs })
    if (reconciled.cursor < resultCursor) throw new Error('云端记录进度异常，本机待同步记录已保留')
    const reconcileConflicts = findPendingConflicts(resultDocument, reconciled.rows, resultStamps)
    const verified = applyRemote(resultDocument, reconciled.rows, resultStamps, { skipKeys: reconcileConflicts })
    assertSyncIdentitySafety(verified.document,[],verified.stamps)
    const verifiedConfirmed = pendingMatches(verified.document, reconciled.rows, verified.stamps)
    const prevDoc = resultDocument
    const prevCursor = resultCursor
    const prevStamps = resultStamps
    resultDocument = clearPending(verified.document, verifiedConfirmed)
    resultStamps = verified.stamps
    resultCursor = reconcileConflicts.size ? resultCursor : reconciled.cursor
    downloadCount += reconciled.rows.length
    allConflicts = [...new Set([...allConflicts, ...reconcileConflicts, ...(verified.profileConflicts || [])])]
    const verifiedChanged = verified.changed || resultDocument !== verified.document || verifiedConfirmed.length > 0
    if (onPulled && (verifiedChanged || resultCursor !== prevCursor || !sameStamps(resultStamps, prevStamps) || resultDocument !== prevDoc)) {
      onPulled({
        document: resultDocument,
        changed: verifiedChanged || resultDocument !== prevDoc,
        progress: { cursor: resultCursor, stamps: resultStamps },
        conflicts: allConflicts,
      })
    }
    if (sentPending.some(key => pendingKey(resultDocument, key))) {
      throw new Error('云端尚未逐条确认本机记录，原记录和同步进度已保留，请重新同步')
    }
  }
  if (signal?.aborted) throw cancelledSync()
  return {
    document: resultDocument,
    changed: pullChanged || resultDocument !== merged.document,
    pushed: Number(pushed?.applied) || 0,
    pulled: downloadCount,
    conflicts: allConflicts,
    skipped: skippedItems,
    fullReconciled: pulledFromZero && allConflicts.length === 0,
    progress: {
      cursor: resultCursor,
      lastPushAt: pendingConflicts.size ? lastPushAt : startedAt,
      stamps: resultStamps,
    },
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
  const canRun = state => state.active !== false && Boolean(state.config.roomKey)
  const sameLife = (current, before) => canRun(current) && current.epoch === before.epoch
  const sameSnapshot = (current, before) => sameLife(current, before) && current.config === before.config && current.document === before.document
  return async function request() {
    pending = true
    if (running) return
    running = true
    try {
      while (pending) {
        pending = false
        const before = snapshot()
        if (!canRun(before)) break
        let expected = before
        const adoptSnapshot = patch => {
          if (patch && typeof patch === 'object') expected = { ...expected, ...patch }
        }
        onStart()
        let applying = false
        try {
          const result = await run(before, { adoptSnapshot })
          const current = snapshot()
          if (!sameSnapshot(current, expected)) {
            pending = canRun(current)
            continue
          }
          applying = true
          apply(result, expected)
        } catch (error) {
          const current = snapshot()
          // apply 可能已成功写入文档，只是云游标落盘失败；此时不得因 document
          // 引用变化而忙循环。真正过时的网络请求则服务最新会话，不显示旧错误。
          if (applying) {
            if (sameLife(current, expected) && current.config === expected.config) onError(error)
          } else if (sameSnapshot(current, expected)) onError(error)
          else pending = canRun(current)
        } finally {
          onFinish()
        }
      }
    } finally {
      running = false
    }
  }
}
