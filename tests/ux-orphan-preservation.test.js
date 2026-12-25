import { describe, expect, it } from 'vitest'
import { applyRemote, collectItems } from '../src/core/cloudSync.js'
import { emptyDocument, exportBackup, parseBackup } from '../src/core/schema.js'
import { openSession } from '../src/state/session.js'
import { STORE_KEY } from '../src/core/store.js'

const early = '2026-01-01T00:00:01Z'
const removed = '2026-01-01T00:00:02Z'
const late = '2026-01-01T00:00:03.000001Z'
const later = '2026-01-01T00:00:04Z'
const owner = { id:'synthetic-owner', name:'删除测试' }
const other = { id:'other-owner', name:'保留测试' }
const field = { set:'sets',sport:'sports',body:'bodyStats',scheme:'plans' }
const initial = () => ({ ...emptyDocument(), profiles:[owner,other], correctionBackups:[{ id:'legacy-local-correction', rows:[{id:'old',weight:null}] }] })
const deletion = { kind:'profile', item_id:owner.id, updated_at:removed, deleted:true, payload:null }
const item = (kind='set',stamp=late) => {
  const payload = {id:'synthetic-'+kind,profileId:owner.id,updatedAt:stamp,day:'2026-01-01',weight:19.25,reps:7,note:'原数据',...(kind==='scheme'?{entryType:'planScheme',name:'合成计划',days:{},active:true}:{})}
  return {kind,item_id:payload.id,updated_at:stamp,deleted:false,payload}
}
const archived = d => d.correctionBackups.filter(x=>x.entryType==='syncOrphanRecovery')
function check(d,row,version=row.updated_at) {
  expect(d.profiles.map(x=>x.id)).toEqual([other.id])
  expect(d[field[row.kind]]).toEqual([])
  expect(archived(d)).toHaveLength(1)
  expect(archived(d)[0]).toMatchObject({kind:row.kind,itemId:row.item_id,profileId:owner.id,ownerDeletedAt:removed,version,record:row.payload})
  expect(collectItems(d).some(x=>x.kind===row.kind&&x.id===row.item_id&&!x.deleted)).toBe(false)
  expect(d.correctionBackups[0]).toEqual(initial().correctionBackups[0])
}
describe('deleted profile/late child conflict isolation',()=>{
  it.each(Object.keys(field))('%s after deleted owner is isolated with exact payload, not attached or synced, repeat is idempotent',kind=>{
    const row=item(kind)
    const d=applyRemote(initial(),[deletion,row]).document
    check(d,row)
    const replay=applyRemote(d,[row])
    expect(replay.changed).toBe(false)
    expect(replay.document.correctionBackups).toEqual(d.correctionBackups)
  })
  it.each(['before','after'])('unknown older child %s owner tomb in same batch is not silently lost',order=>{
    const row=item('set',early)
    check(applyRemote(initial(),order==='before'?[row,deletion]:[deletion,row]).document,row)
  })
  it('current locally newer child is preserved, while known older records follow requested cascade deletion',()=>{
    const row=item()
    const doc=initial()
    doc.sets=[row.payload,{...row.payload,id:'known-old',updatedAt:early}]
    const result=applyRemote(doc,[deletion]).document
    check(result,row)
    expect(result._tombstones['known-old']).toMatchObject({kind:'set',deleted:true,updatedAt:removed})
  })
  it('explicit child tomb covering a deliberately deleted old version does not cause a recovery item',()=>{
    const row=item('set',early)
    const childDeleted={kind:'set',item_id:row.item_id,deleted:true,payload:null,updated_at:removed}
    for(const order of [[row,deletion,childDeleted],[deletion,row,childDeleted],[deletion,childDeleted,row]]) {
      const d=applyRemote(initial(),order).document
      expect(archived(d)).toHaveLength(0)
      expect(d.sets).toEqual([])
    }
  })
  it('preexisting live orphan with owner tomb is automatically isolated even on an empty pull; old owners are never recreated',()=>{
    const row=item()
    const doc=applyRemote(initial(),[deletion]).document
    doc.sets=[row.payload]
    const result=applyRemote(doc,[])
    expect(result.changed).toBe(true)
    check(result.document,row)
  })
  it('owner already absent when deletion row arrives: preserve unknown child and do not recreate owner',()=>{
    const row=item('set',early)
    const doc=initial()
    doc.profiles=[other]
    doc.sets=[row.payload]
    check(applyRemote(doc,[deletion]).document,row)
  })
  it('same item newer payload or distinct same-version content remains recoverable; no duplicate on retry',()=>{
    const row=item()
    const v2=item('set',later)
    const v2alt={...v2,payload:{...v2.payload,reps:17}}
    const d=applyRemote(initial(),[deletion,row,v2,v2alt,v2alt]).document
    expect(archived(d).map(x=>[x.version,x.record.reps])).toEqual([[late,7],[later,7],[later,17]])
    expect(d.sets).toEqual([])
  })
  it('outer cloud stamp used for a freshly arriving conflict even if legacy payload stamp differs',()=>{
    const row={...item(),payload:{...item().payload,updatedAt:'legacy-token'}}
    check(applyRemote(initial(),[row,deletion]).document,row)
  })
  it('archived record survives reload and export/import without restoring profile or live record',()=>{
    const row=item()
    const doc=applyRemote(initial(),[deletion,row]).document
    const raw=exportBackup(doc)
    const m=new Map([[STORE_KEY,raw]])
    const storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}
    check(openSession(storage).document,row)
    check(parseBackup(raw),row)
    const revived={kind:'profile',item_id:owner.id,updated_at:later,deleted:false,payload:owner}
    const restored=applyRemote(doc,[revived,row]).document
    expect(restored.profiles.some(p=>p.id===owner.id)).toBe(true)
    expect(restored.sets).toEqual([])
    expect(archived(restored)).toHaveLength(1)
  })
})

it('offline pending local child older than owner tomb is still preserved',()=>{
  const row=item('set',early)
  const doc=initial()
  doc.sets=[row.payload]
  doc._syncPending={['set:'+row.item_id]:true,'set:unrelated':true}
  const isolated=applyRemote(doc,[deletion]).document
  check(isolated,row)
  expect(isolated._syncPending).toEqual({'set:unrelated':true})
})
it('offline pending child is preserved even when the explicit child tomb arrives before/after parent delete in the same pull',()=>{
  const row=item('set',early)
  const childDeleted={kind:'set',item_id:row.item_id,deleted:true,payload:null,updated_at:removed}
  const doc=initial()
  doc.sets=[row.payload]
  doc._syncPending={['set:'+row.item_id]:true}
  for(const order of [[childDeleted,deletion],[deletion,childDeleted]]) {
    const isolated=applyRemote(doc,order).document
    check(isolated,row)
    expect(isolated._syncPending).toEqual({})
  }
})
it('pending child tomb in a separate pull is preserved without falsely claiming the owner was already deleted',()=>{
  const row=item('set',early)
  const childDeleted={kind:'set',item_id:row.item_id,deleted:true,payload:null,updated_at:removed}
  const doc=initial()
  doc.sets=[row.payload]
  doc._syncPending={['set:'+row.item_id]:true}
  const first=applyRemote(doc,[childDeleted]).document
  expect(first.profiles.some(p=>p.id===owner.id)).toBe(true)
  expect(first.sets).toEqual([])
  expect(first._syncPending).toEqual({})
  expect(archived(first)).toMatchObject([{record:row.payload,ownerDeletedAt:null,childDeletedAt:removed}])
  const second=applyRemote(first,[deletion]).document
  expect(second.profiles.map(p=>p.id)).toEqual([other.id])
  expect(archived(second)).toEqual(archived(first))
})
it('preexisting orphan remains isolated if owner is explicitly restored in next pull',()=>{
  const row=item()
  const doc=applyRemote(initial(),[deletion]).document
  doc.sets=[row.payload]
  const revived={kind:'profile',item_id:owner.id,updated_at:later,deleted:false,payload:owner}
  const d=applyRemote(doc,[revived,row]).document
  expect(d.profiles.some(p=>p.id===owner.id)).toBe(true)
  expect(d.sets).toEqual([])
  expect(archived(d)).toHaveLength(1)
})
