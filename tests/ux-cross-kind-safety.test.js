import { describe, expect, it } from 'vitest'
import { applyRemote, prepareLocalCommit, syncOnce } from '../src/core/cloudSync.js'
import { emptyDocument, withoutRecord, withoutProfile, parseBackup, exportBackup } from '../src/core/schema.js'

const T0 = '2026-01-01T00:00:00Z'
const T1 = '2026-01-02T00:00:00Z'
const id = 'legacy-shared-id'
const makeSet = (id, owner='p') => ({id,profileId:owner,day:'2026-01-01',mode:'total',reps:5,updatedAt:T0})
const makeSport = (id, owner='p') => ({id,profileId:owner,day:'2026-01-01',sportName:'跑步',duration:20,updatedAt:T0})
const doc = () => parseBackup(exportBackup({...emptyDocument(),profiles:[{id:'p',name:'合成训练人'}],sets:[makeSet(id)],sports:[makeSport(id)]}))
const remote = (kind, payload, stamp=T1) => ({kind,item_id:payload.id,updated_at:stamp,deleted:false,payload,rev:3})
const deleted = (kind, item_id) => ({kind,item_id,updated_at:T1,deleted:true,payload:null,rev:3})
const options = {endpoint:'https://isolated.invalid',anonKey:'fixture',roomKey:'synthetic-room',cursor:2,lastPushAt:T0}
function requests(rows=[]) {
  const calls=[]
  const fetchImpl=async(url,opts)=>{
    const body=JSON.parse(opts.body), pull=url.endsWith('_pull')
    calls.push({pull,body})
    return {ok:true,json:async()=>pull?structuredClone(rows):{applied:body.p_items.length,kept:0}}
  }
  return {calls,fetchImpl}
}

describe('legacy cross-kind ID safety without redesigning the tombstone format',()=>{
  it.each(['set','sport'])('prevent deleting %s when a different live category shares its ID',kind=>{
    const before=doc(),original=JSON.stringify(before)
    const deleting=withoutRecord(before,kind,id)
    expect(()=>prepareLocalCommit(before,deleting)).toThrow(/同一编号|重复编号/)
    expect(JSON.stringify(before)).toBe(original)
    expect(before.sets).toHaveLength(1)
    expect(before.sports).toHaveLength(1)
  })
  it.each([['set','sport'],['sport','set']])('reject the second deletion (%s then %s) over an already existing cross-kind tombstone', (first, second)=>{
    // Previous release was capable of producing this otherwise supported local state.
    const before=withoutRecord(doc(),first,id),original=JSON.stringify(before)
    before._syncPending={[first+':'+id]:true}
    const deleting=withoutRecord(before,second,id)
    expect(()=>prepareLocalCommit(before,deleting)).toThrow(/同一编号|重复编号/)
    expect(JSON.stringify(before._tombstones)).toBe(JSON.stringify(JSON.parse(original)._tombstones))
  })
  it('prevent a profile cascade from replacing one child tombstone with another',()=>{
    const before=doc(), original=JSON.stringify(before)
    expect(()=>prepareLocalCommit(before,withoutProfile(before,'p'))).toThrow(/同一编号|重复编号/)
    expect(JSON.stringify(before)).toBe(original)
  })
  it('prevent a legacy profile ID equal to its own child ID from losing the child deletion',()=>{
    const before={...emptyDocument(),profiles:[{id:'shared',name:'合成训练人'},{id:'q',name:'保留'}],sets:[makeSet('shared','shared')]}
    const original=JSON.stringify(before)
    expect(()=>prepareLocalCommit(before,withoutProfile(before,'shared'))).toThrow(/同一编号|重复编号/)
    expect(JSON.stringify(before)).toBe(original)
  })
  it('reject a remote live category which would remove a different category local tombstone',async()=>{
    const before=withoutRecord({...doc(),sports:[]},'set',id), original=JSON.stringify(before)
    const rpc=requests([remote('sport',makeSport(id))])
    await expect(syncOnce({...options,document:before,fetchImpl:rpc.fetchImpl})).rejects.toThrow(/同一编号|重复编号/)
    expect(rpc.calls.filter(x=>!x.pull)).toEqual([])
    expect(JSON.stringify(before)).toBe(original)
  })
  it('reject remote deletion of one category even if the other is only received in the same page',async()=>{
    const before={...doc(),sports:[]}, original=JSON.stringify(before)
    const rpc=requests([deleted('set',id),{...remote('sport',makeSport(id)),rev:4}])
    await expect(syncOnce({...options,document:before,fetchImpl:rpc.fetchImpl})).rejects.toThrow(/同一编号|重复编号/)
    expect(rpc.calls.filter(x=>!x.pull)).toEqual([])
    expect(JSON.stringify(before)).toBe(original)
  })
  it('reject inferred child tombstones on owner deletion if children share an ID across categories',()=>{
    const before=doc(), original=JSON.stringify(before)
    expect(()=>applyRemote(before,[deleted('profile','p')])).toThrow(/同一编号|重复编号/)
    expect(JSON.stringify(before)).toBe(original)
  })
  it('fail closed before any request if a prior release lost the entry represented by a pending key',async()=>{
    const before={...emptyDocument(),profiles:[{id:'p',name:'合成训练人'}],_syncPending:{'set:missing':true}}
    const rpc=requests()
    await expect(syncOnce({...options,document:before,fetchImpl:rpc.fetchImpl})).rejects.toThrow(/待同步/)
    expect(rpc.calls).toEqual([])
    expect(before._syncPending).toEqual({'set:missing':true})
  })
  it('cross-kind live IDs without any deletion are legal and continue syncing independently',async()=>{
    const before=doc()
    const rpc=requests()
    const result=await syncOnce({...options,document:before,fetchImpl:rpc.fetchImpl})
    expect(result.document.sets).toEqual(before.sets)
    expect(result.document.sports).toEqual(before.sports)
    expect(rpc.calls.find(x=>!x.pull).body.p_items.filter(i=>i.id===id).map(i=>i.kind).sort()).toEqual(['set','sport'])
  })
  it('normal same-kind live/tombstone conflict retains established LWW; no false blocking',()=>{
    const before={...doc(),sports:[]}
    const result=applyRemote(before,[deleted('set',id)])
    expect(result.document.sets).toEqual([])
    expect(result.document._tombstones[id]).toMatchObject({kind:'set',deleted:true})
  })
})
