import { describe, expect, it } from 'vitest'
import { newDeviceDocument } from '../src/core/schema.js'
import { BACKUP_KEY, CORRUPT_KEY, STORE_KEY } from '../src/core/store.js'
import { openSession } from '../src/state/session.js'
const mem=()=>{const m=new Map();return{getItem:key=>m.get(key)??null,setItem:(key,v)=>m.set(key,String(v)),removeItem:key=>m.delete(key)}}
describe('old malformed record does not hide newer healthy history',()=>{
 it('retains recent valid records and exact invalid original even with older healthy backup',()=>{
  const storage=mem(), good=newDeviceDocument(), profileId=good.profiles[0].id
  const old={id:'old',day:'2026-12-20',profileId,movementId:'preset:bench-press',weight:20,reps:8}
  const recent={...old,id:'recent',day:'2026-12-25'}
  const bad={...old,id:'bad',day:20261225}
  const primary={...good,sets:[old,recent,bad]}, raw=JSON.stringify(primary)
  storage.setItem(BACKUP_KEY,JSON.stringify({...good,sets:[old]}))
  storage.setItem(STORE_KEY,raw)
  const session=openSession(storage)
  expect(session.document.sets).toEqual([old,recent])
  expect(storage.getItem(CORRUPT_KEY)).toBe(raw)
  expect(session.warning).toContain('异常')
  expect(JSON.parse(storage.getItem(STORE_KEY)).sets).toContainEqual(recent)
 })
})
