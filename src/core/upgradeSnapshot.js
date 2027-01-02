// Immutable local pre-upgrade checkpoint. Do not rotate the existing .bak,
// use LocalStorage quota twice, copy credentials, or touch a cloud endpoint.
import { parseBackup, TRAINING_ARRAYS } from './schema.js'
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
// The allowlisted entries are pairs of strings. Pairwise byte equality is
// equivalent to encoding the ordered pairs, without allocating multiple large
// escaped copies. Keep the exact original SHA-256 encoding for every snapshot.
const sameEntries=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((row,i)=>
  Array.isArray(row)&&Array.isArray(b[i])&&row.length===2&&b[i].length===2&&row[0]===b[i][0]&&row[1]===b[i][1])
const sameCheckpoint=(a,b)=>{
  const keys=Object.keys(b)
  return Object.keys(a).length===keys.length&&Object.keys(a).every((key,i)=>key===keys[i])&&
    keys.every(key=>key==='entries'?sameEntries(a.entries,b.entries):a[key]===b[key])
}
async function digest(value) {
  const raw = new TextEncoder().encode(encoded(value))
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',raw))
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
}
const entryShape = entries => Array.isArray(entries) && entries.length > 0 &&
  entries.every(row=>Array.isArray(row)&&row.length===2&&isUpgradeDataKey(row[0])&&typeof row[1]==='string') &&
  new Set(entries.map(row=>row[0])).size===entries.length

const validVersion = version => typeof version==='string' && /^\d+\.\d+\.\d+$/.test(version)
const validBuild = buildId => typeof buildId==='string' && /^[0-9a-f]{16}$/.test(buildId)
export function upgradeSnapshotKey(version,buildId) {
  check(validVersion(version) && validBuild(buildId))
  return version+'@'+buildId
}
async function validSnapshot(value, version, buildId) {
  // Old semantic-version-only entries have no build identity and are
  // recoverable, never proof that a current build made its own checkpoint.
  const keys=['format','version','createdAt','entries','digest',...(buildId===undefined?[]:['buildId'])]
  return value?.format===FORMAT && value.version===version && value.buildId===buildId &&
    Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k)) &&
    typeof value.createdAt==='string' && entryShape(value.entries) &&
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
export function upgradeSnapshotPersistence(version,buildId,indexedDB = globalThis.indexedDB) {
  const key=upgradeSnapshotKey(version,buildId)
  return {
    read:()=>transaction(indexedDB,'readonly',store=>store.get(key)),
    add:value=>transaction(indexedDB,'readwrite',store=>store.add(value,key)),
  }
}
export async function ensureUpgradeSnapshot({store,listKeys,version,buildId,canWrite,persistence}) {
  upgradeSnapshotKey(version,buildId)
  check(canWrite())
  const storage=persistence||upgradeSnapshotPersistence(version,buildId)
  const entries=captureUpgradeEntries(store,listKeys)
  if(!entries.length)return {status:'empty'}
  check(entryShape(entries))
  const existing = await storage.read()
  check(canWrite())
  if(existing!==undefined){
    check(await validSnapshot(existing,version,buildId))
    check(canWrite())
    return {status:'existing',snapshot:existing}
  }
  const snapshot = {format:FORMAT,version,buildId,createdAt:new Date().toISOString(),entries,digest:await digest(entries)}
  check(canWrite() && sameEntries(entries,captureUpgradeEntries(store,listKeys)))
  await storage.add(snapshot)
  const verified = await storage.read()
  check(canWrite() && await validSnapshot(verified,version,buildId) && sameCheckpoint(verified,snapshot))
  check(canWrite() && sameEntries(entries,captureUpgradeEntries(store,listKeys)))
  return {status:'created',snapshot:verified}
}

// Read-only cursor; a missing DB is not created by the rescue operation.
async function readStoredCheckpoints(indexedDB=globalThis.indexedDB) {
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB_NAME,1)
    request.onupgradeneeded=()=>request.transaction.abort()
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
    request.onblocked=()=>reject(new Error('本机备份被另一个页面占用'))
  })
  try {
    return await new Promise((resolve,reject)=>{
      const rows=[],tx=db.transaction(STORE,'readonly'),req=tx.objectStore(STORE).openCursor()
      req.onsuccess=()=>{const cursor=req.result;if(cursor){rows.push([cursor.key,cursor.value]);cursor.continue()}}
      tx.oncomplete=()=>resolve(rows)
      tx.onabort=()=>reject(tx.error)
      tx.onerror=()=>reject(tx.error)
    })
  } finally {db.close()}
}

function readableMain(entries) {
  // Require a complete, self-consistent primary, not a guessed repair or
  // current preference/name that could point at a previous device user.
  const raw=entries.find(([key])=>key===DOC)?.[1]
  if(!raw)return null
  try{
    const parsed=JSON.parse(raw)
    if(parsed._schemaVersion!==1 || !TRAINING_ARRAYS.every(k=>Array.isArray(parsed[k])) || !parsed.profiles.length)return null
    parseBackup(raw)
    return {raw,profileIds:parsed.profiles.map(p=>p.id).sort(),groups:parsed.sets.length}
  }catch{return null}
}
const localRescueEntries=entries=>entries.filter(([key])=>legacyDataKey(key))
const accountContext=listKeys=>listKeys().some(key=>typeof key==='string'&&(SCOPE.test(key) ||
  /^(easy-pro-v2-account-(auth|lease)-v1|easy-pro-v4-(account-entry|last-verified-name)|easy-pro-account-v2-reviewed-bindings)$/.test(key)))
async function localRescueCheckpoint(key,snapshot,main){
  // Historical original files may contain unverified owners or isolated raw
  // data from earlier accidents. Only the verified matching primary leaves
  // the gate; other checkpoint entries remain intact inside IndexedDB.
  const entries=[[DOC,main.raw]]
  return {key,snapshot:{format:'easy-pro-upgrade-rescue-subset-v1',version:snapshot.version,
    ...(snapshot.buildId?{buildId:snapshot.buildId}:{}),createdAt:snapshot.createdAt,
    entries,digest:await digest(entries)}}
}

// A manually requested rescue never attempts a storage write or adopts a
// prior snapshot. Current original bytes and past checkpoints are separate.
// This gate runs before account identity verification; export only non-account
// legacy data. Original account-scoped immutable copies remain inside IDB.
export async function createUpgradeRescue({store,listKeys,version,buildId,canWrite,readSnapshots=readStoredCheckpoints}) {
  check(canWrite())
  const allEntries=captureUpgradeEntries(store,listKeys)
  check(entryShape(allEntries))
  const entries=localRescueEntries(allEntries)
  const current={entries,digest:await digest(entries)}
  let historyUnavailable=false,skippedSnapshots=0,stored=[]
  const ambiguousAccount=accountContext(listKeys)
  const verifiedCurrent=ambiguousAccount?null:readableMain(entries)
  let accountDataExcluded=ambiguousAccount||allEntries.length!==entries.length,historyWithheld=false
  try{stored=await readSnapshots()}catch{historyUnavailable=true}
  const snapshots=[],history=[]
  for(const [key,snapshot] of stored){
    const parts=typeof key==='string' && key.match(/^(\d+\.\d+\.\d+)(?:@([0-9a-f]{16}))?$/)
    if(!parts || !await validSnapshot(snapshot,parts[1],parts[2])){skippedSnapshots++;continue}
    if(snapshot.entries.some(([name])=>!legacyDataKey(name)))accountDataExcluded=true
    const main=readableMain(snapshot.entries)
    if(!verifiedCurrent||!main||encoded(main.profileIds)!==encoded(verifiedCurrent.profileIds)){historyWithheld=true;continue}
    const derived=await localRescueCheckpoint(key,snapshot,main)
    snapshots.push(derived)
    history.push({key,createdAt:snapshot.createdAt,groups:main.groups,raw:main.raw})
  }
  check(canWrite() && ambiguousAccount===accountContext(listKeys) && sameEntries(allEntries,captureUpgradeEntries(store,listKeys)))
  history.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
  return {raw:JSON.stringify({format:'easy-pro-upgrade-rescue-v1',version,buildId:validBuild(buildId)?buildId:null,current,
    snapshots,historyUnavailable,skippedSnapshots,accountDataExcluded,historyWithheld},null,2),readable:verifiedCurrent?.raw||null,
    history,historyUnavailable,skippedSnapshots,accountDataExcluded,historyWithheld,hasLocalData:Boolean(entries.length||snapshots.length)}
}
