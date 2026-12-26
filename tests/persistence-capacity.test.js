import { describe, expect, it } from 'vitest'
import { newDeviceDocument, makeSet, exportBackup } from '../src/core/schema.js'
import { restoreFreshBackup } from '../src/core/freshOnboarding.js'
import { openSession, commitDocument, replaceDocument } from '../src/state/session.js'
import { BACKUP_KEY, STORE_KEY } from '../src/core/store.js'

function quotaStorage(limit, initial = {}) {
  const map = new Map(Object.entries(initial))
  const bytes = value => Buffer.byteLength(value, 'utf8')
  return {
    getItem: key => map.get(key) ?? null,
    removeItem: key => map.delete(key),
    setItem(key, value) {
      const occupied = [...map].filter(([k]) => k !== key).reduce((n,[k,v]) => n + bytes(k) + bytes(v), 0)
      if (occupied + bytes(key) + bytes(value) > limit)
        throw new DOMException('Synthetic storage limit', 'QuotaExceededError')
      map.set(key,value)
    },
    listKeys: () => [...map.keys()]
  }
}
function fixture(n = 10000) {
  const d = newDeviceDocument()
  d.sets = Array.from({length:n}, (_,i) => ({
    ...makeSet({profileId:d.profiles[0].id,day:'2026-12-26',movementId:'preset:bench-press',movementName:'卧推',mode:'total',weight:80,reps:8}),
    id:'set-'+i,
  }))
  return d
}
describe('large empty-device restore is bounded by primary capacity, not duplicate snapshot', () => {
  const d = fixture()
  const raw = JSON.stringify(d)
  const limit = Buffer.byteLength(raw,'utf8') + 512*1024
  const text = exportBackup(d)
  it('restores 10000 sets if primary fits, independently verifies restart, export and next write', () => {
    const storage = quotaStorage(limit)
    expect(restoreFreshBackup(storage,text,storage.listKeys,true).sets).toEqual(d.sets)
    expect(JSON.parse(storage.getItem(STORE_KEY)).sets).toEqual(d.sets)
    expect(storage.getItem(BACKUP_KEY)).toBeNull()
    const reopened = openSession(storage)
    expect(reopened.document.sets).toEqual(d.sets)
    expect(reopened.warning).toContain('快照')
    const next = {...reopened.document, sets:[...d.sets, {...d.sets[0],id:'set-next'}]}
    commitDocument(storage,next)
    expect(JSON.parse(exportBackup(openSession(storage).document)).sets).toEqual(next.sets)
    expect(storage.getItem(BACKUP_KEY)).toBeNull()
  })
  it('does not discard either prior key when a nonempty import exceeds duplicate capacity', () => {
    const old = JSON.stringify(newDeviceDocument())
    const storage = quotaStorage(limit,{[STORE_KEY]:old,[BACKUP_KEY]:old})
    expect(()=>replaceDocument(storage,text)).toThrow()
    expect(storage.getItem(STORE_KEY)).toBe(old)
    expect(storage.getItem(BACKUP_KEY)).toBe(old)
  })
  it('fails without claiming success if even the primary cannot fit', () => {
    const storage=quotaStorage(1024)
    expect(()=>restoreFreshBackup(storage,text,storage.listKeys,true)).toThrow()
    expect(storage.getItem(STORE_KEY)).toBeNull()
    expect(storage.getItem(BACKUP_KEY)).toBeNull()
  })
  it('does not tolerate a partial snapshot or quota reported by a non-atomic adapter',()=>{
    const storage=quotaStorage(limit)
    const write=storage.setItem
    storage.setItem=(key,value)=>{
      if(key===BACKUP_KEY){write(key,value.slice(0,20)); throw new DOMException('non-atomic','QuotaExceededError')}
      write(key,value)
    }
    expect(()=>restoreFreshBackup(storage,text,storage.listKeys,true)).toThrow()
    expect(storage.getItem(STORE_KEY)).toBeNull()
    expect(storage.getItem(BACKUP_KEY)).toBeNull()
  })
})
