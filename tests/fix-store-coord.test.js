import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreProvider, useStore } from '../src/state/StoreContext.jsx'
import { newDeviceDocument, exportBackup } from '../src/core/schema.js'
import { STORE_KEY, DEVICE_KEY } from '../src/core/store.js'
import { CLOUD_KEY, loadCloudState, roomKeyFromPassphrase, saveCloudState } from '../src/core/cloudSync.js'

const config = { endpoint: 'https://old.invalid', anonKey: 'fake-old', roomKey: 'synthetic-room', cursor: 9, lastPushAt: '2025-01-01T00:00:00Z', stamps: { 'profile:old': 'old' } }
const storage = () => {
  const map = new Map()
  return { getItem: k => map.get(k) ?? null, setItem: (k,v) => map.set(k,v) }
}
function mount(s, child) {
  let api
  function Capture() { api = useStore(); return child || null }
  const html = renderToStaticMarkup(h(StoreProvider, { storage:s }, h(Capture)))
  return { api, html }
}
const backup = () => {
  const doc = newDeviceDocument()
  doc.profiles[0].name = '合成测试人员'
  return exportBackup(doc)
}
const settled = async () => { for(let i=0;i<16;i++) await Promise.resolve() }

describe('store coordination without a network or production tenant', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('fetch', vi.fn(async () => ({ ok:true, json: async () => [] }))) })
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })
  it('imports valid backup offline before its first document write; previously scheduled work cannot upload it', async () => {
    const s = storage(); saveCloudState(s, config); const { api } = mount(s)
    api.commit(api.document)
    const observed = []; const set = s.setItem
    s.setItem = (k,v) => { if (k === STORE_KEY) observed.push(loadCloudState(s)); set(k,v) }
    expect(api.importText(backup())).toBe(true)
    expect(observed[0]).toMatchObject({ offline:true, roomKey:'', cursor:0, lastPushAt:'', stamps:{} })
    expect(loadCloudState(s)).toMatchObject({ offline:true, roomKey:'' })
    await vi.advanceTimersByTimeAsync(2000); await api.syncNow()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('does not disable sync for malformed JSON or change the document if pausing fails', () => {
    const s = storage(); saveCloudState(s,config); const {api}=mount(s); const original=s.getItem(STORE_KEY)
    expect(api.importText('not JSON')).toBe(false)
    expect(loadCloudState(s).roomKey).toBe(config.roomKey)
    const set=s.setItem; s.setItem=(k,v)=>{ if(k===CLOUD_KEY) throw Error('pause failed'); set(k,v) }
    expect(api.importText(backup())).toBe(false); expect(s.getItem(STORE_KEY)).toBe(original)
  })
  it('does not apply or upload a stale in-flight pull after an import', async () => {
    const s=storage();saveCloudState(s,config); const {api}=mount(s)
    let release; fetch.mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve({ok:true,json:async()=>[]})}))
    const run=api.syncNow(); expect(fetch).toHaveBeenCalledTimes(1)
    expect(api.importText(backup())).toBe(true); release(); await run
    expect(fetch).toHaveBeenCalledTimes(1); expect(loadCloudState(s).roomKey).toBe('')
    expect(JSON.parse(s.getItem(STORE_KEY)).profiles[0].name).toBe('合成测试人员')
  })
  it('interleaved tabs cannot commit, import, or start a sync from stale disk data', async () => {
    const s=storage(); saveCloudState(s,config); const a=mount(s).api,b=mount(s).api
    expect(b.commit({...b.document, profiles:b.profiles.map(p=>({...p,name:'新记录'}))})).toBe(true)
    const after=s.getItem(STORE_KEY)
    expect(a.commit(a.document)).toBe(false); expect(a.importText(backup())).toBe(false)
    await a.syncNow(); expect(fetch).not.toHaveBeenCalled()
    expect(s.getItem(STORE_KEY)).toBe(after);expect(loadCloudState(s).roomKey).toBe(config.roomKey)
  })
  it('does not let a second tab reset device-wide profile, substitution or appearance choices', () => {
    const s=storage();const a=mount(s).api,b=mount(s).api
    expect(a.updateDevice({ theme:'dark', subs:{ day1:'equipment-A' } })).toBe(true)
    const latest=s.getItem(DEVICE_KEY)
    expect(b.updateDevice({ lastProfileId:b.profile.id })).toBe(false)
    expect(s.getItem(DEVICE_KEY)).toBe(latest)
    const refreshed=mount(s).api
    expect(refreshed.updateDevice({ lastProfileId:refreshed.profile.id })).toBe(true)
    expect(JSON.parse(s.getItem(DEVICE_KEY))).toMatchObject({ theme:'dark', subs:{day1:'equipment-A'} })
    expect(a.updateDevice({ subs:{ day2:'equipment-B' } })).toBe(false)
  })
  it('a stale tab cannot silently reconnect or send after another tab disables cloud', async () => {
    const s=storage(); saveCloudState(s,config);const a=mount(s).api,b=mount(s).api
    b.disconnectCloud(); await a.syncNow()
    expect(fetch).not.toHaveBeenCalled(); expect(loadCloudState(s).roomKey).toBe('')
  })
  it('requires affirmative consent even with the same passphrase at a different endpoint', async () => {
    const s=storage(), passphrase='fake example';const roomKey=await roomKeyFromPassphrase(passphrase)
    const initial={...config,roomKey}; saveCloudState(s,initial); const {api}=mount(s)
    const target={endpoint:'https://new.invalid',anonKey:'fake-new',passphrase}
    expect(await api.connectCloud(target)).toBe(false)
    expect(loadCloudState(s)).toMatchObject(initial); expect(fetch).not.toHaveBeenCalled()
    expect(await api.connectCloud({...target,confirmMigration:true})).toBe(true)
    expect(loadCloudState(s)).toMatchObject({endpoint:target.endpoint,roomKey,cursor:0,lastPushAt:''})
  })
  it('uses the built-in target instead of inheriting a custom URL/key when explicitly rejoining', async () => {
    const s=storage(); saveCloudState(s,config); const {api}=mount(s)
    const defaults=mount(storage()).api.cloud
    expect(await api.enableDefaultCloud()).toBe(false);expect(fetch).not.toHaveBeenCalled()
    expect(await api.enableDefaultCloud({confirmMigration:true})).toBe(true)
    expect(loadCloudState(s)).toMatchObject({endpoint:defaults.endpoint,anonKey:defaults.anonKey,cursor:0,lastPushAt:''})
    await settled()
  })
})
