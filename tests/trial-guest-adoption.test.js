import {it,expect} from 'vitest'
import {persistFreshProfile} from '../src/core/freshOnboarding.js'
import {STORE_KEY} from '../src/core/store.js'
import {markTrialGuest,isTrialGuest,TRIAL_ADOPTION_KEY,trialArchive} from '../src/core/trialGuest.js'
import {createFormalBuddyController} from '../src/core/formalBuddyController.js'
import {createAccountAutoSync} from '../src/core/accountAutoSync.js'
import {prepareLocalCommit} from '../src/core/cloudSync.js'
const memory=()=>{const m=new Map();return {m,getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}}
it('marks only explicitly new, never-shared profile',()=>{
 const s=memory(),doc=persistFreshProfile(s,'我',()=>[...s.m.keys()])
 expect(isTrialGuest(s)).toBe(false);markTrialGuest(s,doc);expect(isTrialGuest(s)).toBe(true)
 doc.profiles.push({id:'someone-else',name:'玉'});s.setItem(STORE_KEY,JSON.stringify(doc));expect(isTrialGuest(s)).toBe(false)
})
const owner='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'
function setup(){
 const s=memory(),doc=persistFreshProfile(s,'我',()=>[...s.m.keys()]);markTrialGuest(s,doc)
 const id=doc.profiles[0].id
 const next=prepareLocalCommit(doc,{...doc,sets:[{id:'r1',profileId:id,day:'2026-12-26',weight:20,reps:10}],movements:[{id:'own-1',name:'器械'}],bodyStats:[{id:'body:'+id+':2026-12-26',profileId:id,day:'2026-12-26',weight:70}]})
 s.setItem(STORE_KEY,JSON.stringify(next))
 const rows=new Map();let rev=0,failAck=false
 const me={user_id:owner,legacy_profile_id:null,must_change_password:false,account_name:'测试者'}
 const api={localIdentity:()=>owner,register:async()=>me,restore:async()=>me,login:async()=>me,logout:async()=>{},getAccountSyncPage:async(after,head)=>({owner_id:owner,profile_id:owner,revision:String(rev),next:String(rev),rows:[...rows.values()].filter(r=>Number(r.revision)>Number(after)).sort((a,b)=>Number(a.revision)-Number(b.revision)),legacy_backup:false}),pushAccountSyncBatch:async(operation,changes)=>{
  const conflict=changes.some(c=>(rows.get(JSON.stringify([c.kind,c.id]))?.revision||'0')!==c.expected)
  const written=[];if(!conflict)for(const {kind,id,value,deleted} of changes){const row={kind,id,value,deleted,revision:String(++rev)};rows.set(JSON.stringify([kind,id]),row);written.push(row)}
  if(failAck){failAck=false;throw Error('lost ack')}
  return {owner_id:owner,profile_id:owner,operation_id:operation,status:conflict?'conflict':'applied',rows:written}
 }}
 const controller=(friendTrialStage2=false)=>createFormalBuddyController({enabled:true,friendTrial:true,friendTrialStage2,api,storage:s,getLegacyCloud:()=>({roomKey:''})})
 return {s,rows,api,controller,loseAck:()=>{failAck=true},raw:s.getItem(STORE_KEY)}
}
it('verified signup, lost bootstrap ACK, restart, local copy and normal sync preserve source and IDs',async()=>{
 const {s,rows,api,controller,loseAck,raw}=setup()
 let c=controller();await c.registerTrial('测试者','12345678')
 loseAck();await expect(c.adoptTrial()).rejects.toThrow('lost ack');expect(s.getItem(STORE_KEY)).toBe(raw)
 c.stop();c=controller();await c.restore();expect(c.snapshot().bindingRequired).toBe(true)
 await c.adoptTrial()
 const scope=c.snapshot().scope,doc=JSON.parse(scope.getItem(STORE_KEY))
 expect(doc.profiles[0].name).toBe('测试者')
 expect(doc.sets).toEqual([expect.objectContaining({id:'r1',profileId:owner,weight:20,reps:10})])
 expect(doc.movements[0].id).toBe('own-1');expect(doc.bodyStats[0].id).toContain(owner)
 expect(JSON.parse(s.getItem(TRIAL_ADOPTION_KEY)).phase).toBe('complete');expect(s.getItem(STORE_KEY)).toBe(raw)
 let current=doc
 const e=createAccountAutoSync({scope,api,getDocument:()=>current,commitDocument:(n,old)=>{if(current!==old)return false;current=n;scope.setItem(STORE_KEY,JSON.stringify(n));return true}})
 expect((await e.sync()).status).toBe('synced');expect((await e.sync()).status).toBe('synced')
 expect([...rows.values()].filter(r=>r.kind==='set')).toHaveLength(1)
})
it('ordinary existing account login does not claim or upload guest data',async()=>{
 const {s,rows,controller,raw}=setup(),c=controller()
 await c.login('测试者','12345678');await expect(c.adoptTrial()).rejects.toThrow('不能自动归入')
 expect(rows.size).toBe(0);expect(s.getItem(STORE_KEY)).toBe(raw)
})
it('lost provider response: only verified explicit continuation into empty account may copy',async()=>{
 const {s,api,controller,raw}=setup(),reg=api.register
 api.register=async()=>{throw Error('lost provider ACK')}
 let c=controller();await expect(c.registerTrial('测试者','12345678')).rejects.toThrow('lost provider ACK')
 expect(s.getItem(STORE_KEY)).toBe(raw)
 api.register=reg;c.stop();c=controller();await c.login('测试者','12345678')
 await expect(c.continueTrialSignup()).rejects.toThrow()
 await c.continueTrialSignup({confirm:true});await c.adoptTrial()
 expect(JSON.parse(c.snapshot().scope.getItem(STORE_KEY)).sets[0].id).toBe('r1');expect(s.getItem(STORE_KEY)).toBe(raw)
})
it('fresh phone restores existing username; archives local copy, ordinary flag-off path unchanged',async()=>{
 const {api,controller}=setup(),first=controller()
 await first.registerTrial('测试者','12345678');await first.adoptTrial()
 const makeDevice=()=>{const s=memory(),doc=persistFreshProfile(s,'我',()=>[...s.m.keys()]);markTrialGuest(s,doc);return s}
 const other=makeDevice(),raw=other.getItem(STORE_KEY)
 const c=createFormalBuddyController({enabled:true,friendTrial:true,api,storage:other,getLegacyCloud:()=>({roomKey:''})})
 await c.login('测试者','12345678');await c.restoreExistingUsername()
 expect(c.snapshot().scope.ownerId).toBe(owner);expect(trialArchive(other)).toEqual(expect.objectContaining({ownerId:owner,accountName:'测试者'}))
 expect(other.getItem(TRIAL_ADOPTION_KEY)).toBeNull()
 await c.logout();expect(other.getItem(STORE_KEY)).toBe(raw);await expect(c.registerTrial('新用户','12345678')).rejects.toThrow()
 const off=makeDevice(),ordinary=createFormalBuddyController({enabled:true,friendTrial:false,api,storage:off,getLegacyCloud:()=>({roomKey:''})})
 await ordinary.login('测试者','12345678');await ordinary.restoreExistingUsername();expect(trialArchive(off)).toBeNull()
})

it('Stage2 registration asks before new account data upload, decline preserves guest and initializes only empty account',async()=>{
 const {s,rows,controller,raw}=setup(),c=controller(true)
 await c.registerTrial('测试者','12345678')
 expect(JSON.parse(s.getItem(TRIAL_ADOPTION_KEY)).phase).toBe('review')
 await expect(c.adoptTrial()).rejects.toThrow()
 expect(rows.size).toBe(0)
 await c.chooseTrialMerge({bring:false})
 expect(JSON.parse(c.snapshot().scope.getItem(STORE_KEY)).sets).toHaveLength(0)
 expect(s.getItem(STORE_KEY)).toBe(raw)
 expect(JSON.parse(s.getItem(TRIAL_ADOPTION_KEY)).outcome).toBe('declined')
 expect(rows.size).toBe(2)
})
it('Stage2 registration consent copies guest once and decline is not inferred',async()=>{
 const {s,controller,raw}=setup(),c=controller(true)
 await c.registerTrial('测试者','12345678');await c.chooseTrialMerge({bring:true});await c.adoptTrial()
 expect(JSON.parse(c.snapshot().scope.getItem(STORE_KEY)).sets[0].id).toBe('r1')
 expect(s.getItem(STORE_KEY)).toBe(raw)
})
it('Stage2 signed-in old account receives additive local merge with existing records kept',async()=>{
 const {api,rows,controller}=setup(),first=controller()
 await first.registerTrial('测试者','12345678');await first.adoptTrial()
 let current=JSON.parse(first.snapshot().scope.getItem(STORE_KEY))
 const scope=first.snapshot().scope,e=createAccountAutoSync({scope,api,getDocument:()=>current,commitDocument:(n,old)=>{if(current!==old)return false;current=n;scope.setItem(STORE_KEY,JSON.stringify(n));return true}})
 await e.sync()
 const s=memory(),doc=persistFreshProfile(s,'我',()=>[...s.m.keys()]);markTrialGuest(s,doc)
 doc.sets.push({id:'r2',profileId:doc.profiles[0].id,day:'2026-12-27',weight:30,reps:6})
 s.setItem(STORE_KEY,JSON.stringify(doc));const raw=s.getItem(STORE_KEY)
 const make=()=>createFormalBuddyController({enabled:true,friendTrial:true,friendTrialStage2:true,api,storage:s,getLegacyCloud:()=>({roomKey:''})})
 let c=make();await c.login('测试者','12345678')
 expect(c.snapshot().trialMergeReview).toBe(true);expect(c.snapshot().scope).toBeNull()
 await c.chooseTrialMerge({bring:true});c.stop();c=make();await c.restore()
 expect(c.snapshot().bindingRequired).toBe(true)
 await c.adoptTrial()
 const nextScope=c.snapshot().scope;let merged=JSON.parse(nextScope.getItem(STORE_KEY))
 expect(merged.sets.map(r=>r.id).sort()).toEqual(['r1','r2']);expect(s.getItem(STORE_KEY)).toBe(raw)
 const sync=createAccountAutoSync({scope:nextScope,api,getDocument:()=>merged,commitDocument:(n,old)=>{if(merged!==old)return false;merged=n;nextScope.setItem(STORE_KEY,JSON.stringify(n));return true}})
 expect((await sync.sync()).status).toBe('synced');expect((await sync.sync()).status).toBe('synced')
 expect([...rows.values()].filter(r=>r.kind==='set')).toHaveLength(2)
})
it('Stage2 lost ACK during declined adoption resumes negative choice after restart',async()=>{
 const {s,rows,controller,raw,loseAck}=setup();let c=controller(true)
 await c.registerTrial('测试者','12345678');loseAck()
 await expect(c.chooseTrialMerge({bring:false})).rejects.toThrow('lost ack')
 expect(JSON.parse(s.getItem(TRIAL_ADOPTION_KEY)).mode).toBe('decline')
 c.stop();c=controller(true);await c.restore();await c.adoptTrial()
 expect(JSON.parse(c.snapshot().scope.getItem(STORE_KEY)).sets).toHaveLength(0)
 expect(s.getItem(STORE_KEY)).toBe(raw);expect(rows.size).toBe(2)
})
