import { describe,it,expect } from 'vitest'
import { emptyDocument } from '../src/core/schema.js'
import { STORE_KEY,BACKUP_KEY } from '../src/core/store.js'
import { createAccountAutoSync,fetchAccountSyncBootstrap,initializeAccountSyncBootstrap,installAccountSyncBootstrap,ACCOUNT_AUTO_SYNC_KEY } from '../src/core/accountAutoSync.js'
const A='10000000-0000-4000-8000-000000000001', B='20000000-0000-4000-8000-000000000002'
const copy=x=>JSON.parse(JSON.stringify(x))
const fresh=(id=A)=>({...emptyDocument(),profiles:[{id,name:'同名',gymMode:'generic'}],plans:[{id:'scheme:default:'+id,profileId:id,entryType:'planScheme',source:'blank',active:true,name:'自由训练',days:{}}]})
const record=(id,n=1)=>({id,profileId:A,day:'2026-12-26',weight:n,reps:5})
function server(owner=A) {
 const state={rev:0,rows:new Map(),receipts:new Map(),removed:new Map(),failAck:false,legacy:false}
 const key=x=>JSON.stringify([x.kind,x.id])
 const api={localIdentity:()=>owner,async getAccountSyncPage(after,head){
  if(head!==null&&head!==String(state.rev))throw Error('SYNC_HEAD_CHANGED')
  const rows=[...state.rows.values()].filter(r=>Number(r.revision)>Number(after)).sort((a,b)=>Number(a.revision)-Number(b.revision)).slice(0,2)
  const next=rows.length===2?rows.at(-1).revision:String(state.rev)
  return copy({owner_id:owner,profile_id:owner,revision:String(state.rev),next,rows,legacy_backup:state.legacy})
 },async getAccountSyncRecoverable(after){return {owner_id:owner,profile_id:owner,rows:[...state.removed.values()].filter(r=>Number(r.revision)>Number(after)).sort((a,b)=>Number(a.revision)-Number(b.revision))}},async pushAccountSyncBatch(operation,changes){
   if(state.legacy)throw Error('LEGACY')
   const old=state.receipts.get(operation)
   if(old){expect(old.changes).toEqual(changes);return copy({...old.ack,status:old.ack.status==='applied'?'already':'conflict'})}
   let rows=[]
   const conflict=changes.some(c=>(state.rows.get(key(c))?.revision||'0')!==c.expected)
   if(!conflict)for(const {kind,id,value,deleted} of changes){
    const row={kind,id,value,deleted,revision:String(++state.rev)},previous=state.rows.get(key(row));if(deleted&&previous&&!previous.deleted)state.removed.set(key(row),{kind,id,revision:row.revision,value:copy(previous.value),deleted_at:'2026-12-26T00:00:00Z'});if(!deleted)state.removed.delete(key(row));state.rows.set(key(row),copy(row));rows.push(row)
   }
   const ack={owner_id:owner,profile_id:owner,operation_id:operation,status:conflict?'conflict':'applied',rows}
   state.receipts.set(operation,{changes:copy(changes),ack:copy(ack)})
   if(state.failAck){state.failAck=false;throw Error('lost ack')}
   return copy(ack)
 }}
 return {api,state}
}
function device(id=A){
 const map=new Map()
 const scope={ownerId:id,profileId:id,active:true,getItem:k=>map.get(k)??null,setItem(k,v){map.set(k,v)},removeItem:k=>map.delete(k)}
 let doc=null
 const getDocument=()=>doc
 const commitDocument=(next,before)=>{if(doc!==before)return false;doc=next;scope.setItem(STORE_KEY,JSON.stringify(next));return true}
 return {scope,getDocument,commitDocument,load(){doc=JSON.parse(scope.getItem(STORE_KEY))},edit(fn){return commitDocument(fn(doc),doc)}}
}
async function initialize(d,s,doc=fresh()){await initializeAccountSyncBootstrap({scope:d.scope,api:s.api,document:doc});d.load()}
async function login(d,s){const b=await fetchAccountSyncBootstrap({scope:d.scope,api:s.api});installAccountSyncBootstrap({scope:d.scope,bootstrap:b});d.load()}
const engine=(d,s)=>createAccountAutoSync({...d,api:s.api})
describe('verified V4 account auto sync',()=>{
 it('first-day authoritative initialization, same owner restores from fresh phone',async()=>{
   const s=server(),a=device(),b=device()
   await initialize(a,s);a.edit(d=>({...d,sets:[record('first')]}));expect((await engine(a,s).sync()).status).toBe('synced')
   await login(b,s);expect(b.getDocument().sets).toEqual([record('first')]);expect(s.state.rev).toBe(3)
 })
 it('two phones independently add rows and later both see them, never duplicate',async()=>{
   const s=server(),a=device(),b=device();await initialize(a,s);await login(b,s)
   a.edit(d=>({...d,sets:[record('a')]}));b.edit(d=>({...d,sets:[record('b')]}))
   await Promise.all([engine(a,s).sync(),engine(b,s).sync()])
   await engine(a,s).sync();await engine(b,s).sync()
   for(const d of [a,b])expect(d.getDocument().sets.map(r=>r.id).sort()).toEqual(['a','b'])
 })
 it('same-row conflict does not overwrite either version',async()=>{
   const s=server(),a=device(),b=device();await initialize(a,s);a.edit(d=>({...d,sets:[record('r')]}));await engine(a,s).sync();await login(b,s)
   a.edit(d=>({...d,sets:[record('r',2)]}));b.edit(d=>({...d,sets:[record('r',3)]}))
   await engine(a,s).sync();expect((await engine(b,s).sync()).status).toBe('conflict')
   expect(b.getDocument().sets[0].weight).toBe(3);expect(s.state.rows.get(JSON.stringify(['set','r'])).value.weight).toBe(2)
 })
 it('conflicted row is durably blocked while later independent records continue syncing',async()=>{
   const s=server(),a=device(),b=device(),c=device();await initialize(a,s);a.edit(d=>({...d,sets:[record('r')]}));await engine(a,s).sync();await login(b,s)
   a.edit(d=>({...d,sets:[record('r',2)]}));b.edit(d=>({...d,sets:[record('r',3),record('new')]}))
   await engine(a,s).sync();expect((await engine(b,s).sync()).status).toBe('conflict')
   expect(s.state.rows.get(JSON.stringify(['set','new'])).value).toEqual(record('new'))
   expect(s.state.rows.get(JSON.stringify(['set','r'])).value.weight).toBe(2)
   const journal=JSON.parse(b.scope.getItem(ACCOUNT_AUTO_SYNC_KEY))
   expect(journal.conflicts[JSON.stringify(['set','r'])].localVersions[0].value.weight).toBe(3)
   expect(journal.conflicts[JSON.stringify(['set','r'])].remoteVersions[0].value.weight).toBe(2)
   b.edit(d=>({...d,sets:[...d.sets,record('later')]}));expect((await engine(b,s).sync()).status).toBe('conflict')
   await login(c,s);expect(c.getDocument().sets.map(r=>r.id).sort()).toEqual(['later','new','r'])
 })
 it('explicit conflict review and resolve retains both originals, rejects stale reviewed version',async()=>{
   const s=server(),a=device(),b=device();await initialize(a,s);a.edit(d=>({...d,sets:[record('r')]}));await engine(a,s).sync();await login(b,s)
   a.edit(d=>({...d,sets:[record('r',2)]}));b.edit(d=>({...d,sets:[record('r',3)]}))
   await engine(a,s).sync();const e=engine(b,s);expect((await e.sync()).status).toBe('conflict')
   expect(e.listConflicts()).toEqual([{kind:'set',id:'r'}])
   let reviewed=await e.reviewConflict({kind:'set',id:'r'})
   expect(reviewed.local.value.weight).toBe(3);expect(reviewed.remote.value.weight).toBe(2)
   await expect(e.resolveConflict({...reviewed},'local')).rejects.toThrow()
   const result=await e.resolveConflict(reviewed,'local');expect(result.status).toBe('synced')
   expect(e.listConflicts()).toEqual([]);expect(s.state.rows.get(JSON.stringify(['set','r'])).value.weight).toBe(3)
   expect(b.getDocument().correctionBackups.some(x=>x.entryType==='accountSyncConflictRecovery'&&x.localVersions[0].value.weight===3&&x.remoteVersions[0].value.weight===2)).toBe(true)
 })
 it('lost ACK retries identical operation after restart, newer local edit survives',async()=>{
   const s=server(),a=device();await initialize(a,s);a.edit(d=>({...d,sets:[record('r')]}));s.state.failAck=true
   await expect(engine(a,s).sync()).rejects.toThrow('lost ack')
   a.edit(d=>({...d,sets:[record('r',7)]}));await engine(a,s).sync()
   expect(s.state.rows.get(JSON.stringify(['set','r'])).value.weight).toBe(7);expect(s.state.rev).toBe(4)
 })
 it('tombstone propagates, stale edited row cannot resurrect deletion',async()=>{
   const s=server(),a=device(),b=device(),c=device();await initialize(a,s);a.edit(d=>({...d,sets:[record('r')]}));await engine(a,s).sync();await login(b,s);await login(c,s)
   a.edit(d=>({...d,sets:[],_tombstones:{r:{kind:'set',deleted:true,updatedAt:'2026-12-26T12:00:00Z'}}}));await engine(a,s).sync()
   await engine(b,s).sync();expect(b.getDocument().sets).toEqual([]);expect(b.getDocument()._tombstones.r.deleted).toBe(true)
   c.edit(d=>({...d,sets:[record('r',9)]}));expect((await engine(c,s).sync()).status).toBe('conflict')
   expect(s.state.rows.get(JSON.stringify(['set','r'])).deleted).toBe(true)
 })
 it('explicit owner-only restore from current tombstone, no stale restoration',async()=>{
   const s=server(),a=device();await initialize(a,s);a.edit(d=>({...d,sets:[record('recover')] }));await engine(a,s).sync()
   a.edit(d=>({...d,sets:[],_tombstones:{recover:{kind:'set',deleted:true,updatedAt:'2026-12-26T12:00:00Z'}}}));await engine(a,s).sync()
   const e=engine(a,s),list=await e.listRecoverable();expect(list).toHaveLength(1)
   await expect(e.restoreDeletedRow({...list[0]})).rejects.toThrow()
   expect((await e.restoreDeletedRow(list[0])).status).toBe('synced')
   expect(a.getDocument().sets).toEqual([record('recover')]);expect(a.getDocument()._tombstones).toEqual({})
   await expect(e.restoreDeletedRow(list[0])).rejects.toThrow()
 })
 it('same nickname/foreign scope, legacy backup and missing corrupt baseline fail closed',async()=>{
   const s=server(),a=device(),b=device(B)
   await expect(fetchAccountSyncBootstrap({scope:b.scope,api:s.api})).rejects.toThrow()
   s.state.legacy=true;await expect(initialize(a,s)).rejects.toThrow();expect(a.scope.getItem(STORE_KEY)).toBe(null)
   s.state.legacy=false;await initialize(a,s);a.scope.setItem(ACCOUNT_AUTO_SYNC_KEY,'{}');await expect(engine(a,s).sync()).rejects.toThrow()
 })
 it('no bootstrap overwrite of local archive or recovery snapshot',async()=>{
   const s=server(),a=device(),b=device();await initialize(a,s);const boot=await fetchAccountSyncBootstrap({scope:b.scope,api:s.api})
   b.scope.setItem(BACKUP_KEY,'original');expect(()=>installAccountSyncBootstrap({scope:b.scope,bootstrap:boot})).toThrow()
   expect(b.scope.getItem(BACKUP_KEY)).toBe('original')
 })
 it('simultaneous initialization adopts winner, single deterministic profile and plan',async()=>{
   const s=server(),a=device(),b=device(),other=fresh();other.plans[0].name='另一个初始化'
   await Promise.all([initialize(a,s),initialize(b,s,other)]);expect(a.getDocument()).toEqual(b.getDocument())
   expect(s.state.rev).toBe(2)
 })
})

describe('personal gym map rides the existing verified profile row',()=>{
 const movement={id:'custom:map-test',name:'自建器械动作'}
 const gymMap={version:1,stations:[{id:'gym-station:map-test',movementId:movement.id,label:'测试机器',mode:'plates',loadContext:'machine:测试机器',x:2,y:3}]}
 const attachMap=(d,map=gymMap)=>({...d,profiles:[{...d.profiles[0],gymMap:map}]})
 it('profile map, custom action and plans survive a complete V4 sync and new-device restore; only existing row kinds are used',async()=>{
   const s=server(),a=device(),b=device()
   await initialize(a,s)
   a.edit(d=>{
     const next=attachMap(d)
     return {...next,movements:[movement],plans:[{...next.plans[0],days:{1:{moves:[{id:movement.id,name:movement.name,target:'3 组'}]}}}]}
   })
   expect((await engine(a,s).sync()).status).toBe('synced')
   await login(b,s)
   expect(b.getDocument().profiles[0].gymMap).toEqual(gymMap)
   expect(b.getDocument().movements).toEqual([movement])
   expect(b.getDocument().plans).toEqual(a.getDocument().plans)
   expect([...s.state.rows.values()].map(r=>r.kind).sort()).toEqual(['movement','profile','scheme'])
 })
 it('same profile concurrent map edits are fenced, not overwritten or hidden',async()=>{
   const s=server(),a=device(),b=device()
   await initialize(a,s);a.edit(d=>attachMap(d));await engine(a,s).sync();await login(b,s)
   const edit=(d,x)=>attachMap(d,{version:1,stations:[{...gymMap.stations[0],x}]})
   a.edit(d=>edit(d,0));b.edit(d=>edit(d,1));await engine(a,s).sync()
   expect((await engine(b,s).sync()).status).toBe('conflict')
   expect(b.getDocument().profiles[0].gymMap.stations[0].x).toBe(1)
   expect(s.state.rows.get(JSON.stringify(['profile',A])).value.gymMap.stations[0].x).toBe(0)
 })
 it('foreign nested owner or invalid grid cannot be uploaded or silently normalized',async()=>{
   const s=server(),a=device();await initialize(a,s)
   for(const extra of [{profileId:B},{ownerId:B},{x:99}]){
     a.edit(d=>attachMap(d,{version:1,stations:[{...gymMap.stations[0],...extra}]}))
     await expect(engine(a,s).sync()).rejects.toThrow()
     expect(s.state.rows.get(JSON.stringify(['profile',A])).value.gymMap).toBeUndefined()
   }
 })
})
