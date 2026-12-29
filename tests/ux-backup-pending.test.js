import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CLOUD_KEY, prepareLocalCommit, syncOnce, loadCloudState, saveCloudState } from '../src/core/cloudSync.js'
import { emptyDocument, exportBackup, importBackup, parseBackup } from '../src/core/schema.js'
import { STORE_KEY, saveDocument } from '../src/core/store.js'
import { StoreProvider, useStore } from '../src/state/StoreContext.jsx'

const prior = '2026-12-20T10:00:00.000Z'
const newer = '2099-12-20T10:00:00.000Z'
const row = { id:'set-1',profileId:'p',day:'2026-12-20',weight:20,reps:3,mode:'total',updatedAt:prior }
const base = () => ({ ...emptyDocument(), profiles:[{id:'p',name:'合成训练人'}],sets:[row] })
const edit = () => prepareLocalCommit(base(),{...base(),sets:[{...row,reps:9}]})
const config = {endpoint:'https://synthetic.invalid',anonKey:'fixture',roomKey:'synthetic-room'}
const remote = {kind:'set',item_id:row.id,payload:{...row,reps:12,updatedAt:newer},updated_at:newer,rev:1,deleted:false}
const response = data => ({ok:true,json:async()=>structuredClone(data)})
const rpc = () => vi.fn(async(url,opts) => String(url).endsWith('_pull') ? response([remote])
  : response({applied:JSON.parse(opts.body).p_items.length,kept:0}))
const memory = () => {
  const m=new Map()
  return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}
}
function mount(storage) {
  let api
  function Capture(){ api=useStore();return null }
  renderToStaticMarkup(h(StoreProvider,{storage},h(Capture)))
  return api
}
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers()})

describe('complete backups retain local sync conflict protections, never connection settings',()=>{
  it('preserves explicit journal and side versions in both parse and restored document, while excluding arbitrary connection values',()=>{
    const document={...edit(),_syncVersions:{'profile:p':prior,'movement:custom:one':'00000000000000000000000000000000'},_syncPending:{'set:set-1':true,'scheme:legacy:one':true},
      endpoint:'https://never-export.invalid',anonKey:'never-export',roomKey:'never-export-room',passphrase:'never-export-password',unrecognized:'unknown'}
    const text=exportBackup(document), raw=JSON.parse(text)
    for(const key of ['_syncVersions','_syncPending']) {
      expect(raw[key]).toStrictEqual(document[key])
      expect(parseBackup(text)[key]).toStrictEqual(document[key])
      expect(importBackup(text)[key]).toStrictEqual(document[key])
    }
    expect(text).not.toContain('never-export')
    expect(raw).not.toHaveProperty('unrecognized')
    // Also ensure an incoming backup with explicit connection config does not restore it.
    expect(parseBackup(JSON.stringify(document))).not.toHaveProperty('roomKey')
    expect(parseBackup(JSON.stringify(document))).not.toHaveProperty('endpoint')
    expect(parseBackup(JSON.stringify(document))).not.toHaveProperty('anonKey')
    expect(parseBackup(JSON.stringify(document))).not.toHaveProperty('passphrase')
  })

  it('does not silently lose the staged local edit when exporting, restoring and reconnecting to the same room',async()=>{
    const original=edit()
    const fetchImpl=rpc()
    const first=await syncOnce({...config,document:original,fetchImpl})
    expect(first.conflicts).toContain('set:set-1')
    expect(first.document.sets[0].reps).toBe(9)
    expect(first.document._syncPending['set:set-1']).toBe(true)
    expect(first.progress.lastPushAt).toBe('')
    const pushedIds=fetchImpl.mock.calls.filter(([url])=>String(url).endsWith('_push')).flatMap(([,opts])=>JSON.parse(opts.body).p_items.map(i=>`${i.kind}:${i.id}`))
    expect(pushedIds).not.toContain('set:set-1')
    const restored=importBackup(exportBackup(original))
    expect(restored.sets[0].reps).toBe(9)
    const second=await syncOnce({...config,document:restored,fetchImpl})
    expect(second.conflicts).toContain('set:set-1')
    expect(second.document.sets[0].reps).toBe(9)
    expect(second.document._syncPending['set:set-1']).toBe(true)
    const allPushedIds=fetchImpl.mock.calls.filter(([url])=>String(url).endsWith('_push')).flatMap(([,opts])=>JSON.parse(opts.body).p_items.map(i=>`${i.kind}:${i.id}`))
    expect(allPushedIds).not.toContain('set:set-1')
  })

  it('restores while offline, survives restart, and makes no network request until explicitly reconnected',async()=>{
    vi.useFakeTimers()
    const fetchImpl=rpc();vi.stubGlobal('fetch',fetchImpl)
    const storage=memory()
    saveDocument(storage,base());saveCloudState(storage,{...config,cursor:13,lastPushAt:prior,stamps:{}})
    const a=mount(storage)
    expect(a.importText(exportBackup(edit()))).toBe(true)
    expect(loadCloudState(storage).offline).toBe(true)
    expect(loadCloudState(storage).roomKey).toBe('')
    const restarted=mount(storage)
    expect(restarted.document._syncPending).toStrictEqual({'set:set-1':true})
    expect(JSON.parse(storage.getItem(STORE_KEY)).sets[0].reps).toBe(9)
    expect(JSON.parse(storage.getItem(CLOUD_KEY)).roomKey).toBe('')
    await restarted.syncNow()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('preserves valid legacy opaque side versions including old blank marker without adding metadata to older backups',()=>{
    const plain=base()
    expect(parseBackup(exportBackup(plain))).toStrictEqual(plain)
    const document={...plain,_syncVersions:{'profile:p':'','movement:legacy/id':'730d06f1-6f29-49f1-b8af-06b4e491274a'}}
    expect(parseBackup(exportBackup(document))).toStrictEqual(document)
  })


  it('rejects invalid incoming side version before uploading or ever producing an unreadable document',async()=>{
    const bad={kind:'profile',item_id:'p',payload:{id:'p',name:'合成训练人'},updated_at:'a'.repeat(2048),rev:1,deleted:false}
    const fetchImpl=vi.fn(async(url,opts)=>url.endsWith('_pull')?response([bad]):response({applied:JSON.parse(opts.body).p_items.length,kept:0}))
    await expect(syncOnce({...config,document:base(),fetchImpl})).rejects.toThrow(/版本/)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('does not write a locally generated pending key which the next startup would reject',()=>{
    const legacyId='a'.repeat(1200)
    const before={...base(),sets:[{...row,id:legacyId}]}
    const next={...before,sets:[{...before.sets[0],reps:10}]}
    expect(()=>prepareLocalCommit(before,next)).toThrow(/同步/)
  })

  it.each([
    ['_syncPending',null],['_syncPending',[]],['_syncPending',{'set:':true}],
    ['_syncPending',{'bad:one':true}],['_syncPending',{'set:one':false}],
    ['_syncPending',{'set:one':'true'}],['_syncPending',{'set:one\n':true}],
    ['_syncVersions',[]],['_syncVersions',{'set:one':prior}],
    ['_syncVersions',{'profile:':prior}],['_syncVersions',{'profile:p':true}],
    ['_syncVersions',{'profile:p':'2026-02-30T00:00:00Z'}],
    ['_syncVersions',{'profile:p':'2026-12-20T00:00'}],
    ['_syncVersions',{'profile:p':'opaque\u0000value'}],
    ['_syncVersions',{'profile:p':'a'.repeat(2048)}],
  ])('rejects malformed %s before import or replacement', (field,value)=>{
    const doc={...base(),[field]:value}
    expect(()=>parseBackup(JSON.stringify(doc))).toThrow(/同步/)
  })
})
