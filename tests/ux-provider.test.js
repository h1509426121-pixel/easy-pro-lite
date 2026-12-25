import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { StoreProvider, useStore } from '../src/state/StoreContext.jsx'
import { exportBackup } from '../src/core/schema.js'
import { STORE_KEY } from '../src/core/store.js'
import { saveCloudState, loadCloudState } from '../src/core/cloudSync.js'
const memory=()=>{const data=new Map();return{getItem:key=>data.get(key)??null,setItem:(key,val)=>data.set(key,val)}}
function mount(storage){let api; function Capture(){api=useStore();return null}; renderToStaticMarkup(h(StoreProvider,{storage},h(Capture)));return api}
describe('instant verified save and local feedback',()=>{
 beforeEach(()=>{vi.useFakeTimers();vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>[]})))})
 afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();vi.unstubAllGlobals()})
 it('serializes a successful local document exactly once, retains exact disk baseline',()=>{
  const s=memory(),api=mount(s);let serializations=0
  const next={...api.document,toJSON(){serializations++; const {toJSON,...rest}=this;return rest}}
  expect(api.commit(next)).toBe(true)
  expect(serializations).toBe(1)
  expect(api.commit({...api.document,sets:[]})).toBe(true)
 })
 it('returns exact storage failure immediately to visible form, leaves disk intact',()=>{
  const s=memory(),api=mount(s),old=s.getItem(STORE_KEY),error=vi.fn(),set=s.setItem
  s.setItem=(key,val)=>{if(key===STORE_KEY)throw new DOMException('quota','QuotaExceededError');return set(key,val)}
  expect(api.commit(api.document,{onError:error})).toBe(false)
  expect(error).toHaveBeenCalledWith(expect.stringContaining('存储空间不足'))
  expect(s.getItem(STORE_KEY)).toBe(old)
 })
 it('does not replace the database or disconnect cloud after a stale import confirmation',()=>{
  const s=memory();saveCloudState(s,{roomKey:'synthetic-room',endpoint:'https://example.invalid',anonKey:'fake',cursor:2});const api=mount(s)
  const before=api.document, next={...before,profiles:before.profiles.map(p=>({...p,name:'新资料'}))}
  expect(api.commit(next)).toBe(true)
  const original=s.getItem(STORE_KEY)
  expect(api.importText(exportBackup(before),{expectedDocument:before})).toBe(false)
  expect(s.getItem(STORE_KEY)).toBe(original)
  expect(loadCloudState(s).roomKey).toBe('synthetic-room')
 })
})
