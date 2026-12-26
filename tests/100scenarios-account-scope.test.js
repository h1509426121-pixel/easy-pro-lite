import {describe,it,expect,vi} from 'vitest'
import * as S from '../src/core/accountScope.js'
import {createFormalBuddyController} from '../src/core/formalBuddyController.js'
import {emptyDocument} from '../src/core/schema.js'
import {STORE_KEY,BACKUP_KEY,DEVICE_KEY} from '../src/core/store.js'
import {CLOUD_KEY} from '../src/core/cloudSync.js'

const A='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',pa='exact-a',pb='exact-b',off={roomKey:'',offline:true}
const me=(owner,alias)=>({user_id:owner,legacy_profile_id:alias,must_change_password:false,activation_expired:false,active:true,name:'同名'})
const id=(owner=A,alias=pa)=>S.verifiedAccountIdentity(me(owner,alias),owner)
function memory(seed={}){
 const map=new Map(Object.entries(seed));return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)}
}
const doc=(p=pa,sets=[])=>({...emptyDocument(),profiles:[{id:p,name:'本人'}],sets})
const row=(name,p=pa)=>({id:name,profileId:p,day:'2026-12-26',weight:20,reps:8,movementId:'custom:primary'})
const raw=v=>JSON.stringify(v)
function scopeFor(identity=id(),storage=memory()){
 let current=identity,cloud=off
 const scope=S.createAccountScopedStorage({identity,storage,getIdentity:()=>current,getLegacyCloud:()=>cloud})
 return {scope,storage,switchTo:v=>current=v,cloud:v=>cloud=v}
}
const bindArgs=(identity,document,extra={})=>({identity,document,reviewedDocument:document,profileId:identity.legacyProfileId,consent:true,oldCloud:off,...extra})
function fileFor(document=doc(pa,[row('incoming')])){
 const {scope}=scopeFor();scope.setItem(STORE_KEY,raw(document));return S.exportAccountBackup({scope})
}
function controllerFor(storage=memory(),apiOverrides={}){
 let session=A
 const api={localIdentity:()=>session,login:vi.fn(async()=>me(A,pa)),restore:vi.fn(async()=>me(A,pa)),logout:vi.fn(async()=>{}),listPartners:vi.fn(async()=>[]),listLinks:vi.fn(async()=>[]),listMutual:vi.fn(async()=>[]),...apiOverrides}
 return {controller:createFormalBuddyController({enabled:true,api,storage,getLegacyCloud:()=>off}),api,storage,setSession:v=>session=v}
}
describe('Batch SCOPE — ten independent actual storage/recovery scenarios',()=>{
 it('SC01 recovery read-back truncation fails, preserves snapshot and pauses both routes',()=>{
  const {scope,storage}=scopeFor(), old=raw(doc(pa,[row('old')]))
  const k=scope.key(STORE_KEY);scope.setItem(BACKUP_KEY,old)
  const put=storage.setItem;storage.setItem=(key,v)=>put(key,key===k?v.slice(0,50):v)
  expect(()=>S.recoverVerifiedAccountSnapshot(scope,{consent:true,expectedBackupRaw:old})).toThrow()
  expect(scope.getItem(BACKUP_KEY)).toBe(old);expect(JSON.parse(scope.getItem(DEVICE_KEY))).toMatchObject({accountSyncPaused:true,partnerInboxPaused:true})
 })
 it('SC02 damaged checkpoint explicitly exportable raw, wrong-owner valid checkpoint not recoverable',()=>{
  const {scope,storage}=scopeFor(), k=scope.key(BACKUP_KEY)
  storage.setItem(k,'{damaged');expect(scope.readRecoveryOriginal(BACKUP_KEY)).toBe('{damaged')
  storage.setItem(k,raw(doc(pb)));expect(()=>S.recoverVerifiedAccountSnapshot(scope,{consent:true,expectedBackupRaw:raw(doc(pb))})).toThrow()
  expect(scope.getItem(STORE_KEY)).toBeNull();expect(scope.getItem(DEVICE_KEY)).toBeNull()
 })
 it('SC03 malformed checkpoint preserves original and prevents implicit blank initialization',()=>{
  const {scope,storage}=scopeFor();storage.setItem(scope.key(BACKUP_KEY),'{bad')
  expect(S.initVerifiedAccountDocument(scope,'本人').needsRecovery).toBe(true)
  expect(scope.getItem(STORE_KEY)).toBeNull();expect(scope.getItem(DEVICE_KEY)).toBeNull();expect(scope.readRecoveryOriginal(BACKUP_KEY)).toBe('{bad')
 })
 it('SC04 scope switch following snapshot recovery cannot disclose original or pending markers to second account',()=>{
  const identity=id(), f=scopeFor(identity), old=raw({...doc(pa,[row('private')]),_syncPending:{'set:private':true}})
  f.scope.setItem(BACKUP_KEY,old);S.recoverVerifiedAccountSnapshot(f.scope,{consent:true,expectedBackupRaw:old})
  const second=id(B,pb), b=scopeFor(second,f.storage);f.switchTo(second)
  expect(()=>f.scope.getItem(STORE_KEY)).toThrow();expect(b.scope.getItem(STORE_KEY)).toBeNull();expect(b.scope.getItem(BACKUP_KEY)).toBeNull()
 })
 it('SC05 export retains pending/deletion review evidence but excludes credentials, drafts and cursor',()=>{
  const {scope,storage}=scopeFor();scope.setItem(STORE_KEY,raw({...doc(),_syncPending:{'set:held':true},_tombstones:{dead:{kind:'set',deleted:true}}}))
  storage.setItem('easy-pro-v2-account-session-v1','synthetic-credential');scope.setItem(S.ACCOUNT_DRAFT_KEY,raw({draft:'synthetic-draft'}));scope.setItem(S.ACCOUNT_SYNC_KEY,raw({cursor:'synthetic-cursor'}))
  const text=S.exportAccountBackup({scope});expect(text).not.toMatch(/synthetic-/);expect(JSON.parse(text).reviewEvidence._syncPending).toEqual({'set:held':true});expect(JSON.parse(text).document._tombstones.dead.deleted).toBe(true)
 })
 it('SC06 hostile envelope transport fields and review-only pending are never activated on restore',()=>{
  const src=JSON.parse(fileFor());src.session='fake';src.cursor='777';src.reviewEvidence={_syncPending:{'set:held':true}};src.drafts=['bad']
  const {scope}=scopeFor();expect(S.restoreAccountBackup({scope,text:raw(src),consent:true,expectedRaw:null})).toBe(true)
  expect(scope.getItem(S.ACCOUNT_DRAFT_KEY)).toBeNull();expect(scope.getItem(S.ACCOUNT_SYNC_KEY)).toBeNull();expect(JSON.parse(scope.getItem(STORE_KEY))._syncPending).toBeUndefined()
 })
 it('SC07 same-owner envelope with nested correction record carrying foreign profile fails before persistent effects',()=>{
  const src=JSON.parse(fileFor());src.document.correctionBackups=[{id:'outer',record:{sets:[row('other',pb)]}}]
  const {scope}=scopeFor();expect(()=>S.restoreAccountBackup({scope,text:raw(src),consent:true,expectedRaw:null})).toThrow();expect(scope.getItem(DEVICE_KEY)).toBeNull();expect(scope.getItem(STORE_KEY)).toBeNull()
 })
 it('SC08 stale import preview cannot replace a legitimate newly saved same-account set',()=>{
  const {scope}=scopeFor(),text=fileFor(),initial=raw(doc());scope.setItem(STORE_KEY,initial)
  const current=raw(doc(pa,[row('new-local')]));scope.setItem(STORE_KEY,current)
  expect(()=>S.restoreAccountBackup({scope,text,consent:true,expectedRaw:initial})).toThrow();expect(scope.getItem(STORE_KEY)).toBe(current)
 })
 it('SC09 write racing with durable pause cannot be overwritten; receipt pause retained',()=>{
  const {scope,storage}=scopeFor(),text=fileFor(),current=raw(doc(pa,[row('new-during-pause')]))
  const main=scope.key(STORE_KEY),device=scope.key(DEVICE_KEY),put=storage.setItem
  storage.setItem=(k,v)=>{put(k,v);if(k===device)put(main,current)}
  expect(()=>S.restoreAccountBackup({scope,text,consent:true,expectedRaw:null})).toThrow();expect(scope.getItem(STORE_KEY)).toBe(current);expect(JSON.parse(scope.getItem(DEVICE_KEY)).partnerInboxPaused).toBe(true)
 })
 it('SC10 once an old shared room is observed activated, stale scope cannot revive when it closes',()=>{
  const f=scopeFor();f.cloud({roomKey:'old'});expect(f.scope.active).toBe(false);f.cloud(off)
  expect(f.scope.active).toBe(false);expect(()=>f.scope.setItem(STORE_KEY,raw(doc(pa,[row('stale')])))).toThrow()
 })
})
describe('Batch MIGRATION — ten independent ownership/transition scenarios',()=>{
 it('MG01 account UUID canonicalizes case, but exact claimed legacy alias preserves case sensitivity',()=>{
  const identity=S.verifiedAccountIdentity(me(A.toUpperCase(),'Exact-A'),A);expect(identity.ownerId).toBe(A);expect(identity.legacyProfileId).toBe('Exact-A')
  expect(()=>S.confirmLegacyBinding(bindArgs(identity,doc('exact-a'),{profileId:'exact-a'}))).toThrow()
 })
 it('MG02 corrupt or duplicate durable registries are not repaired destructively',()=>{
  const identity=id(),d=doc()
  for(const original of ['{bad',raw([{ownerId:A,profileId:pa},{ownerId:B,profileId:pa}])]){
   const storage=memory({[S.ACCOUNT_BINDINGS_KEY]:original});expect(()=>S.persistLegacyBinding({storage,...bindArgs(identity,d)})).toThrow();expect(storage.getItem(S.ACCOUNT_BINDINGS_KEY)).toBe(original)
  }
 })
 it('MG03 concurrent registry insertion between preview and write is kept exactly',()=>{
  const identity=id(),d=doc(),storage=memory(),original=raw([{ownerId:B,profileId:pb}]);let reads=0;const get=storage.getItem
  storage.getItem=k=>k===S.ACCOUNT_BINDINGS_KEY&&++reads===2?(storage.setItem(k,original),original):get(k)
  expect(()=>S.persistLegacyBinding({storage,...bindArgs(identity,d)})).toThrow();expect(storage.getItem(S.ACCOUNT_BINDINGS_KEY)).toBe(original)
 })
 it('MG04 copied identity and copied binding proof cannot authorize migration',()=>{
  const identity=id(),d=doc(),binding=S.confirmLegacyBinding(bindArgs(identity,d)).binding
  expect(()=>S.confirmLegacyBinding(bindArgs({...identity},d))).toThrow();expect(()=>S.planOwnedDocument({identity,document:d,binding:{...binding}})).toThrow()
 })
 it('MG05 owned plans preserve current alternatives and historical version.days dependencies, not unrelated custom items',()=>{
  const identity=id(),d={...doc(),plans:[{id:'plan1',profileId:pa,days:{1:{moves:[{id:'custom:primary',altId:'custom:alt'}]}}},{id:'plan2',profileId:pa,version:{days:{2:{moves:[{id:'custom:history'}]}}}}],movements:['custom:primary','custom:alt','custom:history','custom:unrelated'].map(id=>({id,name:id}))}
  const {binding}=S.confirmLegacyBinding(bindArgs(identity,d));const projected=S.planOwnedDocument({identity,document:d,binding})
  expect(projected.document.movements.map(x=>x.id).sort()).toEqual(['custom:alt','custom:history','custom:primary']);expect(projected.document.plans).toEqual(d.plans)
 })
 it('MG06 duplicate referenced custom action stops migration instead of silently choosing',()=>{
  const identity=id(),d={...doc(pa,[row('set')]),movements:[{id:'custom:primary',name:'A'},{id:'custom:primary',name:'B'}]},before=raw(d)
  const {binding}=S.confirmLegacyBinding(bindArgs(identity,d));expect(()=>S.planOwnedDocument({identity,document:d,binding})).toThrow();expect(raw(d)).toBe(before)
 })
 it('MG07 deleted-profile tombstone with surviving display record does not permit ambiguous claim',()=>{
  const identity=id(),d={...doc(),_tombstones:{[pa]:{kind:'profile',deleted:true}}};expect(()=>S.confirmLegacyBinding(bindArgs(identity,d))).toThrow()
 })
 it('MG08 credential-shaped settings and transport metadata are rejected, no tokens enter business stores',()=>{
  const {scope,storage}=scopeFor()
  expect(()=>scope.setItem(DEVICE_KEY,raw({theme:'dark',refreshToken:'synthetic-secret'}))).toThrow()
  expect(()=>scope.setItem(S.ACCOUNT_SYNC_KEY,raw({cursor:'1',meta:{access_token:'synthetic-secret'}}))).toThrow()
  expect([...storage.map.values()].join('|')).not.toContain('synthetic-secret')
 })
 it('MG09 slower login A cannot republish over newer verified login B or read A data',async()=>{
  const f=controllerFor();let finishA
  f.api.login.mockImplementationOnce(()=>new Promise(resolve=>finishA=resolve)).mockImplementationOnce(async()=>me(B,pb))
  const old=f.controller.login('a','pw');f.setSession(B);await f.controller.login('b','pw');finishA(me(A,pa))
  await expect(old).rejects.toThrow();expect(f.controller.snapshot().account.userId).toBe(B);expect(f.controller.snapshot().scope).toBeNull()
 })
 it('MG10 identity switches during registry persistence: no scoped data written under superseded owner',async()=>{
  const storage=memory({[STORE_KEY]:raw(doc(pa,[row('owned')]))}),f=controllerFor(storage);await f.controller.login('a','pw')
  const before=storage.getItem(STORE_KEY),put=storage.setItem
  storage.setItem=(k,v)=>{put(k,v);if(k===S.ACCOUNT_BINDINGS_KEY)f.setSession(B)}
  expect(()=>f.controller.bind({confirm:true,copyExactClaim:true,expectedLegacyRaw:before})).toThrow()
  expect(storage.getItem(STORE_KEY)).toBe(before);expect(storage.getItem(S.ACCOUNT_SCOPE_PREFIX+A+':'+STORE_KEY)).toBeNull();expect(f.controller.snapshot().bindingRequired).toBe(true)
 })
})

it('SC10 supplementary actual controller attempt observes an old room and revokes scope even if closed before next poll',async()=>{
 const storage=memory({[STORE_KEY]:raw(doc(pa))});let cloud=off
 const api={localIdentity:()=>A,login:vi.fn(async()=>me(A,pa)),listPartners:vi.fn(async()=>[]),listMutual:vi.fn(async()=>[]),listLinks:vi.fn(async()=>[])}
 const controller=createFormalBuddyController({enabled:true,api,storage,getLegacyCloud:()=>cloud})
 await controller.login('a','pw');const scope=controller.bind({confirm:true,copyExactClaim:false,expectedLegacyRaw:storage.getItem(STORE_KEY)})
 cloud={roomKey:'old'};await expect(controller.refresh()).rejects.toThrow();cloud=off
 expect(scope.active).toBe(false);await expect(controller.refresh()).rejects.toThrow();expect(api.listPartners).not.toHaveBeenCalled()
})

describe('Nested credentials cannot enter verified backup/training data',()=>{
 it('rejects new nested credential field without modifying the existing document',()=>{
  const {scope}=scopeFor();const before=raw(doc(pa,[row('kept')]));scope.setItem(STORE_KEY,before)
  const dirty={...doc(pa,[{...row('intruder'),extra:{authorization:'synthetic-secret'}}])}
  expect(()=>scope.setItem(STORE_KEY,raw(dirty))).toThrow(/凭据/)
  expect(scope.getItem(STORE_KEY)).toBe(before)
 })
 it('normal export rejects already-damaged nested record, preserving explicit raw recovery bytes',()=>{
  const {scope,storage}=scopeFor(),before=raw({...doc(),correctionBackups:[{id:'outer',record:{notes:'kept',refresh_token:'synthetic-secret'}}]})
  storage.setItem(scope.key(STORE_KEY),before)
  expect(()=>S.exportAccountBackup({scope})).toThrow(/凭据/)
  expect(scope.readRecoveryOriginal(STORE_KEY)).toBe(before)
 })
 it('explicit restore rejects nested movement credential before even adding pause flags',()=>{
  const {scope}=scopeFor(),before=raw(doc());scope.setItem(STORE_KEY,before)
  const incoming=JSON.parse(fileFor());incoming.document.movements=[{id:'custom:primary',name:'kept',meta:{service_role_key:'synthetic-secret'}}]
  expect(()=>S.restoreAccountBackup({scope,text:raw(incoming),consent:true,expectedRaw:before})).toThrow(/凭据/)
  expect(scope.getItem(STORE_KEY)).toBe(before);expect(scope.getItem(DEVICE_KEY)).toBeNull()
 })
 it('explicit snapshot recovery leaves raw nested credential untouched and cannot activate it',()=>{
  const {scope,storage}=scopeFor(),before=raw({...doc(pa,[{...row('held'),metadata:{password:'synthetic-secret'}}])})
  storage.setItem(scope.key(BACKUP_KEY),before)
  expect(()=>S.recoverVerifiedAccountSnapshot(scope,{consent:true,expectedBackupRaw:before})).toThrow(/凭据/)
  expect(scope.readRecoveryOriginal(BACKUP_KEY)).toBe(before);expect(scope.getItem(STORE_KEY)).toBeNull();expect(scope.getItem(DEVICE_KEY)).toBeNull()
 })
 it('legitimate movement names and notes containing credential words remain unchanged through export/restore',()=>{
  const original={...doc(pa,[{...row('kept'),note:'password / secret / access_token / "authorization": coaching cue'}]),movements:[{id:'custom:primary',name:'Token Secret',notes:'roomKey、password、credentials'}]}
  const text=fileFor(original);const {scope}=scopeFor();expect(S.restoreAccountBackup({scope,text,consent:true,expectedRaw:null})).toBe(true)
  const restored=JSON.parse(scope.getItem(STORE_KEY));expect(restored.sets).toEqual(original.sets);expect(restored.movements).toEqual(original.movements)
 })
})
