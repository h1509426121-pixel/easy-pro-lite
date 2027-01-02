// Dedicated profile-isolated IndexedDB store (easy-pro-health-v1, schema v2) for:
// - imported health time-series (streaming batched writes for 90MB+ files!)
// - dailyAggregates cache (avoids scanning 850k raw rows when opening DataPage!)
// - private daily subjective recovery check-ins
// - optional verified equipment spec overrides & custom movement muscle maps
// - manual session corrections, import batch logs, day confirmations, trainingPhases, and goals
// Never stored in localStorage easy-pro-store-v1 or synced into dual-user room tables.

import { aggregateDayRecords, deduplicateHealthRecords } from './healthDataSchema.js'
import { addDays } from './date.js'

const DB_NAME = 'easy-pro-health-v1'
const DB_VERSION = 2

const STORES = {
  records: { keyPath: 'id' },
  dailyAggregates: { keyPath: 'key' }, // `${profileId}:${kind}:${metricType}:${day}`
  recovery: { keyPath: 'key' }, // `${profileId}:${day}`
  equipmentSpecs: { keyPath: 'key' }, // `${profileId}:${equipmentId}`
  movementMuscles: { keyPath: 'key' }, // `${profileId}:${movementId}`
  sessionOverrides: { keyPath: 'key' }, // `${profileId}:${setId}`
  imports: { keyPath: 'sourceId' },
  dayConfirmations: { keyPath: 'key' }, // `${profileId}:${day}`
  trainingPhases: { keyPath: 'id' },
  goals: { keyPath: 'profileId' },
}

const memoryStores = () => Object.fromEntries(Object.keys(STORES).map(name => [name, new Map()]))
let memoryDb = memoryStores()

export function resetMemoryHealthStore() {
  memoryDb = memoryStores()
}

function hasIndexedDB() {
  return typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null
}

function openHealthDb() {
  if (!hasIndexedDB()) {
    // Memory is deliberately a test/non-browser adapter, never a silent
    // substitute for durable health storage on a user's phone.
    return typeof globalThis.document==='undefined' ? Promise.resolve(null)
      : Promise.reject(new Error('健康存储不可用'))
  }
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
            store.createIndex('by_profile_day', ['profileId', 'day'], { unique: false })
          } else if (name !== 'goals') {
            store.createIndex('by_profile', 'profileId', { unique: false })
          }
        }
      }
    }
    let blocked=false
    request.onblocked=()=>{blocked=true;reject(new Error('健康存储被占用'))}
    request.onsuccess = () => {if(blocked)request.result.close();else resolve(request.result)}
    request.onerror = () => reject(request.error || new Error('无法打开健康数据库'))
  })
}

async function withStore(storeName, mode, run) {
  const db = await openHealthDb()
  if (!db) return run(null, memoryDb[storeName])
  return new Promise((resolve, reject) => {
    let tx
    try {tx=db.transaction(storeName,mode)}
    catch(error){db.close();reject(error);return}
    const store=tx.objectStore(storeName)
    let result,completed=false,finished=false
    const settle=()=>{if(completed&&finished){db.close();resolve(result)}}
    const fail=error=>{db.close();reject(error||new Error('健康数据库读写失败'))}
    tx.oncomplete=()=>{completed=true;settle()}
    tx.onerror=()=>fail(tx.error)
    tx.onabort=()=>fail(tx.error||new Error('健康数据库事务取消'))
    const abort=error=>{try{tx.abort()}catch{};fail(error)}
    // Queue IndexedDB requests while the transaction is active; do not defer
    // the initial operation to a microtask (notably fragile in WebKit).
    try {Promise.resolve(run(store,null)).then(value=>{result=value;finished=true;settle()}).catch(abort)}
    catch(error){abort(error)}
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
  if (!store) { mem.set(row[keyField], row); return }
  store.put(row)
}

const deleteByKey = (store, mem, key) => {
  if (!store) { mem.delete(key); return }
  store.delete(key)
}

// ---------- Health records + streaming batch writes ----------

/** Flush one streaming batch straight into IndexedDB (does NOT reload entire DB per batch!). */
export async function putHealthBatch(profileId,batch,{preserveExisting=false}={}) {
  if(!profileId||!Array.isArray(batch)||!batch.length)return {written:0}
  const mine=batch.filter(r=>r&&r.profileId===profileId&&r.id)
  if(!mine.length)return {written:0}
  if(!preserveExisting) {
    await withStore('records','readwrite',(store,mem)=>{for(const row of mine)putRow(store,mem,row,'id')})
    return {written:mine.length}
  }
  // Each import owns a new source. Keep existing ids unchanged so a failed
  // reimport can roll back only the current attempt, not the prior archive.
  return withStore('records','readwrite',(store,mem)=>{
    const unique=[...new Map(mine.map(row=>[row.id,row])).values()]
    let written=0
    if(!store) {
      for(const row of unique)if(!mem.has(row.id)){mem.set(row.id,row);written++}
      return {written,duplicate:mine.length-written}
    }
    return Promise.all(unique.map(row=>new Promise((resolve,reject)=>{
      const req=store.get(row.id)
      req.onerror=()=>reject(req.error)
      req.onsuccess=()=>{
        if(req.result){resolve();return}
        const put=store.add(row)
        put.onsuccess=()=>{written++;resolve()}
        put.onerror=()=>reject(put.error)
      }
    }))).then(()=>({written,duplicate:mine.length-written}))
  })
}

/** Save import metadata and refresh cached daily aggregates for the profile. */
export async function finalizeHealthImport(profileId, batchMeta) {
  if (profileId && batchMeta?.sourceId) {
    await withStore('imports', 'readwrite', (store, mem) => {
      putRow(store, mem, { ...batchMeta, profileId }, 'sourceId')
    })
  }
  return rebuildDailyAggregates(profileId)
}

export async function putHealthRecords(profileId, records, batchMeta = null) {
  if (!profileId || !Array.isArray(records)) return { inserted: 0, duplicate: 0 }
  const mine = records.filter(r => r && r.profileId === profileId && r.id)
  if (!mine.length && !batchMeta) return { inserted: 0, duplicate: 0 }
  const existing = await listHealthRecords(profileId)
  const existingIds = new Set(existing.map(r => r.id))
  const merged = deduplicateHealthRecords([...existing, ...mine])
  const mineIds = new Set(mine.map(m => m.id))
  const toWrite = merged.records.filter(r => mineIds.has(r.id))
  const inserted = toWrite.filter(r => !existingIds.has(r.id)).length
  const duplicate = mine.length - inserted

  await withStore('records', 'readwrite', (store, mem) => {
    for (const row of toWrite) putRow(store, mem, row, 'id')
  })
  if (batchMeta?.sourceId) {
    await finalizeHealthImport(profileId, batchMeta)
  } else if (toWrite.length) {
    await rebuildDailyAggregates(profileId)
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
  await rebuildDailyAggregates(profileId)
  return doomed.length
}

/** Rebuild compact per-day aggregate cache so DataPage/HealthDataSheet never rescan 850k rows. */
export async function rebuildDailyAggregates(profileId) {
  if (!profileId) return []
  const records = await listHealthRecords(profileId)
  const grouped = new Map()
  for (const r of records) {
    if (!r.day || !r.kind) continue
    const metricKey = r.kind === 'hrv' ? (r.metricType || 'vendor_unspecified') : (r.kind === 'daily_activity' ? (r.metricType || '') : '')
    const k = `${profileId}:${r.kind}:${metricKey}:${r.day}`
    if (!grouped.has(k)) grouped.set(k, { kind: r.kind, metricType: metricKey, rows: [] })
    grouped.get(k).rows.push(r)
  }
  const aggs = []
  for (const [key, g] of grouped) {
    const agg = aggregateDayRecords(g.kind, g.rows, { metricType: g.metricType })
    if (agg) aggs.push({ key, profileId, kind: g.kind, ...agg })
  }
  const existing = await listDailyAggregates(profileId)
  await withStore('dailyAggregates', 'readwrite', (store, mem) => {
    for (const old of existing) deleteByKey(store, mem, old.key)
    for (const row of aggs) putRow(store, mem, row, 'key')
  })
  return aggs
}

export async function listDailyAggregates(profileId) {
  if (!profileId) return []
  return withStore('dailyAggregates', 'readonly', (store, mem) => getAllByProfile(store, mem, profileId))
}

// ---------- Subjective daily recovery check-ins ----------

// Read and merge in one readwrite transaction. Separate reads followed by
// writes lose other feedback when two tabs update the same day concurrently.
async function updateDailyRecovery(profileId, day, update) {
  if (!profileId || !day) return null
  const key = `${profileId}:${day}`
  const makeRow = existing => ({ ...existing, ...update(existing || {}), key, profileId, day, updatedAt: new Date().toISOString() })
  return withStore('recovery', 'readwrite', (store, mem) => {
    if (!store) {
      const row=makeRow(mem.get(key))
      mem.set(key,row)
      return row
    }
    return new Promise((resolve,reject)=>{
      const request=store.get(key)
      request.onerror=()=>reject(request.error)
      request.onsuccess=()=>{
        try {
          const row=makeRow(request.result)
          const put=store.put(row)
          put.onsuccess=()=>resolve(row)
          put.onerror=()=>reject(put.error)
        } catch(error) {reject(error)}
      }
    })
  })
}
export async function saveDailyRecovery(profileId, day, patch) {
  return updateDailyRecovery(profileId,day,()=>patch)
}
// A single muscle toggle must merge the persisted map, not a stale UI snapshot.
export async function saveLocalDiscomfort(profileId,day,muscle,value) {
  return updateDailyRecovery(profileId,day,existing=>{
    const localDiscomfort={...existing.localDiscomfort}
    if(value) localDiscomfort[muscle]=true
    else delete localDiscomfort[muscle]
    return {localDiscomfort}
  })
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
    ...spec, key, profileId, equipmentId,
    loadContextVersion: (prev?.loadContextVersion || 0) + 1,
    updatedAt: new Date().toISOString(),
  }
  await withStore('equipmentSpecs', 'readwrite', (store, mem) => putRow(store, mem, next, 'key'))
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
  await withStore('dayConfirmations', 'readwrite', (store, mem) => {
    if (!status) deleteByKey(store, mem, key)
    else putRow(store, mem, { key, profileId, day, status, note, source, confirmedAt: new Date().toISOString() }, 'key')
  })
  return status ? { key, profileId, day, status, note, source } : null
}

export async function listDayConfirmations(profileId) {
  if (!profileId) return []
  return withStore('dayConfirmations', 'readonly', (store, mem) => getAllByProfile(store, mem, profileId))
}

// ---------- Private training phases ----------

export async function saveTrainingPhase(profileId, phase) {
  if (!profileId || !phase?.startDay || !phase?.endDay) return null
  const id = phase.id || `phase:${profileId}:${phase.startDay}:${Date.now()}`
  const row = { ...phase, id, profileId, updatedAt: new Date().toISOString() }
  await withStore('trainingPhases', 'readwrite', (store, mem) => putRow(store, mem, row, 'id'))
  return row
}

export async function listTrainingPhases(profileId) {
  if (!profileId) return []
  const all = await withStore('trainingPhases', 'readonly', (store, mem) => getAllByProfile(store, mem, profileId))
  return all.sort((a, b) => String(a.startDay).localeCompare(String(b.startDay)))
}

export async function deleteTrainingPhase(profileId, phaseId) {
  if (!profileId || !phaseId) return
  await withStore('trainingPhases', 'readwrite', (store, mem) => deleteByKey(store, mem, phaseId))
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

/**
 * Recovery uses only the non-overlapping 28-day baseline + last 7 days of
 * sleep/RHR/HRV. Read the relevant indexed kinds, not the complete private
 * archive (which may contain hundreds of thousands of heart-rate/step points).
 * Raw values remain authoritative, including HRV device/source checking.
 */
export async function loadProfileRecoveryBundle(profileId, today) {
  if (!profileId) return {records:[], recovery:[], movementMuscles:{}, sessionOverrides:{}}
  const start = addDays(today,-34)
  const kinds = ['sleep','resting_heart_rate','hrv']
  const relevant = row => row?.profileId === profileId && kinds.includes(row.kind) &&
    row.day >= start && row.day <= today
  const recordsPromise = withStore('records','readonly',(store,mem)=>{
    if (!store) return [...mem.values()].filter(relevant)
    // Backward compatibility with any older store missing the compound index.
    if (!store.indexNames.contains('by_profile_kind'))
      return getAllByProfile(store,mem,profileId).then(rows=>rows.filter(relevant))
    const index = store.index('by_profile_kind')
    return Promise.all(kinds.map(kind=>new Promise((resolve,reject)=>{
      const request = index.getAll([profileId,kind])
      request.onsuccess=()=>resolve((request.result||[]).filter(relevant))
      request.onerror=()=>reject(request.error)
    }))).then(groups=>groups.flat())
  })
  const [records,recovery,movementMuscles,sessionOverrides] = await Promise.all([
    recordsPromise,listDailyRecovery(profileId),listMovementMuscles(profileId),listSessionOverrides(profileId),
  ])
  return {records,recovery,movementMuscles,sessionOverrides}
}

/** Cheap existence check: do not deserialize the archive to render a
 * collapsed history-analysis entry. Confirmations are tiny per-day rows. */
export async function hasProfileHistoricalInputs(profileId){
  if(!profileId)return false
  const [count,confirmations]=await Promise.all([
    withStore('records','readonly',(store,mem)=>{
      if(!store)return [...mem.values()].some(r=>r.profileId===profileId)?1:0
      if(!store.indexNames.contains('by_profile'))return getAllByProfile(store,mem,profileId).then(rows=>rows.length)
      return new Promise((resolve,reject)=>{
        const req=store.index('by_profile').count(profileId)
        req.onsuccess=()=>resolve(req.result)
        req.onerror=()=>reject(req.error)
      })
    }),listDayConfirmations(profileId)
  ])
  return count>0||confirmations.length>0
}

/** Read only the records and metadata actually consumed by each analysis.
 * History needs the complete raw days (including heart-rate and step samples);
 * body/strength do not. The original full export/import remains untouched.
 */
export async function loadProfileAnalysisBundle(profileId, mode) {
  if (!profileId) return {records:[],recovery:[],movementMuscles:{},sessionOverrides:{},dayConfirmations:[],trainingPhases:[],goals:null}
  if(mode==='history'){
    const [records,recovery,sessionOverrides,dayConfirmations,trainingPhases]=await Promise.all([
      listHealthRecords(profileId),listDailyRecovery(profileId),listSessionOverrides(profileId),listDayConfirmations(profileId),listTrainingPhases(profileId)])
    return {records,recovery,sessionOverrides,dayConfirmations,trainingPhases}
  }
  const kinds=mode==='strength'?['weight','body_comp','sleep','resting_heart_rate','hrv']:['weight','body_comp']
  const relevant=row=>row?.profileId===profileId&&kinds.includes(row.kind)
  const recordsPromise=withStore('records','readonly',(store,mem)=>{
    if(!store)return [...mem.values()].filter(relevant)
    if(!store.indexNames.contains('by_profile_kind'))return getAllByProfile(store,mem,profileId).then(rows=>rows.filter(relevant))
    const index=store.index('by_profile_kind')
    return Promise.all(kinds.map(kind=>new Promise((resolve,reject)=>{
      const req=index.getAll([profileId,kind])
      req.onsuccess=()=>resolve((req.result||[]).filter(relevant))
      req.onerror=()=>reject(req.error)
    }))).then(groups=>groups.flat().sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0))
  })
  const [records,goals,recovery,movementMuscles,sessionOverrides]=await Promise.all([
    recordsPromise,getProfileGoals(profileId),
    mode==='strength'?listDailyRecovery(profileId):[],
    mode==='strength'?listMovementMuscles(profileId):{},
    mode==='strength'?listSessionOverrides(profileId):{},
  ])
  return {records,goals,recovery,movementMuscles,sessionOverrides}
}

/** Convenience snapshot loader strictly scoped to a single profileId. */
export async function loadProfileHealthBundle(profileId) {
  if (!profileId) {
    return { records: [], dailyAggregates: [], imports: [], recovery: [], equipmentSpecs: {}, movementMuscles: {}, sessionOverrides: {}, dayConfirmations: [], trainingPhases: [], goals: null }
  }
  const [records, dailyAggregates, imports, recovery, equipmentSpecs, movementMuscles, sessionOverrides, dayConfirmations, trainingPhases, goals] = await Promise.all([
    listHealthRecords(profileId),
    listDailyAggregates(profileId),
    listHealthImports(profileId),
    listDailyRecovery(profileId),
    listEquipmentSpecs(profileId),
    listMovementMuscles(profileId),
    listSessionOverrides(profileId),
    listDayConfirmations(profileId),
    listTrainingPhases(profileId),
    getProfileGoals(profileId),
  ])
  return { records, dailyAggregates, imports, recovery, equipmentSpecs, movementMuscles, sessionOverrides, dayConfirmations, trainingPhases, goals }
}
