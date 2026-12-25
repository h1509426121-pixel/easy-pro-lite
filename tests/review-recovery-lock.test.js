import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { it, expect, vi, afterEach } from 'vitest'
import { StoreProvider, useStore } from '../src/state/StoreContext.jsx'
import { newDeviceDocument, exportBackup } from '../src/core/schema.js'
import { STORE_KEY, CORRUPT_KEY, BACKUP_KEY } from '../src/core/store.js'
import { saveCloudState } from '../src/core/cloudSync.js'

afterEach(() => vi.unstubAllGlobals())
function openLocked(primary, backup) {
  const map = new Map([[STORE_KEY,primary],[BACKUP_KEY,backup]].filter(([,v])=>v!==null))
  let refuse=true
  const s={getItem:k=>map.get(k)??null,setItem(k,v){if(k===CORRUPT_KEY && refuse)throw Error('quota');map.set(k,v)},removeItem:k=>map.delete(k)}
  saveCloudState(s,{endpoint:'https://example.invalid',anonKey:'fake',roomKey:'test-room',stamps:{},lastPushAt:'',cursor:0})
  let api
  function Grab(){api=useStore();return null}
  renderToStaticMarkup(h(StoreProvider,{storage:s},h(Grab)))
  return {s,api,unlock(){refuse=false}}
}
it.each([[STORE_KEY,'damaged-main',null],[BACKUP_KEY,null,'damaged-backup']])('不能另存唯一损坏原件：普通保存/恢复/云同步均不得覆盖 %s；恢复空间后可继续', async(key,primary,backup) => {
  const {api,s,unlock}=openLocked(primary,backup)
  const original = primary??backup
  const fake=vi.fn(async()=>({ok:true,json:async()=>[]}))
  vi.stubGlobal('fetch',fake)
  const replacement=exportBackup(newDeviceDocument())
  expect(api.commit(api.document)).toBe(false)
  expect(api.importText(replacement)).toBe(false)
  await api.syncNow()
  expect(fake).not.toHaveBeenCalled()
  expect(s.getItem(key)).toBe(original)
  unlock()
  expect(api.importText(replacement)).toBe(true)
  expect(s.getItem(CORRUPT_KEY)).toBe(original)
})
