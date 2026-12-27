import { describe, expect, it } from 'vitest'
import { cacheVerifiedOfflineOwner, openOfflineOwnerStorage, OFFLINE_OWNER_KEY } from '../src/core/offlineOwnerCache.js'
import { verifiedAccountIdentity, createAccountScopedStorage, ACCOUNT_SCOPE_PREFIX, ACCOUNT_SYNC_KEY, ACCOUNT_DRAFT_KEY, exportAccountBackup } from '../src/core/accountScope.js'
import { ACCOUNT_PARTNER_SESSION_KEY, ACCOUNT_PARTNER_LEASE_KEY } from '../src/core/accountPartnerV2.js'
import { emptyDocument } from '../src/core/schema.js'
import { STORE_KEY, BACKUP_KEY, DEVICE_KEY } from '../src/core/store.js'
import { CLOUD_KEY } from '../src/core/cloudSync.js'
import { openSession } from '../src/state/session.js'

const A='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', B='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb', alias='legacy-a'
const tenant='https://imamiqvdqyhhxbzabnao.supabase.co'
const lease='lite-pr-aaaaaaaa-3333-4aaa-aaaa-aaaaaaaaaaaa'
function memory() {
 const map=new Map()
 return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
}
function doc(id=alias) {return {...emptyDocument(),profiles:[{id,name:'同名'}],sets:[{id:'s1',profileId:id,weight:20,day:'2026-12-26'}]}}
function fixture() {
 const storage=memory(), raw=JSON.stringify({tenant,user_id:A,access_token:'fixture-access',refresh_token:'fixture-refresh',expires_at:1,lease,must_change_password:false})
 storage.setItem(ACCOUNT_PARTNER_SESSION_KEY,raw)
 storage.setItem(ACCOUNT_PARTNER_LEASE_KEY,lease)
 storage.setItem(STORE_KEY,'original-legacy')
 const identity=verifiedAccountIdentity({user_id:A,legacy_profile_id:alias,must_change_password:false,active:true},A)
 const scope=createAccountScopedStorage({identity,storage,getIdentity:()=>identity,getLegacyCloud:()=>({roomKey:''})})
 scope.setItem(STORE_KEY,JSON.stringify(doc()))
 let offline=true
 return {storage,scope,open:()=>openOfflineOwnerStorage({storage,isOffline:()=>offline}),setOffline:v=>offline=v,raw}
}
function verified(f){ cacheVerifiedOfflineOwner({storage:f.storage,scope:f.scope});return f }
describe('previous verified owner on this unlocked device, offline ONLY',()=>{
 it('no marker, forged scope or cached name alone cannot open an account archive',()=>{
   const f=fixture()
   expect(()=>f.open()).toThrow()
   expect(()=>cacheVerifiedOfflineOwner({storage:f.storage,scope:{...f.scope}})).toThrow()
   expect(f.storage.getItem(OFFLINE_OWNER_KEY)).toBeNull()
 })
 it('issues credential-free marker from real verified scope and reopens an expired but same-device offline cache',()=>{
   const f=verified(fixture()), marker=f.storage.getItem(OFFLINE_OWNER_KEY)
   expect(marker).not.toContain('fixture-access');expect(marker).not.toContain('fixture-refresh')
   const cache=f.open()
   expect(cache.active).toBe(true)
   expect(cache.ownerId).toBe(A)
   expect(cache.profileId).toBe(alias)
   expect(cache.remoteAuthorized).toBe(false)
   expect(cache.getItem(STORE_KEY)).toBe(f.scope.getItem(STORE_KEY))
   expect(()=>exportAccountBackup({scope:cache})).toThrow()
   const data=openSession(cache).document
   data.sets.push({id:'s2',profileId:alias,weight:22,day:'2026-12-26'})
   cache.setItem(STORE_KEY,JSON.stringify(data))
   expect(JSON.parse(f.scope.getItem(STORE_KEY)).sets).toHaveLength(2)
   expect(f.storage.getItem(STORE_KEY)).toBe('original-legacy')
 })
 it('never exposes account/legacy/draft/partner transport or a cloud room',()=>{
   const f=verified(fixture()), cache=f.open()
   for(const k of [ACCOUNT_PARTNER_SESSION_KEY,ACCOUNT_PARTNER_LEASE_KEY,ACCOUNT_SYNC_KEY,ACCOUNT_DRAFT_KEY,OFFLINE_OWNER_KEY,ACCOUNT_SCOPE_PREFIX+B+':'+STORE_KEY]){
     expect(()=>cache.getItem(k)).toThrow()
     expect(()=>cache.setItem(k,'x')).toThrow()
   }
   expect(JSON.parse(cache.getItem(CLOUD_KEY))).toMatchObject({offline:true,roomKey:''})
   expect(()=>cache.setItem(CLOUD_KEY,JSON.stringify({offline:false,roomKey:'old'}))).toThrow()
   expect(()=>cache.setItem(CLOUD_KEY,JSON.stringify({offline:true,roomKey:'',anonKey:'credential'}))).toThrow()
 })
 it.each(['lease','session','cloud','marker'])('stale %s freezes old adapter, even when original state returns',what=>{
   const f=verified(fixture()),cache=f.open(),marker=f.storage.getItem(OFFLINE_OWNER_KEY)
   if(what==='lease')f.storage.setItem(ACCOUNT_PARTNER_LEASE_KEY,'other')
   if(what==='session')f.storage.setItem(ACCOUNT_PARTNER_SESSION_KEY,'{}')
   if(what==='cloud')f.storage.setItem(CLOUD_KEY,'{"roomKey":"unexpected"}')
    if(what==='marker')f.storage.removeItem(OFFLINE_OWNER_KEY)
   expect(cache.active).toBe(false)
   f.storage.setItem(ACCOUNT_PARTNER_LEASE_KEY,lease);f.storage.setItem(ACCOUNT_PARTNER_SESSION_KEY,f.raw)
   f.storage.removeItem(CLOUD_KEY);f.storage.setItem(OFFLINE_OWNER_KEY,marker);f.setOffline(true)
   expect(()=>cache.getItem(STORE_KEY)).toThrow()
   expect(()=>cache.setItem(STORE_KEY,JSON.stringify(doc()))).toThrow()
 })
 it('wrong owner, copied marker, same display name and corrupt room never enter offline state',()=>{
   const f=verified(fixture()),m=JSON.parse(f.storage.getItem(OFFLINE_OWNER_KEY))
   f.storage.setItem(OFFLINE_OWNER_KEY,JSON.stringify({...m,ownerId:B}))
   expect(()=>f.open()).toThrow()
   f.storage.setItem(OFFLINE_OWNER_KEY,JSON.stringify(m))
   f.storage.setItem(ACCOUNT_PARTNER_SESSION_KEY,JSON.stringify({...JSON.parse(f.raw),user_id:B}))
   expect(()=>f.open()).toThrow()
   f.storage.setItem(ACCOUNT_PARTNER_SESSION_KEY,f.raw)
   f.storage.setItem(CLOUD_KEY,'bad')
   expect(()=>f.open()).toThrow()
 })
 it('rejects foreign/malformed primary, snapshot, nested evidence and credential-shaped metadata',()=>{
   const f=verified(fixture()), cache=f.open()
   for(const d of [doc('other'),{...doc(),correctionBackups:[{nested:{profileId:'other'}}]},{...doc(),sets:[{id:'x',profileId:alias,password:'x'}]},{...doc(),unknown:true},{...doc(),sets:undefined}]){
     expect(()=>cache.setItem(STORE_KEY,JSON.stringify(d))).toThrow()
     expect(()=>cache.setItem(BACKUP_KEY,JSON.stringify(d))).toThrow()
   }
   expect(()=>cache.setItem(DEVICE_KEY,JSON.stringify({lastProfileId:'other'}))).toThrow()
   expect(()=>cache.setItem(DEVICE_KEY,JSON.stringify({subs:{other:{}}}))).toThrow()
   f.storage.setItem(ACCOUNT_SCOPE_PREFIX+A+':'+STORE_KEY,JSON.stringify(doc('other')))
   expect(()=>cache.getItem(STORE_KEY)).toThrow()
   expect(()=>f.open()).toThrow()
 })
 it('never starts with absent, corrupt or foreign archive or writes a marker with wrong session',()=>{
   const f=verified(fixture()), key=ACCOUNT_SCOPE_PREFIX+A+':'+STORE_KEY
   f.storage.removeItem(key);expect(()=>f.open()).toThrow()
   f.storage.setItem(key,'broken');expect(()=>f.open()).toThrow()
   f.storage.setItem(key,JSON.stringify(doc()));f.storage.setItem(ACCOUNT_PARTNER_SESSION_KEY,JSON.stringify({...JSON.parse(f.raw),user_id:B}))
   expect(()=>cacheVerifiedOfflineOwner({storage:f.storage,scope:f.scope})).toThrow()
 })
 it('fails closed on storage write failure and read-back truncation',()=>{
   const f=verified(fixture()), cache=f.open(), write=f.storage.setItem
   f.storage.setItem=(k,v)=>write(k,v.slice(0,5))
   expect(()=>cache.setItem(DEVICE_KEY,'{"theme":"dark"}')).toThrow()
   expect(cache.active).toBe(false)
 })
 it('network returning does not interrupt unsaved local work or allow remote access before explicit handoff',()=>{
   const f=verified(fixture()),cache=f.open()
   f.setOffline(false)
   expect(cache.active).toBe(true)
   expect(()=>cache.getItem(ACCOUNT_DRAFT_KEY)).toThrow()
   const d=JSON.parse(cache.getItem(STORE_KEY))
   d.sets.push({id:'continued',profileId:alias,weight:24,day:'2026-12-26'})
   cache.setItem(STORE_KEY,JSON.stringify(d))
   expect(JSON.parse(f.scope.getItem(STORE_KEY)).sets).toHaveLength(2)
   expect(()=>f.open()).toThrow()
   cache.freeze()
   expect(()=>cache.setItem(STORE_KEY,JSON.stringify(d))).toThrow()
 })
 it('explicit freeze and online condition prohibit stale cache callbacks',()=>{
   const f=verified(fixture()),cache=f.open()
   cache.freeze()
   expect(()=>cache.getItem(STORE_KEY)).toThrow()
   f.setOffline(false)
   expect(()=>f.open()).toThrow()
 })
})

it('exports only the previously verified owner’s current local document offline, without granting remote authentication',()=>{
 const f=verified(fixture()),cache=f.open()
 const d=JSON.parse(cache.getItem(STORE_KEY))
 d.sets.push({id:'offline-new',profileId:alias,weight:24,day:'2026-12-27'})
 cache.setItem(STORE_KEY,JSON.stringify(d))
 const text=cache.exportBackup(), file=JSON.parse(text)
 expect(file.ownerId).toBe(A);expect(file.profileId).toBe(alias)
 expect(file.document.sets).toEqual(d.sets)
 expect(text).not.toContain('fixture-access')
 expect(text).not.toContain('fixture-refresh')
 expect(cache.remoteAuthorized).toBe(false)
 expect(()=>exportAccountBackup({scope:cache})).toThrow()
 f.storage.setItem(ACCOUNT_PARTNER_LEASE_KEY,'other')
 expect(()=>cache.exportBackup()).toThrow()
})
