import { describe, expect, it } from 'vitest'
import { captureUpgradeEntries, ensureUpgradeSnapshot } from '../src/core/upgradeSnapshot.js'

const legacy='easy-pro-store-v1', backup=legacy+'.bak', device='easy-pro-device-v1'
const scoped='easy-pro-lite-account-v2:11111111-1111-4111-8111-111111111111:'
function fixture(entries={}) {
 const source=new Map(Object.entries(entries)), writes=[]
 const store={getItem:key=>source.get(key)??null, setItem:()=>{throw Error('source write forbidden')}}
 let snapshot
 return {source,store,listKeys:()=>[...source.keys()],writes,
   persistence:{read:async()=>snapshot,add:async value=>{if(snapshot)throw Error('no overwrite');writes.push(value);snapshot=structuredClone(value)}}}
}
describe('pre-upgrade local snapshot',()=>{
 it('copies exact legacy rows, device, historical recovery and scoped journals without auth or unrelated data',async()=>{
  const f=fixture({[legacy]:'{ "sets":[1] }',[device]:'{"lastProfileId":"old"}',[backup]:'old bytes',[legacy+'.corrupt.1']:'bad original',[scoped+legacy]:'owner bytes',[scoped+'easy-pro-v4-account-sync-journal']:'owner queue',[scoped+'easy-pro-account-v2-drafts']:'draft queue','easy-pro-cloud-v1':'private room key','easy-pro-account-v2-session':'token','unrelated':'no'})
  const entries=captureUpgradeEntries(f.store,f.listKeys)
  expect(entries).toEqual(Object.entries({[legacy]:'{ "sets":[1] }',[device]:'{"lastProfileId":"old"}',[backup]:'old bytes',[legacy+'.corrupt.1']:'bad original',[scoped+legacy]:'owner bytes',[scoped+'easy-pro-v4-account-sync-journal']:'owner queue',[scoped+'easy-pro-account-v2-drafts']:'draft queue'}).sort(([a],[b])=>a.localeCompare(b)))
  const r=await ensureUpgradeSnapshot({...f,version:'1.0.61',canWrite:()=>true})
  expect(r.status).toBe('created')
  expect(r.snapshot.entries).toEqual(entries)
  expect(f.writes).toHaveLength(1)
  f.source.set(legacy,'changed after upgrade')
  expect((await ensureUpgradeSnapshot({...f,version:'1.0.61',canWrite:()=>true})).snapshot.entries).toEqual(entries)
  expect(f.writes).toHaveLength(1)
 })
 it('skips empty install and does not create a dummy record',async()=>{
  const f=fixture({'unrelated':'do not read'})
  expect(await ensureUpgradeSnapshot({...f,version:'1.0.61',canWrite:()=>true})).toEqual({status:'empty'})
  expect(f.writes).toHaveLength(0)
 })
 it('rejects storage failure, data modified while awaiting, and lost writer before app startup',async()=>{
  const f=fixture({[legacy]:'original'})
  await expect(ensureUpgradeSnapshot({...f,version:'1.0.61',canWrite:()=>true,persistence:{read:async()=>undefined,add:async()=>{throw Error('quota')}}})).rejects.toThrow()
  expect(f.source.get(legacy)).toBe('original')
  await expect(ensureUpgradeSnapshot({...f,version:'1.0.61',canWrite:()=>true,persistence:{read:async()=>{f.source.set(legacy,'changed');return undefined},add:async()=>{throw Error('unexpected')}}})).rejects.toThrow()
  await expect(ensureUpgradeSnapshot({...f,version:'1.0.61',canWrite:()=>false})).rejects.toThrow()
 })
 it('never trusts silently truncated storage or an invalid prior snapshot',async()=>{
  const f=fixture({[legacy]:'records'})
  let snapshot
  await expect(ensureUpgradeSnapshot({...f,version:'1.0.61',canWrite:()=>true,persistence:{read:async()=>snapshot,add:async v=>{snapshot={...v,entries:[[legacy,'truncated']]}}}})).rejects.toThrow()
  await expect(ensureUpgradeSnapshot({...f,version:'1.0.61',canWrite:()=>true,persistence:{read:async()=>({format:'wrong'}),add:async()=>{}}})).rejects.toThrow()
 })
})
