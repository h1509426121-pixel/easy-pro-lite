import { describe, expect, it, vi } from 'vitest'
import { captureUpgradeEntries, ensureUpgradeSnapshot, createUpgradeRescue, upgradeSnapshotKey } from '../src/core/upgradeSnapshot.js'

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
  const r=await ensureUpgradeSnapshot({...f,version:'1.0.61',buildId:'1111111111111111',canWrite:()=>true})
  expect(r.status).toBe('created')
  expect(r.snapshot.entries).toEqual(entries)
  expect(f.writes).toHaveLength(1)
  f.source.set(legacy,'changed after upgrade')
  expect((await ensureUpgradeSnapshot({...f,version:'1.0.61',buildId:'1111111111111111',canWrite:()=>true})).snapshot.entries).toEqual(entries)
  expect(f.writes).toHaveLength(1)
 })
 it('skips empty install and does not create a dummy record',async()=>{
  const f=fixture({'unrelated':'do not read'})
  expect(await ensureUpgradeSnapshot({...f,version:'1.0.61',buildId:'1111111111111111',canWrite:()=>true})).toEqual({status:'empty'})
  expect(f.writes).toHaveLength(0)
 })
 it('rejects storage failure, data modified while awaiting, and lost writer before app startup',async()=>{
  const f=fixture({[legacy]:'original'})
  await expect(ensureUpgradeSnapshot({...f,version:'1.0.61',buildId:'1111111111111111',canWrite:()=>true,persistence:{read:async()=>undefined,add:async()=>{throw Error('quota')}}})).rejects.toThrow()
  expect(f.source.get(legacy)).toBe('original')
  await expect(ensureUpgradeSnapshot({...f,version:'1.0.61',buildId:'1111111111111111',canWrite:()=>true,persistence:{read:async()=>{f.source.set(legacy,'changed');return undefined},add:async()=>{throw Error('unexpected')}}})).rejects.toThrow()
  await expect(ensureUpgradeSnapshot({...f,version:'1.0.61',buildId:'1111111111111111',canWrite:()=>false})).rejects.toThrow()
 })
 it('never trusts silently truncated storage or an invalid prior snapshot',async()=>{
  const f=fixture({[legacy]:'records'})
  let snapshot
  await expect(ensureUpgradeSnapshot({...f,version:'1.0.61',buildId:'1111111111111111',canWrite:()=>true,persistence:{read:async()=>snapshot,add:async v=>{snapshot={...v,entries:[[legacy,'truncated']]}}}})).rejects.toThrow()
  await expect(ensureUpgradeSnapshot({...f,version:'1.0.61',buildId:'1111111111111111',canWrite:()=>true,persistence:{read:async()=>({format:'wrong'}),add:async()=>{}}})).rejects.toThrow()
 })
})

describe('build-specific checkpoint and rescue', () => {
 const v='1.0.65', a='1111111111111111', b='2222222222222222'
 const record=n=>JSON.stringify({_schemaVersion:1,profiles:[{id:'a',name:'甲'},{id:'b',name:'乙'}],movements:[],sets:Array.from({length:n},(_,i)=>({id:'row-'+i,profileId:i<281?'a':'b',weight:i+0.125,note:'row '+i})),activities:[],sports:[],bodyStats:[],plans:[],correctionBackups:[],_tombstones:{}})
 const fixtureByBuild=() => {
   const f=fixture({[legacy]:record(512),[device]:'old preference','easy-pro-cloud-v1':'secret room key'})
   const snapshots=new Map()
   const persistence=build=>({read:async()=>snapshots.get(build),add:async snap=>{if(snapshots.has(build))throw Error('no overwrite');snapshots.set(build,structuredClone(snap))}})
   const ensure=build=>ensureUpgradeSnapshot({...f,version:v,buildId:build,canWrite:()=>true,persistence:persistence(build)})
   return {...f,snapshots,persistence,ensure}
 }
 it('binds pre-upgrade copies to a semantic version AND a build, never a different build with the same version', async()=>{
   const f=fixtureByBuild()
   const old=await f.ensure(a)
   expect(old.snapshot.buildId).toBe(a)
   f.source.set(legacy,record(513))
   await expect(ensureUpgradeSnapshot({...f,version:v,buildId:b,canWrite:()=>true,persistence:f.persistence(a)})).rejects.toThrow()
   const next=await f.ensure(b)
   expect(next.status).toBe('created')
   expect(next.snapshot.buildId).toBe(b)
   expect(JSON.parse(dict(next.snapshot.entries)[legacy]).sets).toEqual(JSON.parse(record(513)).sets)
   expect(JSON.parse(dict(old.snapshot.entries)[legacy]).sets).toEqual(JSON.parse(record(512)).sets)
   f.source.set(legacy,record(514))
   expect(await f.ensure(b)).toMatchObject({status:'existing',snapshot:next.snapshot})
   expect(f.snapshots.get(a)).toEqual(old.snapshot)
   expect(f.snapshots.size).toBe(2)
 })
 it('exports only stable current allowlisted values and digest-checked historic snapshots without writing storage', async()=>{
   const f=fixtureByBuild()
   const old=await f.ensure(a)
   f.source.set(legacy,record(513))
   const next=await f.ensure(b)
   const rescue=await createUpgradeRescue({...f,version:v,buildId:b,canWrite:()=>true,readSnapshots:async()=>[
     [upgradeSnapshotKey(v,a),old.snapshot],[upgradeSnapshotKey(v,b),next.snapshot], ['bad', {...next.snapshot, entries:[[legacy,'bad']]}]
   ]})
   const saved=JSON.parse(rescue.raw)
   expect(saved.format).toBe('easy-pro-upgrade-rescue-v1')
   expect(saved.current.entries).toEqual(captureUpgradeEntries(f.store,f.listKeys))
   expect(saved.snapshots.map(i=>i.snapshot.entries)).toEqual([old.snapshot,next.snapshot].map(s=>s.entries.filter(([k])=>k===legacy)))
   expect(saved.snapshots.map(i=>i.snapshot.format)).toEqual(['easy-pro-upgrade-rescue-subset-v1','easy-pro-upgrade-rescue-subset-v1'])
   expect(saved.skippedSnapshots).toBe(1)
   expect(rescue.raw).not.toContain('secret room key')
   expect(f.source.get(legacy)).toBe(record(513))
   expect(f.snapshots.size).toBe(2)
 })
 it('retains current originals in a verified rescue file even when IndexedDB is inaccessible; never exports stale current originals after lost permission', async()=>{
   const f=fixtureByBuild()
   const unavailable=async()=>{throw Error('IndexedDB denied')}
   const rescue=await createUpgradeRescue({...f,version:v,buildId:b,canWrite:()=>true,readSnapshots:unavailable})
   expect(JSON.parse(rescue.raw)).toMatchObject({historyUnavailable:true,snapshots:[]})
   await expect(createUpgradeRescue({...f,version:v,buildId:b,canWrite:()=>false,readSnapshots:unavailable})).rejects.toThrow()
   await expect(createUpgradeRescue({...f,version:v,buildId:b,canWrite:()=>true,readSnapshots:async()=>{f.source.set(legacy,'replacement');return []}})).rejects.toThrow()
 })
})
const dict=Object.fromEntries

it('keeps older version-only checkpoints exportable and provides the exact full current legacy document as a separate restorable file',async()=>{
 const oldRaw='{"_schemaVersion":1,"profiles":[{"id":"a","name":"甲"}],"movements":[],"sets":[],"activities":[],"sports":[],"bodyStats":[],"plans":[],"correctionBackups":[],"_tombstones":{}}'
 const current=oldRaw.replace('"name":"甲"','"name":"乙"')
 const f=fixture({[legacy]:oldRaw})
 const old=await ensureUpgradeSnapshot({...f,version:'1.0.65',buildId:'1111111111111111',canWrite:()=>true})
 delete old.snapshot.buildId // Same exact v1 entry digest, old version-only metadata.
 f.source.set(legacy,current)
 const rescue=await createUpgradeRescue({...f,version:'1.0.65',buildId:'2222222222222222',canWrite:()=>true,readSnapshots:async()=>[['1.0.65',old.snapshot]]})
 expect(rescue.readable).toBe(current)
 expect(JSON.parse(rescue.raw).snapshots).toEqual([{key:'1.0.65',snapshot:{...old.snapshot,format:'easy-pro-upgrade-rescue-subset-v1'}}])
 f.source.set(legacy,'{"sets":[]}')
 expect((await createUpgradeRescue({...f,version:'1.0.65',buildId:'2222222222222222',canWrite:()=>true,readSnapshots:async()=>[]})).readable).toBe(null)
})
it('does not advertise a dormant legacy document or its history as current restorable account data',async()=>{
 const raw='{"_schemaVersion":1,"profiles":[{"id":"a","name":"甲"}],"movements":[],"sets":[],"activities":[],"sports":[],"bodyStats":[],"plans":[],"correctionBackups":[],"_tombstones":{}}'
 const f=fixture({[legacy]:raw})
 const old=await ensureUpgradeSnapshot({...f,version:'1.0.65',buildId:'1111111111111111',canWrite:()=>true})
 f.source.set(scoped+legacy,raw.replace('"name":"甲"','"name":"其他个人账号"'))
 const rescue=await createUpgradeRescue({...f,version:'1.0.65',buildId:'2222222222222222',canWrite:()=>true,readSnapshots:async()=>[['1.0.65@1111111111111111',old.snapshot]]})
 expect(rescue.readable).toBeNull()
 expect(rescue.history).toEqual([])
 expect(JSON.parse(rescue.raw).current.entries).toEqual([[legacy,raw]])
 expect(f.source.get(scoped+legacy)).toContain('其他个人账号')
})
it('never exports either of two account owners or their journals before credentials are verified, including in old checkpoints',async()=>{
 const second='easy-pro-lite-account-v2:22222222-2222-4222-8222-222222222222:'
 const primary=JSON.stringify({_schemaVersion:1,profiles:[{id:'local-owner',name:'本机'}],movements:[],sets:[],activities:[],sports:[],bodyStats:[],plans:[],correctionBackups:[],_tombstones:{}})
 const f=fixture({[legacy]:primary,[scoped+legacy]:'private former account one',[second+legacy]:'private former account two',[second+'easy-pro-v4-account-sync-journal']:'private journal two'})
 const saved=await ensureUpgradeSnapshot({...f,version:'1.0.65',buildId:'1111111111111111',canWrite:()=>true})
 const snapshot=structuredClone(saved.snapshot)
 const rescue=await createUpgradeRescue({...f,version:'1.0.65',buildId:'2222222222222222',canWrite:()=>true,readSnapshots:async()=>[['1.0.65@1111111111111111',saved.snapshot]]})
 expect(rescue.raw).not.toMatch(/private former|private journal|easy-pro-lite-account-v2|11111111-1111|22222222-2222/)
 const payload=JSON.parse(rescue.raw)
 expect(payload.accountDataExcluded).toBe(true)
 expect(payload.current.entries).toEqual([[legacy,primary]])
 expect(payload.snapshots).toEqual([])
 f.source.delete(scoped+legacy);f.source.delete(second+legacy);f.source.delete(second+'easy-pro-v4-account-sync-journal')
 const local=await createUpgradeRescue({...f,version:'1.0.65',buildId:'2222222222222222',canWrite:()=>true,readSnapshots:async()=>[['1.0.65@1111111111111111',saved.snapshot]]})
 expect(local.raw).not.toMatch(/private former|private journal|easy-pro-lite-account-v2/)
 const past=JSON.parse(local.raw).snapshots[0].snapshot
 expect(past.format).toBe('easy-pro-upgrade-rescue-subset-v1')
 expect(past.entries).toEqual([[legacy,primary]])
 expect(past.digest).not.toBe(saved.snapshot.digest)
 expect(saved.snapshot).toEqual(snapshot)
 expect(f.writes[0]).toEqual(snapshot)
 expect(dict(saved.snapshot.entries)[scoped+legacy]).toBe('private former account one')
})
it('only exports historical checkpoints whose verified local profile IDs match; same nickname or invalid current originals do not authorize history',async()=>{
 const make=(id,name)=>JSON.stringify({_schemaVersion:1,profiles:[{id,name}],movements:[],sets:[],activities:[],sports:[],bodyStats:[],plans:[],correctionBackups:[],_tombstones:{}})
 const f=fixture({[legacy]:make('owner-A','姓名一样')})
 const a=await ensureUpgradeSnapshot({...f,version:'1.0.64',buildId:'1111111111111111',canWrite:()=>true})
 f.source.set(legacy,make('owner-B','姓名一样'))
 // Build the second independently to keep the real immutable storage API.
 const bf=fixture({[legacy]:make('owner-B','姓名一样')})
 const good=await ensureUpgradeSnapshot({...bf,version:'1.0.64',buildId:'2222222222222222',canWrite:()=>true})
 const readSnapshots=async()=>[['1.0.64@1111111111111111',a.snapshot],['1.0.64@2222222222222222',good.snapshot]]
 f.source.set(legacy,make('owner-B','改名了'))
 const options={...f,version:'1.0.65',buildId:'3333333333333333',canWrite:()=>true,readSnapshots}
 const rescue=await createUpgradeRescue(options)
 expect(rescue.raw).not.toContain('owner-A')
 expect(rescue.history.map(i=>i.key)).toEqual(['1.0.64@2222222222222222'])
 f.source.set('easy-pro-v2-account-auth-v1','private-session-secret')
 const account=await createUpgradeRescue(options)
 expect(account.history).toEqual([])
 expect(account.readable).toBeNull()
 expect(account.raw).not.toContain('private-session-secret')
 f.source.delete('easy-pro-v2-account-auth-v1')
 f.source.set(legacy,'corrupt primary text')
 const damaged=await createUpgradeRescue(options)
 expect(JSON.parse(damaged.raw).snapshots).toEqual([])
 expect(damaged.history).toEqual([])
 expect(JSON.parse(damaged.raw).current.entries).toEqual([[legacy,'corrupt primary text']])
})


it('compares exact checkpoint bytes without repeatedly serializing a large training archive',async()=>{
 const raw=JSON.stringify({sets:Array.from({length:2000},(_,i)=>({id:String(i),note:'quoted "value"',weight:i}))})
 const f=fixture({[legacy]:raw,[backup]:raw})
 const stringify=vi.spyOn(JSON,'stringify')
 try{
  const r=await ensureUpgradeSnapshot({...f,version:'1.2.21',buildId:'1234567890abcdef',canWrite:()=>true})
  expect(r.snapshot.entries).toEqual(captureUpgradeEntries(f.store,f.listKeys))
  const serializedArchives=stringify.mock.calls.filter(([v])=>Array.isArray(v)&&v[0]?.[0]===legacy || v?.format==='easy-pro-pre-upgrade-v1')
  // Exactly two JSON encodings remain: the new SHA-256 and the persisted readback SHA-256.
  expect(serializedArchives.length).toBeLessThanOrEqual(2)
 }finally{stringify.mockRestore()}
})
