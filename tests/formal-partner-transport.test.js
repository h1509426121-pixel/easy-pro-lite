import { describe, expect, it, vi } from 'vitest'
import { createFormalPartnerDraftAdapter, syncFormalPartnerInbox, readFormalPartnerInbox } from '../src/core/formalPartnerTransport'
import { ACCOUNT_DRAFT_KEY, ACCOUNT_SYNC_KEY, createAccountScopedStorage, verifiedAccountIdentity } from '../src/core/accountScope'
import { emptyDocument, withoutRecord } from '../src/core/schema'
import { DEVICE_KEY, STORE_KEY } from '../src/core/store'
const A='00000000-0000-4000-8000-000000000001', B='00000000-0000-4000-8000-000000000002', C='00000000-0000-4000-8000-000000000003'
const eid=i=>'lite-partner:00000000-0000-4000-8000-'+String(i).padStart(12,'0')
const stamp='2026-12-25T10:00:00.000Z'
const payload={day:'2026-12-25',movementId:'preset:bench-press',movementName:'卧推',equipmentId:'',mode:'total',weight:20,reps:8,perSide:false,note:'合成组'}
const event=(i,set=payload)=>({cursor:String(i),entry_id:eid(i),created_by:B,received_at:stamp,payload:{...set,id:eid(i),createdAt:stamp,updatedAt:stamp}})
const page=(records,after='0',owner=A)=>({owner_id:owner,records,server_cursor:records.at(-1)?.cursor??after})
const defer=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const clone=o=>JSON.parse(JSON.stringify(o))
function fixture(){
 const values=new Map(), storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)}
 let failWrite=()=>false
 const physical={...storage,setItem:(k,v)=>{if(failWrite(k,v))throw Error('disk full');storage.setItem(k,v)}}
 const identity=verifiedAccountIdentity({user_id:A,legacy_profile_id:'exact-owner-profile',must_change_password:false},A)
 const scope=createAccountScopedStorage({identity,storage:physical,getIdentity:()=>identity,getLegacyCloud:()=>({roomKey:''})})
 let doc={...emptyDocument(),profiles:[{id:scope.profileId,name:'合成主人'}]}
 scope.setItem(STORE_KEY,JSON.stringify(doc))
 let current=A, onscreen=scope, partners=[{id:B,name:'搭子',allow:true}]
 let shouldCommit=true
 const api={localIdentity:()=>current,submitLiteRecord:vi.fn(async(owner,clientId,set)=>({owner_id:owner,entry_id:eid(10),duplicate:false})),
   pullLiteRecords:vi.fn(async(after)=>page([],after))}
 const getDocument=()=>doc
 const commit=vi.fn((next,{expectedDocument,fromSync})=>{
  if(!shouldCommit||expectedDocument!==doc||fromSync!==true)return false
  scope.setItem(STORE_KEY,JSON.stringify(next));doc=next;return true
 })
 const drafts=()=>createFormalPartnerDraftAdapter({api,getScope:()=>onscreen,getPartners:()=>partners})
 const inbox=()=>syncFormalPartnerInbox({scope,api,getDocument,commit,limit:20})
 const setDoc=next=>{scope.setItem(STORE_KEY,JSON.stringify(next));doc=next}
 return {scope,api,commit,drafts,inbox,getDocument,setDoc,storage,values,setFail:f=>{failWrite=f},setIdentity:x=>{current=x},setScope:x=>{onscreen=x},setPartners:x=>{partners=x},allowCommit:x=>{shouldCommit=x}}
}
describe('durable formal partner drafts',()=>{
 it('writes exact draft before network, survives uncertain ACK/restart, reuses ID, clears only verified ACK',async()=>{
  const f=fixture(),d=f.drafts(),p={clientId:'stable-1',payload}
  expect(d.getDraftScope()).toBe(A);expect(d.saveDraft(B,p,A)).toBe(true)
  f.api.submitLiteRecord.mockImplementationOnce(async()=>{
    expect(d.loadDraft(B,A)).toEqual(p);throw Error('network')
  })
  await expect(d.submit(B,p.clientId,p.payload)).rejects.toThrow('network')
  const next=f.drafts();expect(next.listDrafts()).toEqual([{ownerId:B,...p}])
  expect(next.loadDraft(B,A)).toEqual(p)
  expect(()=>next.saveDraft(B,{clientId:'different',payload},A)).toThrow()
  expect(()=>next.saveDraft(B,{clientId:p.clientId,payload:{...payload,weight:50}},A)).toThrow()
  const ack=await next.submit(B,p.clientId,p.payload)
  expect(ack).toMatchObject({owner_id:B,entry_id:eid(10)})
  expect(f.api.submitLiteRecord).toHaveBeenLastCalledWith(B,p.clientId,p.payload,A)
  expect(next.clearDraft(B,p.clientId,A)).toBe(true)
  expect(next.loadDraft(B,A)).toBeNull()
 })
 it('keeps revoked draft, no automatic resend, wrong receipt or identity cannot erase it',async()=>{
  const f=fixture(),d=f.drafts();const p={clientId:'stable-2',payload}
  d.saveDraft(B,p,A);f.setPartners([{id:B,allow:false}])
  await expect(d.submit(B,p.clientId,p.payload)).rejects.toThrow()
  expect(f.api.submitLiteRecord).not.toHaveBeenCalled();expect(d.loadDraft(B,A)).toEqual(p)
  f.setPartners([{id:B,allow:true}])
  f.api.submitLiteRecord.mockResolvedValueOnce({owner_id:C,entry_id:eid(11),duplicate:false})
  await expect(d.submit(B,p.clientId,p.payload)).rejects.toThrow()
  expect(d.loadDraft(B,A)).toEqual(p)
  const old=defer(),entered=defer();f.api.submitLiteRecord.mockImplementationOnce(async()=>{entered.resolve();return old.promise})
  const sending=d.submit(B,p.clientId,p.payload);const check=expect(sending).rejects.toThrow()
  await entered.promise;f.setIdentity(C);old.resolve({owner_id:B,entry_id:eid(11),duplicate:false});await check
  expect(d.getDraftScope()).toBeNull()
  f.setIdentity(A);expect(d.loadDraft(B,A)).toEqual(p)
 })
 it('refuses network on denied durable write and wrong scope, and preserves conflicting drafts',async()=>{
  const f=fixture(),d=f.drafts();f.setFail(k=>k.endsWith(ACCOUNT_DRAFT_KEY))
  await expect(d.submit(B,'stable-3',payload)).rejects.toThrow()
  expect(f.api.submitLiteRecord).not.toHaveBeenCalled()
  f.setFail(()=>false)
  expect(()=>d.saveDraft(B,{clientId:'stable-3',payload},C)).toThrow()
  expect(d.saveDraft(B,{clientId:'stable-3',payload},A)).toBe(true)
  expect(()=>d.clearDraft(B,'old-receipt',A)).toThrow()
  expect(d.loadDraft(B,A).clientId).toBe('stable-3')
 })
})
describe('owner inbox crash-safe receive',()=>{
 it('journals originals and quarantine before CAS, adds exact profile and shared custom definition only once',async()=>{
  const f=fixture(),custom={...payload,movementId:'custom:supplied-move',movementName:'自定义组'}
  const rows=[event(1,payload),event(2,custom),event(3,custom),event(4,{...payload,movementId:'unknown:id'})]
  f.api.pullLiteRecords.mockResolvedValueOnce(page(rows))
  const r=await f.inbox()
  expect(r).toMatchObject({added:3,quarantined:1,cursor:'4'})
  expect(f.getDocument().sets.map(s=>s.profileId)).toEqual(Array(3).fill(f.scope.profileId))
  expect(f.getDocument().movements).toEqual([{id:custom.movementId,name:custom.movementName}])
  const journal=readFormalPartnerInbox(f.scope)
  expect(journal.cursor).toBe('4');expect(journal.entries.map(x=>x.original)).toEqual(rows)
  expect(journal.entries.find(x=>x.original.entry_id===eid(4)).disposition).toBe('quarantined')
  expect(f.api.pullLiteRecords).toHaveBeenLastCalledWith('0',20,A)
  expect((await f.inbox()).added).toBe(0);expect(f.getDocument().sets).toHaveLength(3)
 })
 it('fails before commit if originals cannot save; failed commit keeps cursor old and retry succeeds',async()=>{
  const f=fixture(),r=event(1);f.api.pullLiteRecords.mockResolvedValue(page([r]))
  f.setFail(k=>k.endsWith(ACCOUNT_SYNC_KEY))
  await expect(f.inbox()).rejects.toThrow();expect(f.commit).not.toHaveBeenCalled()
  expect(f.getDocument().sets).toHaveLength(0);expect(readFormalPartnerInbox(f.scope).cursor).toBe('0')
  f.setFail(()=>false);f.allowCommit(false)
  await expect(f.inbox()).rejects.toThrow()
  expect(readFormalPartnerInbox(f.scope)).toMatchObject({cursor:'0',entries:[{original:r}]})
  expect(f.getDocument().sets).toHaveLength(0)
  f.allowCommit(true);expect(await f.inbox()).toMatchObject({added:1,cursor:'1'})
 })
 it('ACK/cursor write crash after durable document save, then local edit or explicit delete survives replay',async()=>{
  for(const remove of [false,true]){
   const f=fixture(),r=event(1);f.api.pullLiteRecords.mockResolvedValue(page([r]))
   f.setFail((k,v)=>k.endsWith(ACCOUNT_SYNC_KEY)&&JSON.parse(v).cursor==='1')
   await expect(f.inbox()).rejects.toThrow();expect(f.getDocument().sets).toHaveLength(1)
   expect(readFormalPartnerInbox(f.scope).cursor).toBe('0')
   const old=f.getDocument()
   f.setDoc(remove?withoutRecord(old,'set',eid(1)):{...old,sets:[{...old.sets[0],weight:33,updatedAt:'2026-12-25T11:00:00.000Z'}]})
   f.setFail(()=>false);expect(await f.inbox()).toMatchObject({added:0,retained:1,cursor:'1'})
   if(remove)expect(f.getDocument().sets).toHaveLength(0)
   else expect(f.getDocument().sets[0].weight).toBe(33)
  }
 })
 it('never revives tombstoned custom definitions or treats cross-kind collisions as sets',async()=>{
  const f=fixture(),move={...payload,movementId:'custom:removed',movementName:'删掉的动作'}
  const doc=f.getDocument()
  f.setDoc({...doc,_tombstones:{[move.movementId]:{kind:'movement',deleted:true,updatedAt:stamp}},sports:[{id:eid(2),profileId:f.scope.profileId,day:payload.day}]})
  f.api.pullLiteRecords.mockResolvedValueOnce(page([event(1,move),event(2)]))
  expect(await f.inbox()).toMatchObject({added:0,quarantined:2,cursor:'2'})
  expect(f.getDocument().sets).toHaveLength(0);expect(f.getDocument().movements).toHaveLength(0)
 })
 it('wrong owner, account switch, or restore pause before/during fetch never writes journal or business data',async()=>{
  const f=fixture()
  f.api.pullLiteRecords.mockResolvedValueOnce(page([event(1)],'0',C));await expect(f.inbox()).rejects.toThrow()
  expect(f.scope.getItem(ACCOUNT_SYNC_KEY)).toBeNull()
  f.scope.setItem(DEVICE_KEY,JSON.stringify({partnerInboxPaused:true}))
  expect(await f.inbox()).toMatchObject({paused:true,cursor:'0'})
  expect(f.api.pullLiteRecords).toHaveBeenCalledTimes(1)
  f.scope.setItem(DEVICE_KEY,JSON.stringify({partnerInboxPaused:false}))
  const old=defer(),entered=defer();f.api.pullLiteRecords.mockImplementationOnce(async()=>{entered.resolve();return old.promise})
  const running=f.inbox();await entered.promise;f.scope.setItem(DEVICE_KEY,JSON.stringify({partnerInboxPaused:true}));old.resolve(page([event(1)]))
  expect(await running).toMatchObject({paused:true,cursor:'0'})
  expect(f.scope.getItem(ACCOUNT_SYNC_KEY)).toBeNull()
  f.scope.setItem(DEVICE_KEY,JSON.stringify({partnerInboxPaused:false}))
  const sw=defer(),e=defer();f.api.pullLiteRecords.mockImplementationOnce(async()=>{e.resolve();return sw.promise})
  const pending=f.inbox(),check=expect(pending).rejects.toThrow();await e.promise;f.setIdentity(C);sw.resolve(page([event(1)]));await check
  expect(f.scope.getItem(ACCOUNT_SYNC_KEY)).toBeNull();expect(f.commit).not.toHaveBeenCalled()
 })
})

describe('transport follow-up fences',()=>{
 it('late sheet submit with a different captured identity cannot create a new pending record',async()=>{
  const f=fixture(),d=f.drafts()
  await expect(d.submit(B,'stale-sheet',payload,C)).rejects.toMatchObject({code:'SESSION_CHANGED'})
  expect(d.listDrafts()).toEqual([]);expect(f.api.submitLiteRecord).not.toHaveBeenCalled()
 })
 it('staged page cannot skip a previously retained original or change its immutable bytes',async()=>{
  const f=fixture(),rows=[event(1),event(2)]
  f.api.pullLiteRecords.mockResolvedValueOnce(page(rows));f.allowCommit(false)
  await expect(f.inbox()).rejects.toThrow();f.allowCommit(true)
  f.api.pullLiteRecords.mockResolvedValueOnce(page([event(2)]))
  await expect(f.inbox()).rejects.toThrow()
  f.api.pullLiteRecords.mockResolvedValueOnce(page([event(1,{...payload,weight:999}),event(2)]))
  await expect(f.inbox()).rejects.toThrow()
  expect(readFormalPartnerInbox(f.scope).cursor).toBe('0');expect(f.getDocument().sets).toHaveLength(0)
  expect(readFormalPartnerInbox(f.scope).entries.map(e=>e.original)).toEqual(rows)
  f.api.pullLiteRecords.mockResolvedValueOnce(page([event(1)]))
  expect((await f.inbox()).cursor).toBe('1');expect(readFormalPartnerInbox(f.scope).entries.map(e=>e.state)).toEqual(['final','staged'])
  f.api.pullLiteRecords.mockResolvedValueOnce(page([event(2)]))
  expect((await f.inbox()).cursor).toBe('2');expect(f.getDocument().sets).toHaveLength(2)
 })
})

it('bounds multi-year finalized history without compacting unresolved/staged originals or losing latest cursor proof',async()=>{
 const f=fixture()
 const unknown=event(1,{...payload,movementId:'unsupported:unknown'})
 // Even a same-ID tombstone cannot resolve an unsupported payload: keep original.
 const initial=f.getDocument();f.setDoc({...initial,_tombstones:{[eid(1)]:{kind:'set',deleted:true,updatedAt:stamp}}})
 for(let from=1;from<=1100;from+=20){
   const rows=Array.from({length:Math.min(20,1101-from)},(_,j)=>from+j===1?unknown:event(from+j,payload))
   f.api.pullLiteRecords.mockResolvedValueOnce(page(rows))
   expect((await f.inbox()).cursor).toBe(rows.at(-1).cursor)
 }
 const j=readFormalPartnerInbox(f.scope)
 expect(j.cursor).toBe('1100')
 expect(j.archive.prunedReceipts).toBeGreaterThan(0)
 expect(j.entries.filter(x=>x.state==='final'&&x.disposition!=='quarantined').length).toBeLessThanOrEqual(1024)
 expect(j.entries.filter(x=>x.compacted).length).toBeGreaterThan(0)
 expect(j.entries.find(x=>x.original.entry_id===eid(1))).toMatchObject({state:'final',disposition:'quarantined',original:unknown})
 expect(j.entries.find(x=>x.original.cursor==='1100').original.payload).toBeDefined()
 expect(f.scope.getItem(ACCOUNT_SYNC_KEY).length).toBeLessThan(400000)
 expect(f.getDocument().sets).toHaveLength(1099)
 const pending=event(1101);f.api.pullLiteRecords.mockResolvedValueOnce(page([pending]));f.allowCommit(false)
 await expect(f.inbox()).rejects.toThrow()
 expect(readFormalPartnerInbox(f.scope).entries.find(x=>x.original.entry_id===eid(1101))).toMatchObject({state:'staged',original:pending})
})

it('v1 unknown finalized original is reclassified as full unresolved evidence before any shrink',async()=>{
 const f=fixture(),old=event(1,{...payload,movementId:'unsupported:old'})
 const originalRows=Array.from({length:130},(_,i)=>i===0?old:event(i+1))
 // v1 had no archive summary, and a local tomb could have been assigned the
 // wrong terminal disposition despite unsupported original.
 f.scope.setItem(ACCOUNT_SYNC_KEY,JSON.stringify({format:'easy-pro-lite-partner-inbox-v1',ownerId:A,profileId:f.scope.profileId,cursor:'130',entries:originalRows.map(original=>({state:'final',disposition:'deleted',reason:'local-tombstone',original}))}))
 f.api.pullLiteRecords.mockResolvedValueOnce(page([event(131)]))
 expect((await f.inbox()).cursor).toBe('131')
 const j=readFormalPartnerInbox(f.scope)
 expect(j.entries.find(e=>e.original.entry_id===old.entry_id)).toEqual({state:'final',disposition:'quarantined',reason:'archive-original-unverified',original:old})
 expect(j.archive).toMatchObject({prunedReceipts:0})
})

describe('SYNC release-review: offline, restore and replay',()=>{
 it('SYNC-01 corrupted string pause is fail-closed before network',async()=>{
  const f=fixture();f.scope.setItem(DEVICE_KEY,JSON.stringify({partnerInboxPaused:'true'}))
  expect(await f.inbox()).toMatchObject({paused:true,cursor:'0'})
  expect(f.api.pullLiteRecords).not.toHaveBeenCalled()
 })
 it('SYNC-02 malformed account pause does not resume inbox during restore',async()=>{
  const f=fixture();f.scope.setItem(DEVICE_KEY,JSON.stringify({accountSyncPaused:'false',partnerInboxPaused:false}))
  expect(await f.inbox()).toMatchObject({paused:true,cursor:'0'})
  expect(f.api.pullLiteRecords).not.toHaveBeenCalled()
 })
 it('SYNC-03 explicit false on both fields resumes a no-record pull',async()=>{
  const f=fixture();f.scope.setItem(DEVICE_KEY,JSON.stringify({accountSyncPaused:false,partnerInboxPaused:false}))
  expect(await f.inbox()).toMatchObject({paused:false,cursor:'0'})
  expect(f.api.pullLiteRecords).toHaveBeenCalledTimes(1)
 })
 it('SYNC-04 missing flags in an older device record permit normal receive',async()=>{
  const f=fixture();f.scope.setItem(DEVICE_KEY,JSON.stringify({}))
  f.api.pullLiteRecords.mockResolvedValueOnce(page([event(1)]))
  expect(await f.inbox()).toMatchObject({added:1,cursor:'1'})
 })
 it('SYNC-05 pause transition during fetch preserves untouched journal and document',async()=>{
  const f=fixture(),wait=defer(),entered=defer()
  f.api.pullLiteRecords.mockImplementationOnce(async()=>{entered.resolve();return wait.promise})
  const p=f.inbox();await entered.promise;f.scope.setItem(DEVICE_KEY,JSON.stringify({accountSyncPaused:'true'}));wait.resolve(page([event(1)]))
  expect(await p).toMatchObject({paused:true,cursor:'0'})
  expect(f.scope.getItem(ACCOUNT_SYNC_KEY)).toBeNull();expect(f.getDocument().sets).toHaveLength(0)
 })
 it('SYNC-06 network loss preserves exact staged original and old cursor',async()=>{
  const f=fixture(),original=event(1);f.api.pullLiteRecords.mockResolvedValueOnce(page([original]));f.allowCommit(false)
  await expect(f.inbox()).rejects.toThrow();f.allowCommit(true)
  f.api.pullLiteRecords.mockRejectedValueOnce(Error('offline'))
  await expect(f.inbox()).rejects.toThrow()
  expect(readFormalPartnerInbox(f.scope)).toMatchObject({cursor:'0',entries:[{state:'staged',original}]})
  expect(f.getDocument().sets).toHaveLength(0)
 })
 it('SYNC-07 wrong target ACK cannot remove original pending even while another target draft exists',async()=>{
  const f=fixture(),d=f.drafts();f.setPartners([{id:B,allow:true},{id:C,allow:true}])
  const b={clientId:'b-stable',payload},c={clientId:'c-stable',payload:{...payload,reps:9}}
  d.saveDraft(B,b,A);d.saveDraft(C,c,A)
  f.api.submitLiteRecord.mockResolvedValueOnce({owner_id:C,entry_id:eid(20),duplicate:true})
  await expect(d.submit(B,b.clientId,b.payload)).rejects.toThrow()
  expect(d.loadDraft(B,A)).toEqual(b);expect(d.loadDraft(C,A)).toEqual(c)
 })
 it('SYNC-08 concurrent submissions to one target cannot replace durable first draft',async()=>{
  const f=fixture(),d=f.drafts();const wait=defer(),started=defer()
  f.api.submitLiteRecord.mockImplementationOnce(async()=>{started.resolve();return wait.promise})
  const a=d.submit(B,'first',payload);await started.promise
  await expect(d.submit(B,'second',{...payload,reps:10})).rejects.toThrow()
  expect(d.loadDraft(B,A)).toMatchObject({clientId:'first',payload});expect(f.api.submitLiteRecord).toHaveBeenCalledTimes(1)
  wait.resolve({owner_id:B,entry_id:eid(20),duplicate:false});await a
 })
 it('SYNC-09 repeated owner pull while first pending is coalesced without duplicate writes',async()=>{
  const f=fixture(),wait=defer(),entered=defer()
  f.api.pullLiteRecords.mockImplementationOnce(async()=>{entered.resolve();return wait.promise})
  const a=f.inbox();await entered.promise;const b=f.inbox()
  wait.resolve(page([event(1)]));await Promise.all([a,b])
  expect(f.getDocument().sets).toHaveLength(1);expect(f.commit).toHaveBeenCalledTimes(1)
 })
 it('SYNC-10 receiving out-of-order page cannot advance cursor or create records',async()=>{
  const f=fixture()
  f.api.pullLiteRecords.mockResolvedValueOnce(page([event(2),event(1)]))
  await expect(f.inbox()).rejects.toThrow()
  expect(readFormalPartnerInbox(f.scope).cursor).toBe('0');expect(f.getDocument().sets).toHaveLength(0)
 })
})


describe('mixed-version preset quarantine recovery',()=>{
 const newPreset={...payload,movementId:'preset:barbell-squat',movementName:'杠铃深蹲'}
 const entry=(original,reason='unknown-preset-version')=>({state:'final',disposition:'quarantined',reason,original})
 const seeded=(f,entries,cursor=entries.at(-1).original.cursor)=>f.scope.setItem(ACCOUNT_SYNC_KEY,JSON.stringify({format:'easy-pro-lite-partner-inbox-v2',ownerId:A,profileId:f.scope.profileId,cursor,entries,archive:{prunedReceipts:0,latestPrunedCursor:'0'}}))
 it('refetches and imports exact newly known preset from an older client, preserving original and current cursor',async()=>{
  const f=fixture(),row=event(1,newPreset),later=event(2,{...payload,movementId:'future:unknown'})
  seeded(f,[entry(row),entry(later,'unknown-movement-kind')]);f.api.pullLiteRecords.mockResolvedValueOnce(page([], '2')).mockResolvedValueOnce(page([row]))
  expect(await f.inbox()).toMatchObject({added:1,quarantined:0,cursor:'2'})
  expect(f.api.pullLiteRecords).toHaveBeenLastCalledWith('0',1,A)
  expect(f.getDocument().sets).toEqual([{...row.payload,profileId:f.scope.profileId}])
  expect(readFormalPartnerInbox(f.scope)).toMatchObject({cursor:'2',entries:[{state:'final',disposition:'imported',original:row},entry(later,'unknown-movement-kind')]})
  expect((await f.inbox()).added).toBe(0);expect(f.api.pullLiteRecords).toHaveBeenLastCalledWith('2',20,A);expect(f.getDocument().sets).toHaveLength(1)
 })
 it('never resurrects locally deleted training groups or overwrites an edited/cross-kind record',async()=>{
  for(const kind of ['tombstone','edited','cross-kind']){
   const f=fixture(),row=event(1,newPreset),doc=f.getDocument()
   seeded(f,[entry(row)])
   if(kind==='tombstone')f.setDoc({...doc,_tombstones:{[eid(1)]:{kind:'set',deleted:true,updatedAt:stamp}}})
   if(kind==='edited')f.setDoc({...doc,sets:[{...row.payload,profileId:f.scope.profileId,weight:99}]})
   if(kind==='cross-kind')f.setDoc({...doc,sports:[{id:eid(1),profileId:f.scope.profileId,day:payload.day}]})
   const before=clone(f.getDocument());f.api.pullLiteRecords.mockResolvedValueOnce(page([], '1')).mockResolvedValueOnce(page([row]));await f.inbox()
   expect(f.getDocument()).toEqual(before);expect(f.commit).not.toHaveBeenCalled()
   expect(readFormalPartnerInbox(f.scope).entries[0]).toMatchObject({disposition:kind==='tombstone'?'deleted':'quarantined',original:row})
  }
 })
 it('only retries unknown-preset-version with a now-valid original; malformed, future and other reasons stay untouched',async()=>{
  const f=fixture(),rows=[entry(event(1,{...newPreset,reps:-1})),entry(event(2,{...newPreset,movementId:'preset:future-unknown'})),entry(event(3,newPreset),'record-id-conflict')]
  seeded(f,rows);const stored=f.scope.getItem(ACCOUNT_SYNC_KEY);await f.inbox()
  expect(f.scope.getItem(ACCOUNT_SYNC_KEY)).toBe(stored);expect(f.getDocument().sets).toHaveLength(0)
  expect(f.api.pullLiteRecords).toHaveBeenCalledExactlyOnceWith('3',20,A)
 })
 it('requires authenticated right-owner exact immutable re-fetch before importing any quarantine',async()=>{
  for(const response of [page([event(1,newPreset)],'0',C),page([event(1,{...newPreset,weight:999})]),page([], '0')]){
   const f=fixture(),row=event(1,newPreset);seeded(f,[entry(row)]);const stored=f.scope.getItem(ACCOUNT_SYNC_KEY)
   f.api.pullLiteRecords.mockResolvedValueOnce(page([], '1')).mockResolvedValueOnce(response);await expect(f.inbox()).rejects.toThrow()
   expect(f.scope.getItem(ACCOUNT_SYNC_KEY)).toBe(stored);expect(f.commit).not.toHaveBeenCalled();expect(f.getDocument().sets).toHaveLength(0)
  }
 })
 it('stale finalized quarantine cannot starve new authorized incoming records',async()=>{
  const f=fixture(),row=event(1,newPreset),next=event(2);seeded(f,[entry(row)])
  f.api.pullLiteRecords.mockImplementation(async(after)=>page([],after))
  await expect(f.inbox()).rejects.toThrow();expect(f.getDocument().sets).toHaveLength(0)
  f.api.pullLiteRecords.mockImplementation(async(after)=>after==='1'?page([next]):page([],after))
  expect(await f.inbox()).toMatchObject({added:1,cursor:'2'})
  expect(f.getDocument().sets.map(x=>x.id)).toEqual([next.entry_id])
  expect(readFormalPartnerInbox(f.scope).entries[0]).toMatchObject({disposition:'quarantined',reason:'unknown-preset-version',original:row})
 })
 it('journal write failure after document commit keeps raw original and retry is exact and idempotent',async()=>{
   const f=fixture(),row=event(1,newPreset);seeded(f,[entry(row)]);const stored=f.scope.getItem(ACCOUNT_SYNC_KEY)
   f.api.pullLiteRecords.mockImplementation(async(after)=>after==='0'?page([row]):page([],after));f.setFail(k=>k.endsWith(ACCOUNT_SYNC_KEY))
   await expect(f.inbox()).rejects.toThrow();expect(f.scope.getItem(ACCOUNT_SYNC_KEY)).toBe(stored);expect(f.getDocument().sets).toHaveLength(1)
   f.setFail(()=>false);expect(await f.inbox()).toMatchObject({added:0,retained:1,cursor:'1'})
   expect(f.getDocument().sets).toHaveLength(1);expect(readFormalPartnerInbox(f.scope).entries[0]).toMatchObject({disposition:'retained-local',original:row})
 })
 it('re-fetch cannot write after an owner changes or restoration pause activates',async()=>{
  for(const stop of ['owner','pause']){
   const f=fixture(),row=event(1,newPreset);seeded(f,[entry(row)]);const stored=f.scope.getItem(ACCOUNT_SYNC_KEY)
   const wait=defer(),entered=defer();f.api.pullLiteRecords.mockResolvedValueOnce(page([], '1')).mockImplementationOnce(async()=>{entered.resolve();return wait.promise})
   const running=f.inbox();const settled=running.then(v=>({ok:true,v}),e=>({ok:false,e}));await entered.promise
   if(stop==='owner')f.setIdentity(C);else f.scope.setItem(DEVICE_KEY,JSON.stringify({accountSyncPaused:true}))
   wait.resolve(page([row]));const outcome=await settled
   if(stop==='owner')expect(outcome.ok).toBe(false);else expect(outcome.v).toMatchObject({paused:true,cursor:'1'})
   expect(f.commit).not.toHaveBeenCalled();expect(f.getDocument().sets).toHaveLength(0);expect(f.scope.getItem(ACCOUNT_SYNC_KEY)).toBe(stored)
  }
 })
})

it('extended Stage2 operation retains the exact slot, version and context after lost ACK and v1 capability loss',async()=>{
 const f=fixture(),client=f.drafts()
 const extended={...payload,planIntentVersion:1,planSlotId:JSON.stringify(['scheme:target',5,payload.movementId]),loadContext:'standard-free-weight'}
 const pending={clientId:'extended-id',payload:extended}
 f.api.submitLiteRecord.mockRejectedValueOnce(Error('network')).mockRejectedValueOnce(Object.assign(Error('version unavailable'),{code:'RPC_UNAVAILABLE'}))
 await expect(client.submit(B,pending.clientId,pending.payload,A)).rejects.toThrow('network')
 const restored=f.drafts()
 expect(restored.loadDraft(B,A)).toStrictEqual(pending)
 await expect(restored.submit(B,pending.clientId,pending.payload,A)).rejects.toThrow('version unavailable')
 expect(restored.loadDraft(B,A)).toStrictEqual(pending)
 await expect(restored.submit(B,pending.clientId,payload,A)).rejects.toThrow()
 expect(f.api.submitLiteRecord).toHaveBeenCalledTimes(2)
 await expect(restored.submit(B,pending.clientId,pending.payload,A)).resolves.toMatchObject({owner_id:B})
 expect(restored.loadDraft(B,A)).toBeNull()
})
