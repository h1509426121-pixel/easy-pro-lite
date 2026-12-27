// Immutable local pre-upgrade checkpoint. Do not rotate the existing .bak,
// use LocalStorage quota twice, copy credentials, or touch a cloud endpoint.
const DB_NAME = 'easy-pro-local-upgrade-snapshots'
const STORE = 'versions'
const FORMAT = 'easy-pro-pre-upgrade-v1'
const DOC = 'easy-pro-store-v1'
const DEVICE = 'easy-pro-device-v1'
const SCOPE = /^easy-pro-lite-account-v2:[0-9a-f-]{36}:(.+)$/i
const scopedJournals = new Set([
  'easy-pro-account-v2-sync', 'easy-pro-account-v2-drafts',
  'easy-pro-v4-account-sync-journal', 'easy-pro-v3-private-backup-journal',
  'easy-pro-v3-backup-enabled',
])
const legacyDataKey = key => key === DOC || key === DEVICE || key === DOC+'.bak' ||
  key === DOC+'.corrupt' || /^easy-pro-store-v1\.corrupt\.[1-9]\d{0,8}$/.test(key)
export const isUpgradeDataKey = key => {
  if (typeof key !== 'string') return false
  if (legacyDataKey(key)) return true
  const scoped = SCOPE.exec(key)
  return Boolean(scoped && (legacyDataKey(scoped[1]) || scopedJournals.has(scoped[1])))
}
const check = (condition) => {
  if (!condition) throw new Error('升级前本机备份未能核对，原数据已保留。')
}
export function captureUpgradeEntries(store, listKeys) {
  const keys = [...new Set(listKeys())].filter(isUpgradeDataKey).sort((a,b)=>a.localeCompare(b))
  return keys.map(key=>[key,store.getItem(key)]).filter(([,raw])=>raw!==null)
}
const encoded = value => JSON.stringify(value)
async function digest(value) {
  const raw = new TextEncoder().encode(encoded(value))
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',raw))
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
}
const entryShape = entries => Array.isArray(entries) && entries.length > 0 &&
  entries.every(row=>Array.isArray(row)&&row.length===2&&isUpgradeDataKey(row[0])&&typeof row[1]==='string') &&
  new Set(entries.map(row=>row[0])).size===entries.length

async function validSnapshot(value, version) {
  return value?.format===FORMAT && value.version===version && entryShape(value.entries) &&
    typeof value.digest==='string' && value.digest===await digest(value.entries)
}

async function openDB(indexedDB) {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB_NAME,1)
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE)}
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
    request.onblocked=()=>reject(new Error('本机备份被另一个页面占用'))
  })
}
const transaction = async (indexedDB, mode, action) => {
  const db=await openDB(indexedDB)
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(STORE,mode), req=action(tx.objectStore(STORE))
      tx.oncomplete=()=>resolve(req.result)
      tx.onabort=()=>reject(tx.error||new Error('本机备份事务中断'))
      tx.onerror=()=>reject(tx.error||new Error('本机备份事务失败'))
    })
  } finally { db.close() }
}
export function upgradeSnapshotPersistence(version, indexedDB = globalThis.indexedDB) {
  return {
    read:()=>transaction(indexedDB,'readonly',store=>store.get(version)),
    add:value=>transaction(indexedDB,'readwrite',store=>store.add(value,version)),
  }
}
export async function ensureUpgradeSnapshot({store,listKeys,version,canWrite,persistence=upgradeSnapshotPersistence(version)}) {
  check(canWrite() && /^\d+\.\d+\.\d+$/.test(version))
  const entries=captureUpgradeEntries(store,listKeys)
  if(!entries.length)return {status:'empty'}
  check(entryShape(entries))
  const existing = await persistence.read()
  check(canWrite())
  if(existing!==undefined){
    check(await validSnapshot(existing,version))
    check(canWrite())
    return {status:'existing',snapshot:existing}
  }
  const snapshot = {format:FORMAT,version,createdAt:new Date().toISOString(),entries,digest:await digest(entries)}
  check(canWrite() && encoded(entries)===encoded(captureUpgradeEntries(store,listKeys)))
  await persistence.add(snapshot)
  const verified = await persistence.read()
  check(canWrite() && await validSnapshot(verified,version) && encoded(verified)===encoded(snapshot))
  check(canWrite() && encoded(entries)===encoded(captureUpgradeEntries(store,listKeys)))
  return {status:'created',snapshot:verified}
}
