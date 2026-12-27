// Durable Lite-native buddy transport, only inside an explicitly bound formal
// account scope. No old shared-room sync, no background resends, no owner data
// forwarded to helpers. Host owns the single-writer page and consent controls.
import { ACCOUNT_DRAFT_KEY, ACCOUNT_SYNC_KEY } from './accountScope.js'
import { DEVICE_KEY, STORE_KEY } from './store.js'
import { TRAINING_ARRAYS, validateDocument } from './schema.js'
import { validLitePartnerSet } from './accountPartnerV2.js'
import { assertBuddyTrainingSet, hasBuddyTrainingIntent } from './buddyTrainingV2.js'
import { encodeLitePartnerSubmit, validateLitePartnerAck, decodeLitePartnerRecord, decodeLitePartnerPull, isLitePartnerCursor } from './partnerNativeCodec.js'

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ENTRY=/^lite-partner:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const DRAFT_FORMAT='easy-pro-lite-partner-drafts-v1'
const INBOX_V1='easy-pro-lite-partner-inbox-v1'
const INBOX_FORMAT='easy-pro-lite-partner-inbox-v2'
const FULL_RESOLVED_LIMIT=128, RESOLVED_RECEIPT_LIMIT=1024
const EMPTY_ARCHIVE=()=>({prunedReceipts:0,latestPrunedCursor:'0'})
const MAX_DRAFT_BYTES=1_000_000, MAX_INBOX_BYTES=2_000_000
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const keys=(v,list)=>object(v)&&Object.keys(v).length===list.length&&list.every(k=>Object.hasOwn(v,k))
const uuid=v=>typeof v==='string'&&UUID.test(v)
const entryId=v=>typeof v==='string'&&ENTRY.test(v)
const clone=v=>JSON.parse(JSON.stringify(v))
const size=v=>new TextEncoder().encode(v).length
const cursorCmp=(a,b)=>a.length-b.length||(a<b?-1:a>b?1:0)
const stable=v=>Array.isArray(v)?'['+v.map(stable).join(',')+']':object(v)?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}':JSON.stringify(v)
const same=(a,b)=>stable(a)===stable(b)
const fail=(message,code='PARTNER_STORAGE')=>{throw Object.assign(new Error(message),{code})}
const stale=()=>fail('登录身份或训练档案已变化，操作已停止。','SESSION_CHANGED')
const corrupt=()=>fail('本机搭子原件无法核对，请保留原件并检查本机存储。','PARTNER_RECOVERY_REQUIRED')
const quota=()=>fail('训练搭子原件保存空间不足，请先备份并检查本机存储。','PARTNER_STORAGE_FULL')
const permission=()=>fail('对方尚未授权你代记。已保存的待确认记录不会自动重发。','PARTNER_NOT_AUTHORIZED')
function guard(scope,api) {
  if(!scope?.active||!uuid(scope.ownerId)||typeof scope.profileId!=='string'||!scope.profileId||api?.localIdentity?.()!==scope.ownerId)stale()
}
function parse(raw) {try{return JSON.parse(raw)}catch{return corrupt()}}
function writeCAS(scope,key,before,next,max) {
  const raw=JSON.stringify(next)
  if(size(raw)>max)quota()
  if(scope.getItem(key)!==before)stale()
  scope.setItem(key,raw)
  if(scope.getItem(key)!==raw)fail('本机搭子数据未完整保存。')
  return raw
}
function canonicalDraft(ownerId,helperId,clientId,payload) {
  // Preserve every byte of an extended pending operation even when its server
  // capability becomes unavailable. Never downgrade it to the old endpoint.
  if(hasBuddyTrainingIntent(payload)){
    if(!uuid(ownerId)||!uuid(helperId)||ownerId===helperId||typeof clientId!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(clientId))fail('代记所属账号无法核对。','INVALID_RECORD')
    return {ownerId,clientId,payload:assertBuddyTrainingSet(payload)}
  }
  if(typeof clientId!=='string'||/[\u0000-\u001f\u007f-\u009f]/.test(clientId)||!validLitePartnerSet(payload))fail('训练组格式不正确，未发送。','INVALID_RECORD')
  const encoded=encodeLitePartnerSubmit({ownerId,helperId,clientId,payload})
  if(!encoded.ok)fail('训练组或所属账号无法核对，未发送。','INVALID_RECORD')
  return {ownerId,clientId,payload:encoded.rpc.params.p_set}
}
function readDrafts(scope){
  const raw=scope.getItem(ACCOUNT_DRAFT_KEY)
  const box=raw===null?{format:DRAFT_FORMAT,ownerId:scope.ownerId,rows:[]}:parse(raw)
  if(!keys(box,['format','ownerId','rows'])||box.format!==DRAFT_FORMAT||box.ownerId!==scope.ownerId||!Array.isArray(box.rows)||box.rows.length>100||(raw!==null&&size(raw)>MAX_DRAFT_BYTES))corrupt()
  const seen=new Set(),rows=[]
  for(const row of box.rows){
    if(!keys(row,['ownerId','clientId','payload'])||seen.has(row.ownerId))corrupt()
    let checked
    try{checked=canonicalDraft(row.ownerId,scope.ownerId,row.clientId,row.payload)}catch{corrupt()}
    if(!same(checked,row))corrupt()
    seen.add(row.ownerId);rows.push(checked)
  }
  return {raw,box:{...box,rows}}
}
const draftFlights=new Map()

/** The UI may persist one exact uncertain submission per target account. An
 * unconfirmed ACK pins its client ID/payload even after reload or permission
 * changes. Other account scopes cannot inspect or clear it. */
export function createFormalPartnerDraftAdapter({api,getScope,getPartners,trainingVersion}={}) {
  const current=(expected)=>{
    const scope=getScope?.();guard(scope,api)
    if(expected!==undefined&&expected!==scope.ownerId)stale()
    return scope
  }
  const still=scope=>{if(getScope?.()!==scope)stale();guard(scope,api)}
  const target=(scope,owner)=>{if(!uuid(owner)||owner===scope.ownerId)fail('代记所属账号无法核对。','INVALID_INPUT');return owner}
  const flightKey=(scope,owner)=>scope.ownerId+':'+owner
  function save(scope,owner,pending){
    still(scope);target(scope,owner)
    if(!keys(pending,['clientId','payload']))fail('待确认记录无法核对。','INVALID_RECORD')
    const next=canonicalDraft(owner,scope.ownerId,pending.clientId,pending.payload)
    const {raw,box}=readDrafts(scope)
    const existing=box.rows.find(row=>row.ownerId===owner)
    if(existing){
      if(!same(existing,next))fail('这位搭子还有一条未确认记录，请先确认或保留原件。','PARTNER_PENDING')
      return next // Exact idempotent save; no overwrite or extra disk write.
    }
    if(box.rows.length>=100||draftFlights.has(flightKey(scope,owner)))fail('待确认记录过多或正在发送，请稍后重试。','PARTNER_PENDING')
    still(scope);writeCAS(scope,ACCOUNT_DRAFT_KEY,raw,{...box,rows:[...box.rows,next]},MAX_DRAFT_BYTES)
    return next
  }
  function clear(scope,owner,clientId,allowBusy=false){
    still(scope);target(scope,owner)
    if(!allowBusy&&draftFlights.has(flightKey(scope,owner)))fail('正在确认这条记录，请稍后处理。','PARTNER_PENDING')
    if(typeof clientId!=='string'||!clientId.trim())fail('待确认记录编号不正确。','INVALID_INPUT')
    const {raw,box}=readDrafts(scope),existing=box.rows.find(row=>row.ownerId===owner)
    if(!existing)return true
    if(existing.clientId!==clientId)fail('待确认记录编号已变化，不会删除其他记录。','PARTNER_PENDING')
    still(scope);writeCAS(scope,ACCOUNT_DRAFT_KEY,raw,{...box,rows:box.rows.filter(row=>row.ownerId!==owner)},MAX_DRAFT_BYTES)
    return true
  }
  return Object.freeze({
    getDraftScope(){try{return current().ownerId}catch{return null}},
    getTrainingVersion(){try{return trainingVersion?.(current().ownerId)===2?2:1}catch{return 1}},
    loadDraft(ownerId,expectedScope){
      const scope=current(expectedScope);target(scope,ownerId)
      const row=readDrafts(scope).box.rows.find(r=>r.ownerId===ownerId)
      return row?clone({clientId:row.clientId,payload:row.payload}):null
    },
    listDrafts(){const scope=current();return clone(readDrafts(scope).box.rows)},
    saveDraft(ownerId,pending,expectedScope){save(current(expectedScope),ownerId,pending);return true},
    clearDraft(ownerId,clientId,expectedScope){return clear(current(expectedScope),ownerId,clientId)},
    async submit(ownerId,clientId,payload,expectedScope){
      const scope=current(expectedScope);target(scope,ownerId)
      const partners=getPartners?.()
      if(!Array.isArray(partners)||!partners.some(p=>p?.id===ownerId&&p.allow===true))permission()
      const key=flightKey(scope,ownerId)
      if(draftFlights.has(key))fail('这条训练组正在确认，请稍后。','PARTNER_PENDING')
      // Always persist and re-read the exact bytes before the first network call;
      // a failed ACK never changes the draft or sends it on a future event.
      const pending=save(scope,ownerId,{clientId,payload})
      const stored=readDrafts(scope).box.rows.find(row=>row.ownerId===ownerId)
      if(!same(pending,stored))corrupt()
      still(scope)
      const token={};draftFlights.set(key,token)
      try {
        const response=await api.submitLiteRecord(ownerId,pending.clientId,clone(pending.payload),scope.ownerId)
        still(scope)
        const ack=validateLitePartnerAck(response,ownerId)
        const latest=readDrafts(scope).box.rows.find(row=>row.ownerId===ownerId)
        // Acknowledgement cannot clear a replacement draft or an unrelated identity.
        if(!latest||!same(latest,pending))stale()
        clear(scope,ownerId,clientId,true)
        return ack
      } finally {if(draftFlights.get(key)===token)draftFlights.delete(key)}
    }
  })
}

const allowedDisposition=new Set(['imported','retained-local','deleted','quarantined'])
function readInbox(scope) {
  if(!scope?.active||!uuid(scope.ownerId)||typeof scope.profileId!=='string'||!scope.profileId)stale()
  const raw=scope.getItem(ACCOUNT_SYNC_KEY)
  let journal=raw===null?{format:INBOX_FORMAT,ownerId:scope.ownerId,profileId:scope.profileId,cursor:'0',entries:[],archive:EMPTY_ARCHIVE()}:parse(raw)
  // Existing staged/full-raw v1 journals retain every original. They become
  // eligible for compaction only after their own durable cursor finalizes.
  if(journal?.format===INBOX_V1&&keys(journal,['format','ownerId','profileId','cursor','entries']))
    journal={...journal,format:INBOX_FORMAT,archive:EMPTY_ARCHIVE()}
  if(!keys(journal,['format','ownerId','profileId','cursor','entries','archive'])||journal.format!==INBOX_FORMAT||journal.ownerId!==scope.ownerId||
     journal.profileId!==scope.profileId||!isLitePartnerCursor(journal.cursor)||!Array.isArray(journal.entries)||(raw!==null&&size(raw)>MAX_INBOX_BYTES)||
     !keys(journal.archive,['prunedReceipts','latestPrunedCursor'])||!Number.isSafeInteger(journal.archive.prunedReceipts)||journal.archive.prunedReceipts<0||
     !isLitePartnerCursor(journal.archive.latestPrunedCursor)||cursorCmp(journal.archive.latestPrunedCursor,journal.cursor)>0||
     (journal.archive.prunedReceipts===0)!==(journal.archive.latestPrunedCursor==='0'))corrupt()
  const seenId=new Set(),seenCursor=new Set()
  for(const entry of journal.entries) {
    const row=entry?.original,compacted=entry?.compacted===true
    if(!keys(entry,compacted?['state','disposition','reason','original','compacted']:['state','disposition','reason','original'])||!allowedDisposition.has(entry.disposition)||typeof entry.reason!=='string'||
       !object(row)||!entryId(row.entry_id)||!isLitePartnerCursor(row.cursor)||row.cursor==='0'||seenId.has(row.entry_id)||seenCursor.has(row.cursor)||
       entry.state!==(cursorCmp(row.cursor,journal.cursor)<=0?'final':'staged'))corrupt()
    if(compacted&&(!resolved(entry)||!keys(row,['entry_id','cursor','created_by','received_at'])||!uuid(row.created_by)||row.created_by===scope.ownerId||typeof row.received_at!=='string'||!Number.isFinite(Date.parse(row.received_at))))corrupt()
    seenId.add(row.entry_id);seenCursor.add(row.cursor)
  }
  // The most recent committed cursor always has an exact retained boundary
  // receipt (or full original). An invented/pruned cursor can never be used.
  if(journal.cursor!=='0'&&!seenCursor.has(journal.cursor))corrupt()
  return {raw,journal}
}

const resolved=entry=>entry.state==='final'&&['imported','retained-local','deleted'].includes(entry.disposition)
// The immutable server record is the long-term archive, retrievable by the
// authenticated owner with a pull from an earlier cursor. Local quarantine
// and in-progress original evidence are NEVER pruned or compacted. Keep full
// recent resolved originals plus a bounded provenance window; old record IDs
// remain protected by local live rows/tombstones and the committed cursor.
function compactInbox(journal) {
  const ordered=[...journal.entries].sort((a,b)=>cursorCmp(a.original.cursor,b.original.cursor))
  const complete=ordered.filter(resolved),keep=new Set(complete.slice(-RESOLVED_RECEIPT_LIMIT).map(e=>e.original.entry_id))
  const full=new Set(complete.slice(-FULL_RESOLVED_LIMIT).map(e=>e.original.entry_id))
  let archive={...journal.archive}
  const entries=[]
  for(const entry of ordered) {
    const row=entry.original
    if(!resolved(entry)){entries.push(entry);continue}
    // A staged-v1 caller may have classified an unknown original as locally
    // deleted. Before shrinking ANY full raw row, independently replay its
    // structural/compatible decode. Unknown or invalid evidence stays full.
    const shrink=!full.has(row.entry_id)&&row.cursor!==journal.cursor
    if(shrink&&entry.compacted!==true&&!decodeLitePartnerRecord({expectedOwnerId:journal.ownerId,verifiedProfileId:journal.profileId,row,ownerMovements:[]}).ok){
      entries.push({...entry,disposition:'quarantined',reason:'archive-original-unverified'});continue
    }
    if(!keep.has(row.entry_id)&&row.cursor!==journal.cursor){
      if(!Number.isSafeInteger(archive.prunedReceipts+1))corrupt()
      archive={prunedReceipts:archive.prunedReceipts+1,latestPrunedCursor:cursorCmp(row.cursor,archive.latestPrunedCursor)>0?row.cursor:archive.latestPrunedCursor}
      continue
    }
    if(full.has(row.entry_id)||row.cursor===journal.cursor||entry.compacted===true){entries.push(entry);continue}
    if(!uuid(row.created_by)||row.created_by===journal.ownerId||typeof row.received_at!=='string'||!Number.isFinite(Date.parse(row.received_at))){
      // Do not turn an unexpected or invalid v1 original into a resolved
      // receipt; retain it as unresolved evidence rather than discard it.
      entries.push({...entry,disposition:'quarantined',reason:'archive-original-unverified'});continue
    }
    entries.push({...entry,compacted:true,original:{entry_id:row.entry_id,cursor:row.cursor,created_by:row.created_by,received_at:row.received_at}})
  }
  return {...journal,archive,entries}
}

/** Owner-only recovery view. Entries remain in the account-local journal;
 * staged means originals are safe but the page cursor has NOT advanced. */
export function readFormalPartnerInbox(scope) {
  return clone(readInbox(scope).journal)
}
// Missing fields in older records are safe; a present pause flag must be
// explicitly boolean false to resume. A damaged record cannot silently resume.
export function formalInboxPaused(state) {
  return !object(state)||['partnerInboxPaused','accountSyncPaused'].some(key=>Object.hasOwn(state,key)&&state[key]!==false)
}
function paused(scope) {
  const raw=scope.getItem(DEVICE_KEY)
  if(raw===null)return false
  const state=parse(raw)
  if(!object(state))corrupt()
  return formalInboxPaused(state)
}
function ownerDocument(scope,getDocument) {
  const before=getDocument?.(),raw=scope.getItem(STORE_KEY)
  if(!object(before)||validateDocument(before)||!TRAINING_ARRAYS.every(k=>Array.isArray(before[k]))||raw===null||JSON.stringify(before)!==raw)
    fail('本机训练档案已变化或未完整保存，请重新进入后接收。','PARTNER_DOCUMENT_STALE')
  if(before.profiles.length!==1||before.profiles[0].id!==scope.profileId||Object.hasOwn(before._tombstones??{},scope.profileId))
    fail('已核验的训练档案不可用，接收暂停。','PARTNER_PROFILE_MISSING')
  for(const field of ['sets','activities','sports','bodyStats','plans']){
    if(before[field].some(r=>r.profileId!==scope.profileId))fail('训练档案所属账号不一致，未接收。','OWNER_MISMATCH')
  }
  return {before,raw}
}
const rowAt=(document,field,id)=>document[field].filter(item=>item?.id===id)
const existsElsewhere=(document,id,except)=>TRAINING_ARRAYS.some(field=>field!==except&&rowAt(document,field,id).length>0)
const tomb=(document,id)=>Object.hasOwn(document._tombstones??{},id)?document._tombstones[id]:undefined
function recoveryMentions(value,id) {
  if(Array.isArray(value))return value.some(row=>recoveryMentions(row,id))
  if(!object(value))return false
  return value.id===id||Object.values(value).some(row=>recoveryMentions(row,id))
}
function planPage({before,decoded,response,journal,scope}) {
  const previous=new Map(journal.entries.map(entry=>[entry.original.entry_id,entry]))
  const byCursor=new Map(journal.entries.map(entry=>[entry.original.cursor,entry.original.entry_id]))
  const incoming=new Map(response.records.map(row=>[row.entry_id,row]))
  // If an earlier attempted page was journaled but not committed, no later
  // response may skip a retained staged row or change its immutable bytes.
  for(const entry of journal.entries) {
    if(entry.state==='staged'&&cursorCmp(entry.original.cursor,decoded.proposedCursor)<=0&&!incoming.has(entry.original.entry_id))corrupt()
  }
  const compatible=new Map(decoded.accepted.map(row=>[row.original.entry_id,row]))
  const bad=new Map(decoded.quarantined.map(row=>[row.original.entry_id,row.reason]))
  const definitions=new Map(decoded.accepted.filter(row=>row.movementDefinition).map(row=>[row.record.movementId,row.movementDefinition]))
  const next={...before,sets:[...before.sets],movements:[...before.movements]}
  const entries=[];let added=0,retained=0,quarantined=0,createdMoves=0
  for(const row of response.records) {
    const seen=previous.get(row.entry_id)
    if(seen&&(!same(seen.original,row)||seen.state!=='staged'))corrupt()
    if(byCursor.has(row.cursor)&&byCursor.get(row.cursor)!==row.entry_id)corrupt()
    let disposition,reason=''
    const accepted=compatible.get(row.entry_id),t=tomb(next,row.entry_id),local=rowAt(next,'sets',row.entry_id)
    // A partner's payload intentionally contains no recipient-task intent.
    // Mark only new generic receipts unassigned, leaving historical records
    // and the authenticated immutable transport payload intact.
    const acceptedRecord=accepted&&next.profiles.find(p=>p.id===scope.profileId)?.gymMode==='generic'
      ? {...accepted.record,planSlotId:null} : accepted?.record
    if(!accepted){
      disposition='quarantined';reason=bad.get(row.entry_id)||'unsupported-record'
    } else if(existsElsewhere(next,row.entry_id,'sets')||local.length>1||t!==undefined&&(t?.deleted!==true||t.kind!=='set')){
      disposition='quarantined';reason='record-id-conflict'
    } else if(t?.deleted===true){
      disposition='deleted';reason='local-tombstone'
    } else if(local.length===1){
      if(local[0].profileId!==scope.profileId){disposition='quarantined';reason='local-owner-conflict'}
      else if(seen&&seen.disposition!=='quarantined'||same(local[0],accepted.record)||same(local[0],acceptedRecord)){
        disposition='retained-local';reason='local-record-preserved'
      }else {disposition='quarantined';reason='existing-record-id-conflict'}
    } else if(recoveryMentions(next.correctionBackups,row.entry_id)){
      disposition='quarantined';reason='local-recovery-original'
    } else {
      const mid=accepted.record.movementId
      if(mid.startsWith('custom:')) {
        const existing=rowAt(next,'movements',mid),proposal=definitions.get(mid)
        if(Object.hasOwn(next._tombstones??{},mid)||existsElsewhere(next,mid,'movements')||existing.length>1||
           (existing.length===1&&accepted.record.movementName&&existing[0].name!==accepted.record.movementName)||
           (!existing.length&&!proposal)){
          disposition='quarantined';reason='local-movement-conflict'
        } else if(!existing.length){
          next.movements.push(clone(proposal));createdMoves++
        }
      }
      if(!disposition){
        next.sets.push(clone(acceptedRecord));disposition='imported';added++
      }
    }
    if(disposition==='quarantined')quarantined++
    else if(disposition!=='imported')retained++
    entries.push({state:'staged',disposition,reason,original:clone(row)})
  }
  const replaced=new Set(entries.map(e=>e.original.entry_id))
  return {document:added||createdMoves?next:before,added,retained,quarantined,entries,
    staged:{...journal,entries:[...journal.entries.filter(e=>!replaced.has(e.original.entry_id)),...entries].sort((a,b)=>cursorCmp(a.original.cursor,b.original.cursor))}}
}

const inboxFlights=new Map()
/** One owner page. Persist all immutable evidence with OLD cursor first,
 * commit exact document via the provider's synchronous compare-and-swap,
 * verify persisted bytes, and only then mark the page final. On any failure
 * replay by original cursor; existing local records/tombstones stay untouched.
 * User explicitly resumes paused restoration through host device settings. */
export function syncFormalPartnerInbox({scope,api,getDocument,commit,limit=100}={}) {
  guard(scope,api)
  if(!Number.isInteger(limit)||limit<1||limit>200)fail('接收页大小不正确。','INVALID_INPUT')
  const old=inboxFlights.get(scope.ownerId)
  if(old){
    if(old.scope!==scope)stale()
    return old.promise
  }
  const flight={scope}
  const run=async()=>{
    guard(scope,api)
    const loaded=readInbox(scope),cursor=loaded.journal.cursor
    const result=(extra={})=>({added:0,retained:0,quarantined:0,cursor,paused:false,...extra})
    if(paused(scope))return result({paused:true})
    ownerDocument(scope,getDocument)
    const response=await api.pullLiteRecords(cursor,limit,scope.ownerId)
    guard(scope,api)
    if(paused(scope))return result({paused:true})
    if(scope.getItem(ACCOUNT_SYNC_KEY)!==loaded.raw)stale()
    // Fresh document snapshot after network; edits made while pulling are valid.
    const {before,raw}=ownerDocument(scope,getDocument)
    const decoded=decodeLitePartnerPull({expectedOwnerId:scope.ownerId,verifiedProfileId:scope.profileId,after:cursor,response,ownerMovements:before.movements,limit})
    if(!decoded.ok)fail('接收回执账号或序号无法核对，原记录未改变。','PARTNER_INBOX_INVALID')
    if(!response.records.length){
      // Prioritize new arrivals. A stale historic quarantine must not starve newer authorized receipts.
      // An older catalogue may have preserved a newer preset's exact original
      // and already advanced its inbox cursor. Only that specific finalized
      // incompatibility can be retried after an upgrade. Re-fetch from the
      // current verified owner's immutable server archive before any local write.
      const recoverable=loaded.journal.entries.find(entry=>entry.state==='final'&&
        entry.disposition==='quarantined'&&entry.reason==='unknown-preset-version'&&
        !entry.compacted&&decodeLitePartnerRecord({expectedOwnerId:scope.ownerId,verifiedProfileId:scope.profileId,
          row:entry.original,ownerMovements:before.movements}).ok)
      if(recoverable){
        const after=(BigInt(recoverable.original.cursor)-1n).toString()
        const response=await api.pullLiteRecords(after,1,scope.ownerId)
        guard(scope,api)
        if(paused(scope))return result({paused:true})
        if(scope.getItem(ACCOUNT_SYNC_KEY)!==loaded.raw)stale()
        const {before,raw}=ownerDocument(scope,getDocument)
        const decoded=decodeLitePartnerPull({expectedOwnerId:scope.ownerId,verifiedProfileId:scope.profileId,after,response,
          ownerMovements:before.movements,limit:1})
        if(!decoded.ok||response.records.length!==1||decoded.accepted.length!==1||!same(response.records[0],recoverable.original))
          fail('搭子历史原件无法重新核对，原记录未改变。','PARTNER_INBOX_INVALID')
        // Reuse the existing ownership, tombstone, duplicate and cross-kind
        // protections. This virtual staging state is never written: the exact
        // old final quarantine is already durable evidence. Do not change its
        // original bytes or move, rewind or invent the current inbox cursor.
        const retryJournal={...loaded.journal,entries:loaded.journal.entries.map(entry=>entry===recoverable?{...entry,state:'staged'}:entry)}
        const plan=planPage({before,decoded,response,journal:retryJournal,scope})
        const final={...plan.staged,entries:plan.staged.entries.map(entry=>entry.original.entry_id===recoverable.original.entry_id?{...entry,state:'final'}:entry)}
        guard(scope,api)
        if(paused(scope))return result({paused:true})
        if(scope.getItem(ACCOUNT_SYNC_KEY)!==loaded.raw||scope.getItem(STORE_KEY)!==raw||getDocument()!==before)stale()
        if(size(JSON.stringify(final))>MAX_INBOX_BYTES)quota()
        if(plan.document!==before&&commit?.(plan.document,{fromSync:true,expectedDocument:before})!==true)
          fail('训练记录未完整保存，接收进度未改变。','PARTNER_DOCUMENT_SAVE')
        guard(scope,api)
        if(scope.getItem(STORE_KEY)!==JSON.stringify(plan.document))fail('训练记录落盘无法核对，接收进度未改变。','PARTNER_DOCUMENT_SAVE')
        if(paused(scope))return result({added:plan.added,retained:plan.retained,quarantined:plan.quarantined,paused:true})
        // A crash between document save and journal finalization simply leaves
        // the existing quarantine for exact idempotent recovery on re-open.
        writeCAS(scope,ACCOUNT_SYNC_KEY,loaded.raw,final,MAX_INBOX_BYTES)
        return result({added:plan.added,retained:plan.retained,quarantined:plan.quarantined})
      }
      return result()
    }
    const plan=planPage({before,decoded,response,journal:loaded.journal,scope})
    guard(scope,api)
    if(paused(scope))return result({paused:true})
    if(scope.getItem(STORE_KEY)!==raw||getDocument()!==before)stale()
    // Compact only already-final evidence before staging. Every current
    // page original stays full until the document and cursor commit verified.
    const staged=compactInbox(plan.staged)
    const final=compactInbox({...staged,cursor:decoded.proposedCursor,entries:staged.entries.map(entry=>
      cursorCmp(entry.original.cursor,decoded.proposedCursor)<=0?{...entry,state:'final'}:entry)})
    // Check both writes in advance. If either cannot fit without losing
    // unresolved originals, stop before the business document is changed.
    if(size(JSON.stringify(staged))>MAX_INBOX_BYTES||size(JSON.stringify(final))>MAX_INBOX_BYTES)quota()
    const stagedRaw=writeCAS(scope,ACCOUNT_SYNC_KEY,loaded.raw,staged,MAX_INBOX_BYTES)
    guard(scope,api)
    if(paused(scope))return result({paused:true})
    if(scope.getItem(STORE_KEY)!==raw||getDocument()!==before)stale()
    if(plan.document!==before&&commit?.(plan.document,{fromSync:true,expectedDocument:before})!==true)
      fail('训练记录未完整保存，接收进度未改变。','PARTNER_DOCUMENT_SAVE')
    guard(scope,api)
    if(scope.getItem(STORE_KEY)!==JSON.stringify(plan.document))fail('训练记录落盘无法核对，接收进度未改变。','PARTNER_DOCUMENT_SAVE')
    if(paused(scope))return result({added:plan.added,retained:plan.retained,quarantined:plan.quarantined,paused:true})
    writeCAS(scope,ACCOUNT_SYNC_KEY,stagedRaw,final,MAX_INBOX_BYTES)
    return result({added:plan.added,retained:plan.retained,quarantined:plan.quarantined,cursor:final.cursor})
  }
  // Defer into a microtask so the in-flight registry is set before any call.
  flight.promise=Promise.resolve().then(run).finally(()=>{if(inboxFlights.get(scope.ownerId)===flight)inboxFlights.delete(scope.ownerId)})
  inboxFlights.set(scope.ownerId,flight)
  return flight.promise
}
