import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isNewer, loadCloudState, saveCloudState, syncOnce } from '../src/core/cloudSync'
import { emptyDocument, exportBackup, makeSet, patchSet, withSet, withoutRecord, withProfile } from '../src/core/schema'
import { STORE_KEY, saveDocument } from '../src/core/store'
import { StoreProvider, useStore } from '../src/state/StoreContext.jsx'

const T0 = '2026-12-20T10:00:00.000Z'
const T1 = '2026-12-21T10:00:00.000Z'
const T2 = '2026-12-22T10:00:00.000Z'
const T3 = '2026-12-23T10:00:00.000Z'
const local = () => ({ ...emptyDocument(), profiles:[{id:'p',name:'合成训练人'}] })
const config = { endpoint:'https://isolated.invalid', anonKey:'fixture', roomKey:'synthetic-one', cursor:0, lastPushAt:'', stamps:{} }
const set = (id, reps, stamp = T1) => ({ id, profileId:'p', day:'2026-12-20', mode:'total', weight:20, reps, updatedAt:stamp })
const reply = payload => ({ok:true,json:async()=>structuredClone(payload)})
const makeStorage = () => {
  const values = new Map()
  return { values, getItem:k=>values.get(k)??null, setItem:(k,v)=>values.set(k,String(v)), removeItem:k=>values.delete(k) }
}
function mount(storage) {
  let api
  function Grab(){ api=useStore(); return null }
  renderToStaticMarkup(h(StoreProvider,{storage},h(Grab)))
  return api
}
function roomServer() {
  const rooms=new Map()
  let rev=0, loseAck=false, forcedKept=false
  const sent=[]
  function rows(key=config.roomKey){
    if(!rooms.has(key)) rooms.set(key,new Map())
    return rooms.get(key)
  }
  const fetchImpl=vi.fn(async(url,opts)=>{
    const body=JSON.parse(opts.body), data=rows(body.p_room_key)
    if(url.endsWith('_pull')) return reply([...data.values()].filter(r=>r.rev>body.p_rev).sort((a,b)=>a.rev-b.rev))
    sent.push({room:body.p_room_key,items:structuredClone(body.p_items)})
    let applied=0,kept=0
    for(const item of body.p_items){
      const key=item.kind+':'+item.id, old=data.get(key)
      if((old&&!isNewer(item.updatedAt,old.updated_at)) || (forcedKept && item.id==='reject-me')){ kept++; continue }
      data.set(key,{kind:item.kind,item_id:item.id,payload:item.payload,deleted:item.deleted,updated_at:item.updatedAt,rev:++rev})
      applied++
    }
    if(loseAck){loseAck=false;throw Error('lost response after committed')}
    return reply({applied,kept})
  })
  return {fetchImpl,rows,sent,loseNextAck(){loseAck=true},forceMissingKept(){forcedKept=true}}
}
function setup(server,document=local()){
  vi.stubGlobal('fetch',server.fetchImpl)
  const storage=makeStorage()
  saveDocument(storage,document);saveCloudState(storage,config)
  return storage
}
const persisted = s=>JSON.parse(s.getItem(STORE_KEY))
const restart = s=>mount(s)
const at = text=>vi.setSystemTime(Date.parse(text))
beforeEach(()=>{vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']}); at(T1)})
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();vi.unstubAllGlobals()})

describe('durable pending records across a wall-clock rollback and return',()=>{
  it('offline creation is uploaded after the clock returns, even after restart',async()=>{
    const server=roomServer(), s=setup(server)
    await restart(s).syncNow()
    at(T0)
    const a=restart(s)
    const record={...makeSet({profileId:'p',day:'2026-12-20',movementId:'preset:bench-press',mode:'total',reps:8,weight:20}),id:'offline-new'}
    expect(a.commit(withSet(a.document,record))).toBe(true)
    at(T2)
    await restart(s).syncNow()
    expect(server.rows().get('set:offline-new')?.payload.reps).toBe(8)
    expect(server.sent.some(x=>x.items.some(i=>i.id==='offline-new'))).toBe(true)
  })
  it('a real offline edit and tombstone outrank their own previously committed versions',async()=>{
    const server=roomServer(), s=setup(server,{...local(),sets:[set('edit',3),set('remove',6)]})
    await restart(s).syncNow()
    at(T0)
    let a=restart(s);expect(a.commit(patchSet(a.document,'edit',{reps:9}))).toBe(true)
    a=restart(s);expect(a.commit(withoutRecord(a.document,'set','remove'))).toBe(true)
    expect(isNewer(persisted(s).sets.find(r=>r.id==='edit').updatedAt,T1)).toBe(true)
    expect(isNewer(persisted(s)._tombstones.remove.updatedAt,T1)).toBe(true)
    at(T2);await restart(s).syncNow()
    expect(server.rows().get('set:edit')?.payload.reps).toBe(9)
    expect(server.rows().get('set:remove')?.deleted).toBe(true)
  })
  it('profile edits are versioned in the same document write, even if the caller never reaches touch()',async()=>{
    const server=roomServer(), s=setup(server,{...local(),profiles:[{id:'p',name:'原名',updatedAt:T1}]})
    await restart(s).syncNow()
    at(T0); const a=restart(s)
    expect(a.commit(withProfile(a.document,{...a.profile,name:'新名'}))).toBe(true)
    // Simulates process exit immediately after the local commit; touch() was not called.
    at(T2);await restart(s).syncNow()
    expect(server.rows().get('profile:p')?.payload.name).toBe('新名')
  })
  it('lost ACK leaves the local queue durable and retry converges without a second server insertion',async()=>{
    const server=roomServer(),s=setup(server)
    await restart(s).syncNow()
    at(T0);let a=restart(s);expect(a.commit(withSet(a.document,set('new',8,T0)))).toBe(true)
    at(T2);server.loseNextAck();await restart(s).syncNow()
    expect(server.rows().get('set:new')?.payload.reps).toBe(8)
    expect(persisted(s)._syncPending?.['set:new']).toBe(true)
    const committed=server.rows().get('set:new')?.rev
    at(T3);await restart(s).syncNow()
    expect(server.rows().get('set:new')?.rev).toBe(committed)
    expect(persisted(s)._syncPending?.['set:new']).toBeUndefined()
  })
  it('mixed aggregate ACK never confirms a missing kept item, or advances the cursor',async()=>{
    const server=roomServer(),s=setup(server)
    await restart(s).syncNow()
    at(T0);const a=restart(s)
    const next=withSet(withSet(a.document,set('good',8,T0)),set('reject-me',7,T0))
    expect(a.commit(next)).toBe(true)
    const progress=loadCloudState(s);server.forceMissingKept()
    vi.clearAllTimers() // old app process has exited
    const priorPushes=server.sent.length
    at(T2);await restart(s).syncNow()
    await vi.advanceTimersByTimeAsync(120000)
    expect(server.sent.length).toBe(priorPushes+1)
    expect(server.rows().get('set:good')?.payload.reps).toBe(8)
    expect(server.rows().has('set:reject-me')).toBe(false)
    expect(persisted(s)._syncPending?.['set:reject-me']).toBe(true)
    expect(loadCloudState(s).lastPushAt).toBe(progress.lastPushAt)
  })
  it('room disconnection prevents queued contents reaching the old room; explicitly confirmed new room gets the local record',async()=>{
    const server=roomServer(),s=setup(server)
    await restart(s).syncNow()
    at(T0);const a=restart(s)
    expect(a.commit(withSet(a.document,set('private-local',8,T0)))).toBe(true)
    expect(a.disconnectCloud()).toBe(true)
    at(T2);await restart(s).syncNow()
    expect(server.rows().has('set:private-local')).toBe(false)
    let b=restart(s)
    expect(await b.connectCloud({endpoint:config.endpoint,anonKey:'fixture',passphrase:'different synthetic room'})).toBe(false)
    expect(server.rows().has('set:private-local')).toBe(false)
    expect(await b.connectCloud({endpoint:config.endpoint,anonKey:'fixture',passphrase:'different synthetic room',confirmMigration:true})).toBe(true)
    // New config starts sync immediately. Use a fresh request after settling microtasks.
    for(let i=0;i<80;i++) await Promise.resolve()
    const target=loadCloudState(s).roomKey
    expect(target).not.toBe(config.roomKey)
    expect(server.rows(target).get('set:private-local')?.payload.reps).toBe(8)
    expect(server.rows().has('set:private-local')).toBe(false)
  })
  it('cannot silently overwrite a differing concurrent cloud version while the local edit remains pending',async()=>{
    const server=roomServer(), s=setup(server,{...local(),sets:[set('collision',3)]})
    await restart(s).syncNow()
    at(T0);const a=restart(s);expect(a.commit(patchSet(a.document,'collision',{reps:9}))).toBe(true)
    await syncOnce({...config,document:{...local(),sets:[set('collision',12,T2)]},fetchImpl:server.fetchImpl})
    at(T3);const before=loadCloudState(s)
    await restart(s).syncNow()
    expect(persisted(s).sets.find(r=>r.id==='collision')?.reps).toBe(9)
    expect(persisted(s)._syncPending?.['set:collision']).toBe(true)
    expect(loadCloudState(s).lastPushAt).toBe(before.lastPushAt)
  })
  it('a stale embedded legacy profile stamp cannot poison the version or beat the known server envelope',async()=>{
    const server=roomServer(), initial={...local(),profiles:[{id:'p',name:'原名',updatedAt:'2035-01-01T00:00:00.000Z'}]}
    const versioned={...config,stamps:{'profile:p':T1}}
    await syncOnce({...versioned,document:initial,fetchImpl:server.fetchImpl})
    const s=setup(server,initial);saveCloudState(s,{...versioned,cursor:1,lastPushAt:T1})
    at(T0);const a=restart(s)
    expect(a.commit(withProfile(a.document,{...a.profile,name:'本机修改'}))).toBe(true)
    a.touch('profile','p') // legacy call must not supersede the durable version
    const raw=persisted(s)
    expect(raw._syncVersions['profile:p']).toBe('2026-12-21T10:00:00.001Z')
    expect(raw._syncPending['profile:p']).toBe(true)
    expect(JSON.parse(exportBackup(raw))._syncPending).toStrictEqual(raw._syncPending)
    expect(JSON.parse(exportBackup(raw))._syncVersions).toStrictEqual(raw._syncVersions)
    at(T2);await restart(s).syncNow()
    expect(server.rows().get('profile:p')?.payload.name).toBe('本机修改')
    expect(persisted(s)._syncPending?.['profile:p']).toBeUndefined()
    expect(persisted(s)._syncVersions['profile:p']).toBe('2026-12-21T10:00:00.001Z')
  })
  it('remote owner/child deletion preserves the pending original in recovery and never re-adds the active marker',async()=>{
    const server=roomServer(),s=setup(server,{...local(),profiles:[{id:'p',name:'删除合成'},{id:'q',name:'保留合成'}],sets:[set('pending-child',3)]})
    await restart(s).syncNow()
    at(T0);const a=restart(s);expect(a.commit(patchSet(a.document,'pending-child',{reps:77}))).toBe(true)
    const remoteDoc={...emptyDocument(),profiles:[{id:'q',name:'保留合成'}],_tombstones:{p:{kind:'profile',deleted:true,updatedAt:T2},'pending-child':{kind:'set',deleted:true,updatedAt:T2}}}
    await syncOnce({...config,document:remoteDoc,fetchImpl:server.fetchImpl})
    at(T3);await restart(s).syncNow()
    const result=persisted(s)
    expect(result.sets.some(row=>row.id==='pending-child')).toBe(false)
    expect(result.correctionBackups.some(archive=>archive.record?.id==='pending-child'&&archive.record.reps===77)).toBe(true)
    expect(result._syncPending?.['set:pending-child']).toBeUndefined()
    expect(server.rows().get('set:pending-child').deleted).toBe(true)
  })

})
