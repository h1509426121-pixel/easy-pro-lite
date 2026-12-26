// Private per-record sync for *verified* account scopes only. No room keys,
// nickname authorization, client-clock conflict winners or full-document pushes.
import { emptyDocument, TRAINING_ARRAYS, validateDocument, normalizeSchemes } from './schema.js'
import { STORE_KEY,BACKUP_KEY,CORRUPT_KEY } from './store.js'
export const ACCOUNT_AUTO_SYNC_ENABLED=import.meta.env?.VITE_EASY_ACCOUNT_SYNC_V4==='true'
export const ACCOUNT_AUTO_SYNC_KEY='easy-pro-v4-account-sync-journal'
const fields={profile:'profiles',movement:'movements',set:'sets',activity:'activities',sport:'sports',body:'bodyStats',scheme:'plans',correction:'correctionBackups'}
const ownedKinds=new Set(['set','activity','sport','body','scheme'])
const deleteKinds=new Set(['movement','set','sport','body','scheme'])
const credentialFields=new Set(['accesstoken','refreshtoken','anonkey','servicekey','servicerolekey','apikey','authorization','password','passphrase','roomkey','credential','credentials','jwt','token','secret'])
const own=(o,k)=>Object.hasOwn(o,k)
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype
const clone=x=>JSON.parse(JSON.stringify(x))
const safeId=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=1024&&!/[\x00-\x1f\x7f]/.test(x)&&!['__proto__','constructor','prototype'].includes(x)
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x)
const rev=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n
const newer=(a,b)=>BigInt(a)>BigInt(b)
const hashRE=/^[0-9a-f]{64}$/
const MAX_BATCH_ROWS=100, MAX_BATCH_BYTES=256*1024
const fail=msg=>{throw new Error(msg)}
const key=(kind,id)=>JSON.stringify([kind,id])
const stable=x=>Array.isArray(x)?'['+x.map(stable).join(',')+']':obj(x)?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+stable(x[k])).join(',')+'}':JSON.stringify(x)
const bytes=x=>new TextEncoder().encode(typeof x==='string'?x:JSON.stringify(x))
async function sha256(value){
 if(!globalThis.crypto?.subtle)fail('本机缺少安全校验能力，记录仍保留。')
 const buffer=await crypto.subtle.digest('SHA-256',bytes(stable(value)))
 return [...new Uint8Array(buffer)].map(x=>x.toString(16).padStart(2,'0')).join('')
}
const digest=row=>sha256({value:row.value,deleted:row.deleted})
const operationId=()=>{
 if(globalThis.crypto?.randomUUID)return crypto.randomUUID()
 if(!globalThis.crypto?.getRandomValues)fail('无法生成安全同步编号。')
 const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128
 const s=[...b].map(x=>x.toString(16).padStart(2,'0')).join('')
 return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-')
}
function guard(scope,api){
 if(!scope?.active||!uuid(scope.ownerId)||!safeId(scope.profileId)||api?.localIdentity?.()!==scope.ownerId||
 typeof api.getAccountSyncPage!=='function'||typeof api.pushAccountSyncBatch!=='function')fail('账户未核验，同步已停止，记录仍保留。')
}
function safeTree(value,scope){
 if(Array.isArray(value))return value.every(v=>safeTree(v,scope))
 if(!obj(value))return value===null||['string','number','boolean'].includes(typeof value)
 return Object.entries(value).every(([name,v])=>{
  const k=name.replace(/[_-]/g,'').toLowerCase()
  return !credentialFields.has(k)&&(k!=='profileid'||v===scope.profileId)&&(k!=='ownerid'||v===scope.ownerId)&&safeTree(v,scope)
 })
}
function validateRow(row,scope){
 if(!obj(row)||!own(fields,row.kind)||!safeId(row.id)||typeof row.deleted!=='boolean'||!obj(row.value)||!safeTree(row.value,scope))fail('同步记录格式或归属异常。')
 if(row.deleted){
  if(!deleteKinds.has(row.kind)||row.value.kind!==row.kind||row.value.deleted!==true||Object.keys(row.value).some(k=>!['kind','deleted','updatedAt'].includes(k))||
   (own(row.value,'updatedAt')&&typeof row.value.updatedAt!=='string'))fail('删除记录无法核对。')
 }else{
  if(row.kind==='correction'){
   if(!/^sha:[0-9a-f]{64}:[1-9]\d*$/.test(row.id))fail('恢复原件编号无法核对。')
  }else if(row.value.id!==row.id)fail('记录编号无法核对。')
  if(row.kind==='profile'&&(row.id!==scope.profileId||typeof row.value.name!=='string'))fail('训练档案与已验证账户不一致。')
  if(ownedKinds.has(row.kind)&&row.value.profileId!==scope.profileId)fail('训练记录归属不一致。')
  if(validateDocument({[fields[row.kind]]:[row.value]}))fail('训练记录无法核对。')
 }
 return row
}
function validateDoc(doc,scope){
 if(!obj(doc)||doc._schemaVersion!==1||!obj(doc._tombstones)||validateDocument(doc)||
  !TRAINING_ARRAYS.every(f=>Array.isArray(doc[f]))||
  Object.keys(doc).some(k=>!['_schemaVersion','_tombstones','_syncPending','_syncVersions',...TRAINING_ARRAYS].includes(k))||
  doc.profiles.length!==1||doc.profiles[0].id!==scope.profileId||!safeTree(doc,scope))fail('本机训练档案无法核对，已保留原件。')
 return doc
}
// A row is identified by its immutable ID, not a name, content, history index,
// local clock, or another device's array ordering. Corrections are append-only
// evidence and have historically lacked IDs; hash + occurrence preserves them.
async function project(document,scope){
 const doc=validateDoc(clone(document),scope),result=new Map(),counts=new Map()
 const put=(r)=>{validateRow(r,scope);const k=key(r.kind,r.id);if(result.has(k))fail('同步记录编号重复，请保留原件。');result.set(k,r)}
 for(const [kind,field] of Object.entries(fields))for(const value of doc[field]){
  let id=value.id
  if(kind==='correction'){
   const h=await sha256(value),n=(counts.get(h)||0)+1;counts.set(h,n);id='sha:'+h+':'+n
  }
  put({kind,id,value,deleted:false})
 }
 for(const [id,value] of Object.entries(doc._tombstones)){
  // A simultaneous live and deleted version is *not* silently resurrected.
  put({kind:value?.kind,id,value,deleted:true})
 }
 const list=[...result.entries()]
 const digests=await Promise.all(list.map(([,r])=>digest(r)))
 list.forEach(([k,r],i)=>result.set(k,{...r,hash:digests[i]}))
 return result
}
function applyRows(document,rows,scope){
 const out=clone(document)
 for(const row of rows){
  validateRow(row,scope)
  const field=fields[row.kind]
  if(row.kind==='correction'){
   if(row.deleted)fail('恢复原件不能自动删除。')
   // Caller only provides new/unmodified authoritative rows. Keep duplicate
   // identical evidence if its occurrence ID is different.
   out[field].push(clone(row.value));continue
  }
  const at=out[field].findIndex(x=>x.id===row.id)
  if(row.deleted){
   if(at>=0)out[field].splice(at,1)
   if(own(out._tombstones,row.id)&&out._tombstones[row.id].kind!==row.kind)fail('多个记录共用删除编号，需核对原件。')
   out._tombstones[row.id]=clone(row.value)
  }else{
   if(at>=0)out[field][at]=clone(row.value)
   else out[field].push(clone(row.value))
   if(own(out._tombstones,row.id)&&out._tombstones[row.id].kind===row.kind)delete out._tombstones[row.id]
  }
 }
 return validateDoc(normalizeSchemes(out),scope)
}
const emptyJournal=scope=>({version:1,ownerId:scope.ownerId,profileId:scope.profileId,cursor:'0',rows:{},pending:null})
function validateJournal(j,scope){
 if(!obj(j)||j.version!==1||j.ownerId!==scope.ownerId||j.profileId!==scope.profileId||!rev(j.cursor)||!obj(j.rows)||
  !own(j,'pending')||Object.keys(j).some(k=>!['version','ownerId','profileId','cursor','rows','pending'].includes(k)))fail('同步进度无法核对，请保留原件。')
 for(const [k,v] of Object.entries(j.rows)){
  let parts;try{parts=JSON.parse(k)}catch{}
  if(!Array.isArray(parts)||parts.length!==2||!own(fields,parts[0])||!safeId(parts[1])||key(...parts)!==k||
   !obj(v)||!rev(v.revision)||v.revision==='0'||!hashRE.test(v.hash??''))fail('同步记录进度无法核对。')
 }
 if(j.pending!==null){
  if(!obj(j.pending)||!uuid(j.pending.operation)||!Array.isArray(j.pending.changes)||j.pending.changes.length<1||j.pending.changes.length>MAX_BATCH_ROWS||bytes(j.pending.changes).length>MAX_BATCH_BYTES)fail('待确认同步记录无法核对。')
  const ids=new Set()
  for(const c of j.pending.changes){
   validateRow(c,scope);const k=key(c.kind,c.id)
   if(ids.has(k)||!rev(c.expected)||c.expected!==(j.rows[k]?.revision||'0'))fail('待确认同步版本无法核对。')
   ids.add(k)
  }
 }
 return j
}
const readJournal=scope=>{
 const raw=scope.getItem(ACCOUNT_AUTO_SYNC_KEY)
 if(raw===null)return {raw,journal:emptyJournal(scope)}
 let j;try{j=JSON.parse(raw)}catch{fail('同步进度无法读取，请保留原件。')}
 return {raw,journal:validateJournal(j,scope)}
}
function writeJournal(scope,expected,journal){
 if(scope.getItem(ACCOUNT_AUTO_SYNC_KEY)!==expected)fail('同步进度刚刚更新，请重新打开。')
 const raw=JSON.stringify(validateJournal(journal,scope))
 scope.setItem(ACCOUNT_AUTO_SYNC_KEY,raw)
 if(scope.getItem(ACCOUNT_AUTO_SYNC_KEY)!==raw)fail('同步进度未完整保存，记录仍保留。')
 return {raw,journal}
}
async function pullAll(scope,api,after,allowed=()=>guard(scope,api)){
 let head=null,cursor=after,legacy=false
 const rows=[],ids=new Set()
 do{
  allowed();const p=await api.getAccountSyncPage(cursor,head,scope.ownerId);allowed()
  if(!obj(p)||p.owner_id!==scope.ownerId||p.profile_id!==scope.profileId||!rev(p.revision)||!rev(p.next)||
   newer(cursor,p.next)||newer(p.next,p.revision)||(head!==null&&head!==p.revision)||typeof p.legacy_backup!=='boolean'||
   !Array.isArray(p.rows)||p.rows.length>100||(!p.rows.length&&p.next!==p.revision))fail('云端同步分页无法核对。')
  head=p.revision;legacy=p.legacy_backup
  if(legacy)fail('账户已有旧版云备份，需先核对，不会自动覆盖。')
  let previous=cursor
  for(const row of p.rows){
   validateRow(row,scope);const k=key(row.kind,row.id)
   if(!rev(row.revision)||!newer(row.revision,previous)||newer(row.revision,p.next)||ids.has(k))fail('云端同步版本异常。')
   ids.add(k);previous=row.revision;rows.push(row)
  }
  if(p.next!==head&&previous!==p.next)fail('云端同步分页边界异常。')
  cursor=p.next
 }while(cursor!==head)
 const hashes=await Promise.all(rows.map(digest));allowed()
 return {revision:head,rows:rows.map((r,i)=>({...r,hash:hashes[i]}))}
}
const verifiedBootstraps=new WeakMap()
/** Authoritative read of all fenced pages before creating any local defaults. */
export async function fetchAccountSyncBootstrap({scope,api}){
 guard(scope,api)
 const {revision,rows}=await pullAll(scope,api,'0')
 if(revision==='0'&&rows.length)fail('云端空档案状态异常。')
 if(revision!=='0'&&!rows.some(r=>r.kind==='profile'&&!r.deleted&&r.id===scope.profileId))fail('云端档案不完整，未创建空白档案。')
 const journal={...emptyJournal(scope),cursor:revision}
 for(const r of rows)journal.rows[key(r.kind,r.id)]={revision:r.revision,hash:r.hash}
 const document=revision==='0'?null:applyRows(emptyDocument(),rows,scope)
 const bootstrap={document,revision,journal}
 // Bind the exact, unmodified result to verified scope and object identity.
 verifiedBootstraps.set(bootstrap,{scope,api,raw:JSON.stringify(bootstrap)})
 return bootstrap
}
export function installAccountSyncBootstrap({scope,bootstrap}){
 const proof=verifiedBootstraps.get(bootstrap)
 if(!proof||proof.scope!==scope||proof.raw!==JSON.stringify(bootstrap))fail('云端恢复版本尚未核对。')
 guard(scope,proof.api)
 if(!bootstrap.document||bootstrap.revision==='0'||scope.getItem(STORE_KEY)!==null||scope.getItem(BACKUP_KEY)!==null||scope.getItem(CORRUPT_KEY)!==null||scope.getItem(ACCOUNT_AUTO_SYNC_KEY)!==null)fail('本机已有档案或恢复原件，不会覆盖。')
 const document=validateDoc(bootstrap.document,scope)
 const raw=JSON.stringify(document)
 // Cloud is authoritative and already ACKed. STORE first; if journal quota
 // fails, the valid local document and remote rows remain. A later sync with
 // cursor 0 matches identical rows and can reconstruct the baseline.
 scope.setItem(STORE_KEY,raw)
 if(scope.getItem(STORE_KEY)!==raw)fail('本机云端恢复未保存。')
 writeJournal(scope,null,bootstrap.journal)
 return bootstrap
}
/** New identity: exactly one canonical blank profile + scheme, cloud first.
 * A second device cannot create a conflicting default; restore the winner. */
export async function initializeAccountSyncBootstrap({scope,api,document}){
 guard(scope,api)
 if(scope.getItem(STORE_KEY)!==null||scope.getItem(BACKUP_KEY)!==null||scope.getItem(CORRUPT_KEY)!==null||scope.getItem(ACCOUNT_AUTO_SYNC_KEY)!==null)fail('本机已有档案或恢复原件，不会自动创建。')
 let b=await fetchAccountSyncBootstrap({scope,api})
 if(!b.document){
  const rows=[...(await project(document,scope)).values()]
  if(rows.length!==2||!rows.some(r=>r.kind==='profile'&&!r.deleted&&r.value.gymMode==='generic')||
   !rows.some(r=>r.kind==='scheme'&&!r.deleted&&r.id==='scheme:default:'+scope.profileId&&r.value.entryType==='planScheme'&&r.value.source==='blank'&&r.value.active===true))fail('初始训练档案格式异常。')
  const changes=rows.map(({hash,...r})=>({...r,expected:'0'})),operation=operationId()
  guard(scope,api);const ack=await api.pushAccountSyncBatch(operation,changes,scope.ownerId);guard(scope,api)
  await checkAck(scope,{operation,changes},ack)
  // A conflict is the concurrently initialized account's winner. Never write
  // the losing local profile/timestamp/plan. A lost network ACK is safe: the
  // next login repeats authoritative pull rather than issuing blind init.
  b=await fetchAccountSyncBootstrap({scope,api})
  if(!b.document)fail('初始云端档案没有可靠确认。')
 }
 return installAccountSyncBootstrap({scope,bootstrap:b})
}
async function checkAck(scope,p,ack){
 if(!obj(ack)||ack.owner_id!==scope.ownerId||ack.profile_id!==scope.profileId||ack.operation_id!==p.operation||
 !['applied','already','conflict'].includes(ack.status)||!Array.isArray(ack.rows))fail('云端没有可靠确认。')
 if(ack.status==='conflict'){if(ack.rows.length)fail('冲突确认格式异常。');return []}
 if(ack.rows.length!==p.changes.length)fail('同步确认记录数量异常。')
 const result=[]
 for(let i=0;i<ack.rows.length;i++){
  const r=validateRow(ack.rows[i],scope),c=p.changes[i]
  if(r.kind!==c.kind||r.id!==c.id||!rev(r.revision)||!newer(r.revision,c.expected)||
   stable({value:r.value,deleted:r.deleted})!==stable({value:c.value,deleted:c.deleted}))fail('同步确认内容或版本异常。')
  result.push({...r,hash:await digest(r)})
 }
 return result
}
/** No writes to STORE behind React. commitDocument must atomically check
 * expectedDocument and disk ownership; returns true only after readback. */
export function createAccountAutoSync({scope,api,getDocument,commitDocument,isEnabled=()=>true}){
 let stopped=false,flight=null
 const allowed=()=>{guard(scope,api);if(stopped||isEnabled()!==true)fail('同步已暂停，原记录保留。')}
 const capture=async()=>{
  allowed();const document=getDocument(),raw=JSON.stringify(document)
  if(!document||scope.getItem(STORE_KEY)!==raw)fail('本机数据刚刚更新，请刷新后再试。')
  const rows=await project(document,scope)
  allowed()
  if(getDocument()!==document||scope.getItem(STORE_KEY)!==raw||JSON.stringify(document)!==raw)return null
  return {document,raw,rows}
 }
 const current=c=>getDocument()===c.document&&scope.getItem(STORE_KEY)===c.raw&&JSON.stringify(c.document)===c.raw
 const setBaseline=(journal,rows,cursor=journal.cursor)=>{
  const base={...journal.rows}
  for(const r of rows)base[key(r.kind,r.id)]={revision:r.revision,hash:r.hash}
  return {...journal,cursor,rows:base,pending:null}
 }
 const send=async loaded=>{
  allowed();const p=loaded.journal.pending,ack=await api.pushAccountSyncBatch(p.operation,p.changes,scope.ownerId);allowed()
  const confirmed=await checkAck(scope,p,ack);allowed()
  // A late local edit is not overwritten; ACK records only what was sent.
  // Retried operation bytes are identical; an older successful ACK never
  // advances the pull cursor past another device's intervening updates.
  return {loaded:writeJournal(scope,loaded.raw,ack.status==='conflict'?{...loaded.journal,pending:null}:setBaseline(loaded.journal,confirmed)),conflict:ack.status==='conflict'}
 }
 const run=async()=>{
  allowed()
  let loaded=readJournal(scope)
  if(loaded.journal.pending){const sent=await send(loaded);loaded=sent.loaded}
  let cap=await capture();if(!cap)return {status:'pending'}
  const pulled=await pullAll(scope,api,loaded.journal.cursor,allowed)
  // User edits while using both phones may race a pull. Read current rows,
  // then compare with durable baseline; never use the pre-network object.
  cap=await capture();if(!cap)return {status:'pending'}
  const apply=[],conflicts=[]
  for(const r of pulled.rows){
   const k=key(r.kind,r.id),local=cap.rows.get(k),base=loaded.journal.rows[k]
   if(base&&newer(base.revision,r.revision))fail('云端记录版本回退，原记录保留。')
   if(local?.hash===r.hash)continue
   if(base?.hash===r.hash)continue // local edited after confirmed cloud row
   if((base&&local?.hash===base.hash)||(!base&&!local))apply.push(r)
   else conflicts.push({kind:r.kind,id:r.id})
  }
  // Missing records are not implicit deletion. Require explicit tombstone;
  // a malformed/corrupt local deletion cannot silently erase cloud history.
  for(const k of Object.keys(loaded.journal.rows))if(!cap.rows.has(k)){
   const [kind,id]=JSON.parse(k)
   if(!conflicts.some(x=>x.kind===kind&&x.id===id))conflicts.push({kind,id})
  }
  if(conflicts.length)return {status:'conflict',conflicts}
  allowed();if(!current(cap))return {status:'pending'}
  if(apply.length){
   const next=applyRows(cap.document,apply,scope)
   // If commit succeeds but journal write fails, original cloud is preserved;
   // a subsequent pull sees matching content and repairs the baseline. If
   // another local edit intervenes before recovery, fail closed as conflict.
   if(commitDocument(next,cap.document)!==true)return {status:'pending'}
   if(getDocument()!==next||scope.getItem(STORE_KEY)!==JSON.stringify(next))fail('本机同步确认未完整保存。')
  }
  loaded=writeJournal(scope,loaded.raw,setBaseline(loaded.journal,pulled.rows,pulled.revision))
  // Upload bounded batches, preserving an exact pending journal before each
  // request. Row-level CAS means disjoint edits from two devices both commit.
  for(let round=0;round<6;round++){
   cap=await capture();if(!cap)return {status:'pending'}
   const changes=[]
   for(const [k,r] of cap.rows){
    const base=loaded.journal.rows[k]
    if(base?.hash===r.hash)continue
    const {hash,...payload}=r,c={...payload,expected:base?.revision||'0'}
    if(!base&&c.deleted)fail('缺少原记录的删除状态需核对，未上传。')
    if(bytes([...changes,c]).length>MAX_BATCH_BYTES){if(!changes.length)fail('有单条记录过大，请先导出备份。');break}
    changes.push(c);if(changes.length>=MAX_BATCH_ROWS)break
   }
   if(!changes.length)return {status:'synced',revision:loaded.journal.cursor}
   allowed();if(!current(cap))return {status:'pending'}
   loaded=writeJournal(scope,loaded.raw,{...loaded.journal,pending:{operation:operationId(),changes}})
   const sent=await send(loaded);loaded=sent.loaded
   if(sent.conflict)return {status:'pending'} // pull/review next wake, never overwrite
  }
  return {status:'pending'}
 }
 return Object.freeze({sync(){if(flight)return flight;const work=run().finally(()=>{if(flight===work)flight=null});flight=work;return work},stop(){stopped=true}})
}
