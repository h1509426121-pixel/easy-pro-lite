import {describe,it,expect} from 'vitest'
import * as api from '../src/core/accountScope.js'
import {emptyDocument} from '../src/core/schema.js'
import {STORE_KEY,BACKUP_KEY,DEVICE_KEY} from '../src/core/store.js'
import {CLOUD_KEY} from '../src/core/cloudSync.js'

const A='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', B='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'
const alias='exact-legacy-a', other='exact-legacy-b', off={roomKey:'',offline:true}
const me=(owner,alias=null)=>({user_id:owner,legacy_profile_id:alias,name:'同名',must_change_password:false})
const identity=(id,alias)=>api.verifiedAccountIdentity(me(id,alias),id)
function memory(seed={}){
  const m=new Map(Object.entries(seed))
  return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k),m}
}
function source(){
  const one={id:alias,name:'同名'},two={id:other,name:'同名'}
  return {...emptyDocument(),profiles:[one,two],movements:[{id:'custom:a',name:'own'},{id:'custom:b',name:'other'}],
    sets:[{id:'sa',profileId:alias,movementId:'custom:a',weight:17.25,note:'原文'},{id:'sb',profileId:other,movementId:'custom:b',weight:99}],
    sports:[{id:'sport:a',profileId:alias,duration:15},{id:'sport:b',profileId:other,duration:20}],
    bodyStats:[{id:'body:a',profileId:alias,weight:70}],plans:[{id:'scheme:a',entryType:'planScheme',profileId:alias,days:{}}],
    correctionBackups:[{id:'ambiguous',sets:[{profileId:other}]}],_tombstones:{dead:{kind:'set',deleted:true,updatedAt:'opaque'}},
    _syncPending:{'set:sa':true},_syncVersions:{'profile:exact-legacy-a':'opaque'}}
}
const binding=(id,doc,params={})=>api.confirmLegacyBinding({identity:id,document:doc,reviewedDocument:doc,profileId:alias,consent:true,oldCloud:off,...params})
function setup(id=identity(A,alias),s=memory()){
  let current=id, cloud=off
  const scope=api.createAccountScopedStorage({identity:id,storage:s,getIdentity:()=>current,getLegacyCloud:()=>cloud})
  return {scope,s,switchTo:next=>current=next,setCloud:next=>cloud=next}
}
describe('formal account identity and explicit local migration',()=>{
  it('accepts only server-confirmed matching UUID, rejects anonymous/unverified/activation-pending and names',()=>{
    const a=identity(A,alias)
    expect(a.ownerId).toBe(A);expect(a.legacyProfileId).toBe(alias)
    expect(()=>api.verifiedAccountIdentity(me(A,alias),B)).toThrow()
    expect(()=>api.verifiedAccountIdentity(me('同名',alias),'同名')).toThrow()
    expect(()=>api.verifiedAccountIdentity({...me(A),must_change_password:true},A)).toThrow()
    expect(()=>api.verifiedAccountIdentity({...me(A),is_anonymous:true},A)).toThrow()
    expect(()=>api.confirmLegacyBinding({identity:{...a},document:source(),profileId:alias,consent:true,oldCloud:off})).toThrow()
  })
  it('verified owner must match exact server legacy alias, require same reviewed snapshot and affirmative consent; names do not bind',()=>{
    const a=identity(A,alias),doc=source()
    expect(binding(a,doc).binding).toMatchObject({ownerId:A,profileId:alias})
    expect(()=>binding(a,doc,{profileId:other})).toThrow()
    expect(()=>binding(a,doc,{consent:false})).toThrow()
    expect(()=>binding(a,doc,{reviewedDocument:{...doc}})).toThrow()
    expect(()=>binding(a,doc,{oldCloud:{roomKey:'old-shared'}})).toThrow()
    expect(()=>binding(identity(A,null),doc)).toThrow()
    expect(()=>binding(a,{...doc,profiles:[...doc.profiles,{...doc.profiles[0]}]})).toThrow()
  })
  it('one-to-one binding registry rejects both owner/profile conflicts and idempotently keeps exact mapping',()=>{
    const a=identity(A,alias),doc=source()
    const one=binding(a,doc)
    expect(binding(a,doc,{existingBindings:one.bindings}).bindings).toEqual(one.bindings)
    expect(()=>binding(identity(B,alias),doc,{existingBindings:one.bindings})).toThrow()
    expect(()=>binding(identity(A,other),doc,{profileId:other,existingBindings:one.bindings})).toThrow()
  })
  it('projection retains only verified exact owner rows and needed custom movement, preserves all held source bytes',()=>{
    const a=identity(A,alias),doc=source(),raw=JSON.stringify(doc)
    const plan=api.planOwnedDocument({identity:a,document:doc,binding:binding(a,doc).binding})
    expect(plan.document.profiles.map(x=>x.id)).toEqual([alias])
    expect(plan.document.sets).toEqual([doc.sets[0]])
    expect(plan.document.movements.map(x=>x.id)).toEqual(['custom:a'])
    expect(plan.document.sports).toEqual([doc.sports[0]])
    expect(plan.document.plans).toEqual(doc.plans)
    expect(plan.document.correctionBackups).toEqual([])
    expect(plan.document._tombstones).toEqual({})
    expect(plan.document._syncPending).toBeUndefined()
    expect(plan.held.tombstones).toBe(1)
    expect(plan.held.pending).toBe(1)
    expect(plan.held.correctionBackups).toBe(1)
    expect(JSON.stringify(doc)).toBe(raw)
    const second=binding(a,doc).binding
    doc.sets[0].weight=42
    expect(()=>api.planOwnedDocument({identity:a,document:doc,binding:second})).toThrow()
  })
})
describe('physical account storage and restore',()=>{
  it('never reads shared storage or another account; freezes stale sessions and blocks legacy sync config',()=>{
    const raw='original shared bytes',s=memory({[STORE_KEY]:raw,[CLOUD_KEY]:'old cloud','easy-pro-partner-auth-v1':'token','easy-pro-partner-drafts-v1':'other pending'})
    const a=identity(A,alias),b=identity(B,other),{scope,switchTo,setCloud}=setup(a,s)
    expect(scope.getItem(STORE_KEY)).toBeNull()
    const aRaw=JSON.stringify({...emptyDocument(),profiles:[{id:alias,name:'A'}]})
    const bRaw=JSON.stringify({...emptyDocument(),profiles:[{id:other,name:'B'}]})
    scope.setItem(STORE_KEY,aRaw);scope.setItem(DEVICE_KEY,'{"theme":"dark"}')
    expect(()=>scope.setItem(STORE_KEY,bRaw)).toThrow()
    expect(s.getItem(STORE_KEY)).toBe(raw)
    expect(JSON.parse(scope.getItem(CLOUD_KEY))).toMatchObject({roomKey:'',offline:true})
    expect(()=>scope.key(CLOUD_KEY)).toThrow()
    expect(()=>scope.getItem('easy-pro-partner-auth-v1')).toThrow()
    expect(()=>scope.getItem('easy-pro-partner-drafts-v1')).toThrow()
    const second=setup(b,s).scope
    expect(second.getItem(STORE_KEY)).toBeNull()
    second.setItem(STORE_KEY,bRaw)
    expect(scope.getItem(STORE_KEY)).toBe(aRaw)
    // Even a valid but mis-scoped document already on disk must not reach training readers.
    s.setItem(scope.key(STORE_KEY),bRaw)
    expect(()=>scope.getItem(STORE_KEY)).toThrow()
    s.setItem(scope.key(STORE_KEY),aRaw)
    expect(()=>scope.setItem(DEVICE_KEY,JSON.stringify({subs:{[other]:{today:'equipment'}}}))).toThrow()
    switchTo(b)
    expect(()=>scope.getItem(STORE_KEY)).toThrow()
    expect(()=>scope.setItem(STORE_KEY,'stale')).toThrow()
    switchTo(a)
    setCloud({roomKey:'personal-or-shared-unknown'})
    expect(()=>scope.setItem(STORE_KEY,'unsafe')).toThrow()
    setCloud(off);scope.freeze()
    expect(()=>scope.getItem(STORE_KEY)).toThrow()
    expect(second.getItem(STORE_KEY)).toBe(bRaw)
  })
  it('owner backup cannot include another owner, credentials or drafts; restore requires explicit consent, same identity, durable pause before write',()=>{
    const a=identity(A,alias),doc=source(),projected=api.planOwnedDocument({identity:a,document:doc,binding:binding(a,doc).binding}).document
    const {scope,s}=setup(a)
    scope.setItem(STORE_KEY,JSON.stringify(projected))
    scope.setItem(api.ACCOUNT_DRAFT_KEY,JSON.stringify({draft:'own private'}))
    const backup=api.exportAccountBackup({scope})
    expect(backup).not.toContain('own private')
    expect(backup).not.toContain('exact-legacy-b')
    const second=setup(a),target=second.scope
    const original=second.s.setItem,observed=[]
    second.s.setItem=(k,v)=>{if(k===target.key(STORE_KEY))observed.push(JSON.parse(target.getItem(DEVICE_KEY)).accountSyncPaused);original(k,v)}
    expect(()=>api.restoreAccountBackup({scope:target,text:backup,consent:false,expectedRaw:null})).toThrow()
    expect(api.restoreAccountBackup({scope:target,text:backup,consent:true,expectedRaw:null})).toBe(true)
    expect(observed).toEqual([true])
    expect(JSON.parse(target.getItem(STORE_KEY))).toEqual(projected)
    expect(target.getItem(api.ACCOUNT_DRAFT_KEY)).toBeNull()
    expect(()=>api.restoreAccountBackup({scope:target,text:backup,consent:true,expectedRaw:target.getItem(STORE_KEY)})).toThrow()
    expect(()=>api.restoreAccountBackup({scope:setup(identity(B,other)).scope,text:backup,consent:true,expectedRaw:null})).toThrow()
  })
  it('failed durable pause aborts without replacing scoped document or legacy bytes; no pending/credentials transplanted',()=>{
    const a=identity(A,alias),doc=source(),projected=api.planOwnedDocument({identity:a,document:doc,binding:binding(a,doc).binding}).document
    const src=setup(a).scope;src.setItem(STORE_KEY,JSON.stringify(projected))
    const backup=api.exportAccountBackup({scope:src})
    const {scope,s}=setup(a,memory({[STORE_KEY]:'legacy-unmodified'}))
    const put=s.setItem;s.setItem=(k,v)=>{if(k===scope.key(DEVICE_KEY))throw Error('quota');put(k,v)}
    expect(()=>api.restoreAccountBackup({scope,text:backup,consent:true,expectedRaw:null})).toThrow()
    expect(scope.getItem(STORE_KEY)).toBeNull();expect(s.getItem(STORE_KEY)).toBe('legacy-unmodified')
    const tampered=JSON.stringify({...JSON.parse(backup),document:{...projected,sets:[...projected.sets,{id:'bad',profileId:other}]}})
    expect(()=>api.restoreAccountBackup({scope:setup(a).scope,text:tampered,consent:true,expectedRaw:null})).toThrow()
  })
})

describe('verified-account initialization and virtual old-cloud fence',()=>{
  it('virtual legacy cloud is always disconnected; readback supports existing StoreProvider without writing credentials',()=>{
    const raw='old-shared-room original'
    const {scope,s}=setup(identity(A,alias),memory({[CLOUD_KEY]:raw}))
    const initial=JSON.parse(scope.getItem(CLOUD_KEY))
    expect(initial).toMatchObject({roomKey:'',offline:true})
    const updated=JSON.stringify({...initial,stamps:{test:'synthetic'},endpoint:'https://synthetic.invalid',anonKey:'transient'})
    scope.setItem(CLOUD_KEY,updated)
    expect(scope.getItem(CLOUD_KEY)).toBe(updated)
    expect(s.getItem(CLOUD_KEY)).toBe(raw)
    expect([...s.m.keys()].filter(k=>k.includes(CLOUD_KEY))).toEqual([CLOUD_KEY])
    expect(()=>scope.setItem(CLOUD_KEY,JSON.stringify({...initial,roomKey:'unsafe',offline:true}))).toThrow()
    expect(()=>scope.setItem(CLOUD_KEY,JSON.stringify({...initial,offline:false}))).toThrow()
    scope.removeItem(CLOUD_KEY)
    expect(JSON.parse(scope.getItem(CLOUD_KEY))).toMatchObject({roomKey:'',offline:true})
  })
  it('initializes exact verified alias or owner UUID, never random id or default name mapping; existing data is not overwritten',()=>{
    for(const [id,expected] of [[identity(A,alias),alias],[identity(B,null),B]]){
      const {scope}=setup(id)
      const created=api.initVerifiedAccountDocument(scope,'同名')
      expect(created.created).toBe(true)
      expect(created.document.profiles).toEqual([{id:expected,name:'同名'}])
      expect(created.document.plans.every(x=>x.profileId===expected)).toBe(true)
      const prior=scope.getItem(STORE_KEY)
      expect(api.initVerifiedAccountDocument(scope,'另一个名字').created).toBe(false)
      expect(scope.getItem(STORE_KEY)).toBe(prior)
    }
  })
  it('does not initialize over a prior account snapshot if main is absent',()=>{
    const {scope}=setup()
    const old=JSON.stringify({...emptyDocument(),profiles:[{id:alias,name:'旧数据'}],sets:[{id:'old',profileId:alias}]})
    scope.setItem(BACKUP_KEY,old)
    expect(api.initVerifiedAccountDocument(scope,'同名').created).toBe(false)
    expect(scope.getItem(STORE_KEY)).toBeNull()
    expect(scope.getItem(BACKUP_KEY)).toBe(old)
  })
})

it.each([null,'empty-main'])('restore refuses a prior backup even with %s before changing any key',main=>{
  const a=identity(A,alias), empty={...emptyDocument(),profiles:[{id:alias,name:'本人'}]}
  const newer={...empty,sets:[{id:'new',profileId:alias}]}
  const sourceScope=setup(a).scope
  sourceScope.setItem(STORE_KEY,JSON.stringify(newer))
  const file=api.exportAccountBackup({scope:sourceScope})
  const target=setup(a).scope
  const mainRaw=main===null?null:JSON.stringify(empty)
  if(mainRaw!==null)target.setItem(STORE_KEY,mainRaw)
  const oldRaw=JSON.stringify({...empty,sets:[{id:'prior',profileId:alias}]})
  target.setItem(BACKUP_KEY,oldRaw)
  expect(()=>api.restoreAccountBackup({scope:target,text:file,consent:true,expectedRaw:mainRaw})).toThrow()
  expect(target.getItem(STORE_KEY)).toBe(mainRaw)
  expect(target.getItem(BACKUP_KEY)).toBe(oldRaw)
  expect(target.getItem(DEVICE_KEY)).toBeNull()
})

it('restore never overwrites a seemingly empty main which still represents pending local edits',()=>{
  const a=identity(A,alias), empty={...emptyDocument(),profiles:[{id:alias,name:'本人'}]}
  const sourceScope=setup(a).scope
  sourceScope.setItem(STORE_KEY,JSON.stringify({...empty,sets:[{id:'new',profileId:alias}]}))
  const file=api.exportAccountBackup({scope:sourceScope})
  const target=setup(a).scope
  const raw=JSON.stringify({...empty,_syncPending:{'set:unreviewed':true}})
  target.setItem(STORE_KEY,raw)
  expect(()=>api.restoreAccountBackup({scope:target,text:file,consent:true,expectedRaw:raw})).toThrow()
  expect(target.getItem(STORE_KEY)).toBe(raw)
  expect(target.getItem(DEVICE_KEY)).toBeNull()
})

describe('same verified account snapshot recovery',()=>{
  it('copies exact validated backup bytes to a missing main only after durable pause; leaves all prior sources untouched',()=>{
    const {scope,s}=setup()
    const old={...emptyDocument(),profiles:[{id:alias,name:'本机'}],sets:[{id:'old',profileId:alias,weight:17.25}],_syncPending:{'set:old':true}}
    const raw=JSON.stringify(old,null,2)+'\n'
    scope.setItem(BACKUP_KEY,raw)
    scope.setItem(ACCOUNT_SYNC_KEY_FOR_TEST(),JSON.stringify({oldCursor:'evidence'}))
    scope.setItem(api.ACCOUNT_DRAFT_KEY,JSON.stringify({privateDraft:'original'}))
    s.setItem('easy-pro-v2-account-session-v1','auth-stays-separate')
    const put=s.setItem,observed=[]
    s.setItem=(k,v)=>{if(k===scope.key(STORE_KEY))observed.push(JSON.parse(scope.getItem(DEVICE_KEY)));put(k,v)}
    expect(api.recoverVerifiedAccountSnapshot(scope,{consent:true,expectedBackupRaw:raw})).toBe(true)
    expect(observed).toEqual([expect.objectContaining({accountSyncPaused:true,partnerInboxPaused:true})])
    expect(scope.getItem(STORE_KEY)).toBe(raw)
    expect(scope.getItem(BACKUP_KEY)).toBe(raw)
    expect(scope.getItem(ACCOUNT_SYNC_KEY_FOR_TEST())).toBe('{"oldCursor":"evidence"}')
    expect(scope.getItem(api.ACCOUNT_DRAFT_KEY)).toBe('{"privateDraft":"original"}')
    expect(s.getItem('easy-pro-v2-account-session-v1')).toBe('auth-stays-separate')
  })
  it('rejects missing consent, stale preview, foreign owner and existing main; leaves all keys unchanged',()=>{
    const {scope,s}=setup()
    const raw=JSON.stringify({...emptyDocument(),profiles:[{id:alias,name:'旧档'}],sets:[{id:'old',profileId:alias}]})
    scope.setItem(BACKUP_KEY,raw)
    expect(()=>api.recoverVerifiedAccountSnapshot(scope,{consent:false,expectedBackupRaw:raw})).toThrow()
    expect(()=>api.recoverVerifiedAccountSnapshot(scope,{consent:true,expectedBackupRaw:'stale'})).toThrow()
    const foreign=JSON.stringify({...emptyDocument(),profiles:[{id:other,name:'别人的'}]})
    s.setItem(scope.key(BACKUP_KEY),foreign)
    expect(()=>api.recoverVerifiedAccountSnapshot(scope,{consent:true,expectedBackupRaw:foreign})).toThrow()
    s.setItem(scope.key(BACKUP_KEY),raw)
    scope.setItem(STORE_KEY,JSON.stringify({...emptyDocument(),profiles:[{id:alias,name:'现有'}]}))
    const main=scope.getItem(STORE_KEY)
    expect(()=>api.recoverVerifiedAccountSnapshot(scope,{consent:true,expectedBackupRaw:raw})).toThrow()
    expect(scope.getItem(STORE_KEY)).toBe(main);expect(scope.getItem(BACKUP_KEY)).toBe(raw)
    expect(scope.getItem(DEVICE_KEY)).toBeNull()
  })
  it('a failed pause or a backup changing just after pause prevents writing main',()=>{
    const {scope,s}=setup(),raw=JSON.stringify({...emptyDocument(),profiles:[{id:alias,name:'旧档'}]})
    scope.setItem(BACKUP_KEY,raw)
    const put=s.setItem
    s.setItem=(k,v)=>{if(k===scope.key(DEVICE_KEY))throw Error('quota');put(k,v)}
    expect(()=>api.recoverVerifiedAccountSnapshot(scope,{consent:true,expectedBackupRaw:raw})).toThrow()
    expect(scope.getItem(STORE_KEY)).toBeNull();expect(scope.getItem(BACKUP_KEY)).toBe(raw)
    const newer=JSON.stringify({...JSON.parse(raw),sets:[{id:'new',profileId:alias}]})
    s.setItem=(k,v)=>{put(k,v);if(k===scope.key(DEVICE_KEY))put(scope.key(BACKUP_KEY),newer)}
    expect(()=>api.recoverVerifiedAccountSnapshot(scope,{consent:true,expectedBackupRaw:raw})).toThrow()
    expect(scope.getItem(STORE_KEY)).toBeNull();expect(scope.getItem(BACKUP_KEY)).toBe(newer)
    expect(JSON.parse(scope.getItem(DEVICE_KEY)).accountSyncPaused).toBe(true)
  })
})
function ACCOUNT_SYNC_KEY_FOR_TEST(){return api.ACCOUNT_SYNC_KEY}
