// Dedicated profile-isolated IndexedDB store (easy-pro-health-v1) for:
// - imported health time-series (sleep, HR, HRV, steps, workouts, etc.)
// - private daily subjective recovery check-ins
// - optional verified equipment spec overrides & custom movement muscle maps
// - manual session corrections, import batch logs, day confirmations, and goals
// Never stored in localStorage easy-pro-store-v1 or synced into dual-user room tables.

import { deduplicateHealthRecords } from './healthDataSchema.js'

const DB_NAME = 'easy-pro-health-v1'
const DB_VERSION = 1

const STORES = {
  records: { keyPath: 'id' },
  recovery: { keyPath: 'key' }, // `${profileId}:${day}`
  equipmentSpecs: { keyPath: 'key' }, // `${profileId}:${equipmentId}`
  movementMuscles: { keyPath: 'key' }, // `${profileId}:${movementId}`
  sessionOverrides: { keyPath: 'key' }, // `${profileId}:${setId}`
  imports: { keyPath: 'sourceId' },
  dayConfirmations: { keyPath: 'key' }, // `${profileId}:${day}`
  goals: { keyPath: 'profileId' },
}

// In-memory fallback for Node tests or restricted WebViews where IndexedDB is unavailable.
const memoryStores = () => Object.fromEntries(Object.keys(STORES).map(name => [name, new Map()]))
let memoryDb = memoryStores()

export function resetMemoryHealthStore() {
  memoryDb = memoryStores()
}

function hasIndexedDB() {
  return typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null
}

function openHealthDb() {
  if (!hasIndexedDB()) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    let request
    try {
      request = globalThis.indexedDB.open(DB_NAME, DB_VERSION)
    } catch (error) {
      reject(error)
      return
    }
    request.onupgradeneeded = () => {
      const db = request.result
      for (const [name, config] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          const store = db.createObjectStore(name, config)
          if (name === 'records') {
            store.createIndex('by_profile', 'profileId', { unique: false })
            store.createIndex('by_profile_source', ['profileId', 'sourceId'], { unique: false })
            store.createIndex('by_profile_kind', ['profileId', 'kind'], { unique: false })
          } else if (name !== 'goals') {
            store.createIndex('by_profile', 'profileId', { unique: false })
          }
        }
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('无法打开健康数据库'))
  })
}

async function withStore(storeName, mode, run) {
  const db = await openHealthDb().catch(() => null)
  if (!db) {
    return run(null, memoryDb[storeName])
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode)
    const store = tx.objectStore(storeName)
    let result
    Promise.resolve(run(store, null)).then(val => { result = val }).catch(reject)
    tx.oncomplete = () => { db.close(); resolve(result) }
    tx.onerror = () => { db.close(); reject(tx.error || new Error('健康数据库读写失败')) }
    tx.onabort = () => { db.close(); reject(tx.error || new Error('健康数据库事务取消')) }
  })
}

const getAllByProfile = (store, mem, profileId) => new Promise((resolve, reject) => {
  if (!store) {
    resolve([...mem.values()].filter(v => v?.profileId === profileId))
    return
  }
  const idx = store.indexNames.contains('by_profile') ? store.index('by_profile') : null
  const req = idx ? idx.getAll(profileId) : store.getAll()
  req.onsuccess = () => resolve((req.result || []).filter(v => v?.profileId === profileId))
  req.onerror = () => reject(req.error)
})

const putRow = (store, mem, row, keyField) => {
  if (!store) {
    mem.set(row[keyField], row)
    return
  }
  store.put(row)
}

const deleteByKey = (store, mem, key) => {
  if (!store) {
    mem.delete(key)
    return
  }
  store.delete(key)
}

// ---------- Health time-series records ----------

export async function putHealthRecords(profileId, records, batchMeta = null) {
  if (!profileId || !Array.isArray(records)) return { inserted: 0, duplicate: 0 }
  const mine = records.filter(r => r && r.profileId === profileId && r.id)
  if (!mine.length && !batchMeta) return { inserted: 0, duplicate: 0 }
  const existing = await listHealthRecords(profileId)
  const existingIds = new Set(existing.map(r => r.id))
  const merged = deduplicateHealthRecords([...existing, ...mine])
  const toWrite = merged.records.filter(r => mine.some(m => m.id === r.id))
  const inserted = toWrite.filter(r => !existingIds.has(r.id)).length
  const duplicate = mine.length - inserted

  await withStore('records', 'readwrite', (store, mem) => {
    for (const row of toWrite) putRow(store, mem, row, 'id')
  })
  if (batchMeta?.sourceId) {
    await withStore('imports', 'readwrite', (store, mem) => {
      putRow(store, mem, { ...batchMeta, profileId }, 'sourceId')
    })
  }
  return { inserted, duplicate }
}

export async function listHealthRecords(profileId, { kind = '' } = {}) {
  if (!profileId) return []
  const all = await withStore('records', 'readonly', (store, mem) => getAllByProfile(store, mem, profileId))
  return kind ? all.filter(r => r.kind === kind) : all
}

export async function listHealthImports(profileId) {
  if (!profileId) return []
  const all = await withStore('imports', 'readonly', (store, mem) => getAllByProfile(store, mem, profileId))
  return all.sort((a, b) => String(b.importedAt || '').localeCompare(String(a.importedAt || '')))
}

export async function deleteHealthImportSource(profileId, sourceId) {
  if (!profileId || !sourceId) return 0
  const all = await listHealthRecords(profileId)
  const doomed = all.filter(r => r.sourceId === sourceId)
  await withStore('records', 'readwrite', (store, mem) => {
    for (const r of doomed) deleteByKey(store, mem, r.id)
  })
  await withStore('imports', 'readwrite', (store, mem) => {
    deleteByKey(store, mem, sourceId)
  })
  return doomed.length
}

// ---------- Subjective daily recovery check-ins ----------

export async function saveDailyRecovery(profileId, day, patch) {
  if (!profileId || !day) return null
  const key = `${profileId}:${day}`
  const existing = (await listDailyRecovery(profileId)).find(r => r.day === day) || {}
  const row = {
    ...existing,
    ...patch,
    key,
    profileId,
    day,
    updatedAt: new Date().toISOString(),
  }
  await withStore('recovery', 'readwrite', (store, mem) => {
    putRow(store, mem, row, 'key')
  })
  return row
}

export async function listDailyRecovery(profileId) {
  if (!profileId) return []
  const all = await withStore('recovery', 'readonly', (store, mem) => getAllByProfile(store, mem, profileId))
  return all.sort((a, b) => b.day.localeCompare(a.day))
}

// ---------- Optional equipment spec overrides ----------

export async function saveEquipmentSpec(profileId, equipmentId, spec) {
  if (!profileId || !equipmentId) return null
  const key = `${profileId}:${equipmentId}`
  const prev = (await listEquipmentSpecs(profileId))[equipmentId]
  const next = {
    ...spec,
    key,
    profileId,
    equipmentId,
    loadContextVersion: (prev?.loadContextVersion || 0) + 1,
    updatedAt: new Date().toISOString(),
  }
  await withStore('equipmentSpecs', 'readwrite', (store, mem) => {
    putRow(store, mem, next, 'key')
  })
  return next
}

export async function listEquipmentSpecs(profileId) {
  if (!profileId) return {}
  const all = await withStore('equipmentSpecs', 'readonly', (store, mem) => getAllByProfile(store, mem, profileId))
  return Object.fromEntries(all.map(item => [item.equipmentId, item]))
}

// ---------- Custom movement muscle overrides ----------

export async function saveMovementMuscles(profileId, movementId, mapping) {
  if (!profileId || !movementId) return null
  const key = `${profileId}:${movementId}`
  const row = { key, profileId, movementId, primary: mapping.primary || [], secondary: mapping.secondary || [], updatedAt: new Date().toISOString() }
  await withStore('movementMuscles', 'readwrite', (store, mem) => putRow(store, mem, row, 'key'))
  return row
}

export async function listMovementMuscles(profileId) {
  if (!profileId) return {}
  const all = await withStore('movementMuscles', 'readonly', (store, mem) => getAllByProfile(store, mem, profileId))
  return Object.fromEntries(all.map(r => [r.movementId, { primary: r.primary, secondary: r.secondary }]))
}

// ---------- Manual session assignment corrections ----------

export async function saveSessionOverride(profileId, setId, sessionId) {
  if (!profileId || !setId) return
  const key = `${profileId}:${setId}`
  await withStore('sessionOverrides', 'readwrite', (store, mem) => {
    if (!sessionId) deleteByKey(store, mem, key)
    else putRow(store, mem, { key, profileId, setId, sessionId, updatedAt: new Date().toISOString() }, 'key')
  })
}

export async function listSessionOverrides(profileId) {
  if (!profileId) return {}
  const all = await withStore('sessionOverrides', 'readonly', (store, mem) => getAllByProfile(store, mem, profileId))
  return Object.fromEntries(all.map(r => [r.setId, r.sessionId]))
}

// ---------- Confirmed historical training days ----------

export async function saveDayConfirmation(profileId, day, { status, note = '', source = 'user_confirmed' }) {
  if (!profileId || !day) return null
  const key = `${profileId}:${day}`
  const row = { key, profileId, day, status, note, source, confirmedAt: new Date().toISOString() }
  await withStore('dayConfirmations', 'readwrite', (store, mem) => putRow(store, mem, row, 'key'))
  return row
}

export async function listDayConfirmations(profileId) {
  if (!profileId) return []
  return withStore('dayConfirmations', 'readonly', (store, mem) => getAllByProfile(store, mem, profileId))
}

// ---------- Personal goals ----------

export async function saveProfileGoals(profileId, goals) {
  if (!profileId) return null
  const row = { ...goals, profileId, updatedAt: new Date().toISOString() }
  await withStore('goals', 'readwrite', (store, mem) => putRow(store, mem, row, 'profileId'))
  return row
}

export async function getProfileGoals(profileId) {
  if (!profileId) return null
  return withStore('goals', 'readonly', (store, mem) => new Promise((resolve, reject) => {
    if (!store) { resolve(mem.get(profileId) || null); return }
    const req = store.get(profileId)
    req.onsuccess = () => resolve(req.result || null)
    req.onerror = () => reject(req.error)
  }))
}

/** Convenience snapshot loader for DataPage/HealthDataSheet/AI export. */
export async function loadProfileHealthBundle(profileId) {
  if (!profileId) {
    return { records: [], imports: [], recovery: [], equipmentSpecs: {}, movementMuscles: {}, sessionOverrides: {}, dayConfirmations: [], goals: null }
  }
  const [records, imports, recovery, equipmentSpecs, movementMuscles, sessionOverrides, dayConfirmations, goals] = await Promise.all([
    listHealthRecords(profileId),
    listHealthImports(profileId),
    listDailyRecovery(profileId),
    listEquipmentSpecs(profileId),
    listMovementMuscles(profileId),
    listSessionOverrides(profileId),
    listDayConfirmations(profileId),
    getProfileGoals(profileId),
  ])
  return { records, imports, recovery, equipmentSpecs, movementMuscles, sessionOverrides, dayConfirmations, goals }
}
