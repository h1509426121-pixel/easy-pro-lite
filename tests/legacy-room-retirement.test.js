import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { StoreProvider, useStore } from '../src/state/StoreContext.jsx'
import { CLOUD_KEY, loadCloudState, saveCloudState } from '../src/core/cloudSync.js'
import { STORE_KEY } from '../src/core/store.js'

const config = {endpoint:'https://synthetic.invalid', anonKey:'synthetic-key', roomKey:'synthetic-existing-room', cursor:0, lastPushAt:'', stamps:{}}
function fixture(existing) {
  const map = new Map(); const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
  if(existing) saveCloudState(storage,config)
  return storage
}
function mount(storage) {
  let api; function Grab(){api=useStore();return null}
  renderToStaticMarkup(h(StoreProvider,{storage},h(Grab)));return api
}
describe('retire old room creation without breaking configured rooms',()=>{
 beforeEach(()=>{vi.useFakeTimers();vi.stubGlobal('fetch',vi.fn(async (url,opts)=>({ok:true,json:async()=>String(url).endsWith('_pull')?[]:{applied:JSON.parse(opts.body).p_items.length,kept:0}})))})
 afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();vi.unstubAllGlobals()})
 it.each([false,true])('does not expose a way to create or rejoin a legacy room (existing=%s)',async existing=>{
  const s=fixture(existing),a=mount(s)
  expect(a).not.toHaveProperty('connectCloud');expect(a).not.toHaveProperty('enableDefaultCloud')
  if(!existing){expect(a.cloud.roomKey).toBe(''); await a.syncNow(); expect(fetch).not.toHaveBeenCalled()}
  else expect(a.cloud.roomKey).toBe(config.roomKey)
 })
 it('keeps configured room requests scoped to stored room, without adding local setup',async()=>{
  const s=fixture(true),a=mount(s); await a.syncNow()
  expect(fetch.mock.calls.length).toBeGreaterThan(0)
  for(const [url,opts] of fetch.mock.calls){expect(String(url)).toContain(config.endpoint); expect(JSON.parse(opts.body).p_room_key).toBe(config.roomKey)}
  expect(loadCloudState(s).roomKey).toBe(config.roomKey)
 })
 it('disconnect keeps local records and survives reload without sending future traffic',async()=>{
  const s=fixture(true),a=mount(s); const before=s.getItem(STORE_KEY)
  expect(a.disconnectCloud()).toBe(true); expect(s.getItem(STORE_KEY)).toBe(before)
  const b=mount(s);expect(b.cloud.roomKey).toBe('');await b.syncNow();expect(fetch).not.toHaveBeenCalled()
  expect(loadCloudState(s)).toMatchObject({roomKey:'',offline:true});expect(s.getItem(STORE_KEY)).toBe(before)
 })
 it('build source has no built-in room identifier or old activation entry points',()=>{
  const source=readFileSync(new URL('../src/state/StoreContext.jsx',import.meta.url),'utf8')
  expect(/PUBLIC_ROOM_KEY|VITE_SYNC_ROOM_KEY|activateCloud|enableDefaultCloud|\bconnectCloud\b/.test(source)).toBe(false)
 })
})
