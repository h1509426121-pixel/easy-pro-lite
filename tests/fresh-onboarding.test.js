import { describe, expect, it, vi } from 'vitest'
import { GUEST_ORIGIN_KEY, previewFreshBackup, restoreFreshBackup, isFreshInstall, persistFreshProfile, nicknameError } from '../src/core/freshOnboarding.js'
import { BACKUP_KEY, CORRUPT_KEY, DEVICE_KEY, STORE_KEY } from '../src/core/store.js'
import { CLOUD_KEY } from '../src/core/cloudSync.js'
import { ACCOUNT_PARTNER_SESSION_KEY, ACCOUNT_PARTNER_LEASE_KEY } from '../src/core/accountPartnerV2.js'
import { ACCOUNT_BINDINGS_KEY, ACCOUNT_SCOPE_PREFIX } from '../src/core/accountScope.js'
import { openSession } from '../src/state/session.js'
import { newDeviceDocument } from '../src/core/schema.js'
const fixture = entries => {
  const map = new Map(Object.entries(entries || {}))
  const writes = []
  return {
    map, writes,
    getItem: k => map.get(k) ?? null,
    setItem: (k,v) => { writes.push(k); map.set(k,v) },
    removeItem: k => map.delete(k),
    listKeys: () => Array.from(map.keys()),
  }
}

describe('fresh onboarding under the writer gate', () => {
  it('does not write anything until a nickname is confirmed', () => {
    const s = fixture({ unrelated: 'value' })
    expect(isFreshInstall(s,s.listKeys)).toBe(true)
    expect(s.writes).toEqual([])
  })
  it.each([STORE_KEY, BACKUP_KEY, DEVICE_KEY, CLOUD_KEY, CORRUPT_KEY, CORRUPT_KEY+'.2', ACCOUNT_PARTNER_SESSION_KEY, ACCOUNT_PARTNER_LEASE_KEY, ACCOUNT_BINDINGS_KEY, ACCOUNT_SCOPE_PREFIX+'id:'+STORE_KEY])('bypasses all previous or corrupt installs: %s', key => {
    const s = fixture({[key]: ''})
    expect(isFreshInstall(s,s.listKeys)).toBe(false)
    expect(() => persistFreshProfile(s,'小友',s.listKeys)).toThrow()
    expect(s.map.get(key)).toBe('')
    expect(s.writes).toEqual([])
  })
  it.each(['','  ','\u200B','a\n','a\u0000b','a\u202eb','长'.repeat(25)])('rejects invalid nicknames without writing: %s', name => {
    const s = fixture()
    expect(nicknameError(name)).not.toBe('')
    expect(() => persistFreshProfile(s,name,s.listKeys)).toThrow()
    expect(s.writes).toEqual([])
  })
  it('persists exactly one profile with the entered display name, default plan ownership, stable ID and no credentials', () => {
    const s = fixture()
    const d = persistFreshProfile(s,'  小王 🏋️  ',s.listKeys)
    expect(d.profiles).toEqual([{id:expect.any(String),name:'小王 🏋️',gymMode:'generic',planSetupEligible:true}])
    expect(d.plans.every(p=>p.profileId===d.profiles[0].id)).toBe(true)
    expect(d.plans[0].source).toBe('blank')
    expect(Object.values(d.plans[0].days).every(day=>day.moves.length===0)).toBe(true)
    expect(s.writes).toEqual([STORE_KEY,GUEST_ORIGIN_KEY])
    expect(JSON.parse(s.getItem(GUEST_ORIGIN_KEY))).toEqual({format:'easy-pro-lite-v3-never-shared',profileId:d.profiles[0].id})
    const reopened=openSession(s)
    expect(reopened.document.profiles).toEqual(d.profiles)
    expect(reopened.profileId).toBe(d.profiles[0].id)
    expect(isFreshInstall(s,s.listKeys)).toBe(false)
  })
  it('Android WebView without randomUUID still creates a bindable UUID profile',()=>{
    vi.stubGlobal('crypto',{getRandomValues:bytes=>{bytes.fill(7);return bytes}})
    try{const s=fixture();const d=persistFreshProfile(s,'朋友',s.listKeys);expect(d.profiles[0].id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);expect(d.plans[0].profileId).toBe(d.profiles[0].id)}
    finally{vi.unstubAllGlobals()}
  })
  it('same nickname on different devices never creates the same identity', () => {
    const a=fixture(),b=fixture()
    expect(persistFreshProfile(a,'何',a.listKeys).profiles[0].id).not.toBe(persistFreshProfile(b,'何',b.listKeys).profiles[0].id)
  })
  it('never turns existing 我 into a freshman or changes He/Yu records', () => {
    const old=newDeviceDocument()
    old.profiles.push({id:'yu',name:'玉'})
    old.sets.push({id:'set',profileId:'yu',weight:8})
    const raw=JSON.stringify(old)
    const s=fixture({[STORE_KEY]:raw,[BACKUP_KEY]:raw,[CLOUD_KEY]:'{"roomKey":"legacy"}'})
    expect(isFreshInstall(s,s.listKeys)).toBe(false)
    expect(()=>persistFreshProfile(s,'新名',s.listKeys)).toThrow()
    expect(s.map.get(STORE_KEY)).toBe(raw)
    expect(s.writes).toEqual([])
  })
  it('preserves a real older-APK zero-record default archive instead of guessing it is a first install', () => {
    const s=fixture()
    const old=openSession(s).document
    expect(old.profiles).toHaveLength(1)
    expect(old.profiles[0].name).toBe('我')
    expect(old.sets).toHaveLength(0)
    expect(old.plans[0].source).toBe('balanced')
    const primary=s.getItem(STORE_KEY), snapshot=s.getItem(BACKUP_KEY)
    const before=s.writes.length
    expect(isFreshInstall(s,s.listKeys)).toBe(false)
    expect(()=>persistFreshProfile(s,'朋友',s.listKeys)).toThrow()
    expect(s.getItem(STORE_KEY)).toBe(primary)
    expect(s.getItem(BACKUP_KEY)).toBe(snapshot)
    expect(s.writes.length).toBe(before)
  })
  it('reports an unsuccessful write, leaves empty storage and can retry', () => {
    const s=fixture()
    const write=s.setItem
    s.setItem=()=>{throw new Error('space')}
    expect(()=>persistFreshProfile(s,'小明',s.listKeys)).toThrow()
    expect(isFreshInstall(s,s.listKeys)).toBe(true)
    s.setItem=write
    expect(persistFreshProfile(s,'小明',s.listKeys).profiles[0].name).toBe('小明')
  })
  it('does not silently accept a truncated write; cleans up only its own failed initial record', () => {
    const s=fixture()
    s.setItem=(k,v)=>s.map.set(k,v.slice(0,3))
    expect(()=>persistFreshProfile(s,'小明',s.listKeys)).toThrow()
    expect(s.getItem(STORE_KEY)).toBeNull()
  })
  it('guest provenance failure leaves a healthy local document but cannot authorize adoption', () => {
    const s=fixture(),write=s.setItem
    s.setItem=(k,v)=>{if(k===GUEST_ORIGIN_KEY)throw new Error('space');write(k,v)}
    const d=persistFreshProfile(s,'小明',s.listKeys)
    expect(d.profiles[0].name).toBe('小明')
    expect(s.getItem(GUEST_ORIGIN_KEY)).toBeNull()
    expect(openSession(s).document.profiles).toEqual(d.profiles)
    expect(isFreshInstall(s,s.listKeys)).toBe(false)
  })
  it('guest marker truncation is removed without removing a valid primary document', () => {
    const s=fixture(),write=s.setItem
    s.setItem=(k,v)=>write(k,k===GUEST_ORIGIN_KEY?v.slice(0,8):v)
    const d=persistFreshProfile(s,'小明',s.listKeys)
    expect(s.getItem(GUEST_ORIGIN_KEY)).toBeNull()
    expect(JSON.parse(s.getItem(STORE_KEY))).toEqual(d)
  })
  it('read errors are not treated as proof of fresh install', () => {
    const s=fixture()
    s.getItem=()=>{throw new Error('denied')}
    expect(()=>isFreshInstall(s,s.listKeys)).toThrow()
    expect(()=>persistFreshProfile(s,'小明',s.listKeys)).toThrow()
    expect(s.writes).toEqual([])
  })
})

describe('optional first-launch local restore, without creating a placeholder profile', () => {
  const old = newDeviceDocument()
  old.profiles[0].name = '恢复的人'
  old.sets.push({id:'preserved-set',profileId:old.profiles[0].id,weight:42,day:'2026-12-26'})
  const raw=JSON.stringify(old)
  it('previews counts without writing; explicit restore preserves existing IDs and data without marking guest provenance or joining a room', () => {
    const s=fixture()
    const preview=previewFreshBackup(raw)
    expect(preview.profiles).toMatchObject([{id:old.profiles[0].id,name:'恢复的人',sets:1}])
    expect(s.writes).toEqual([])
    expect(()=>restoreFreshBackup(s,raw,s.listKeys,false)).toThrow()
    expect(s.writes).toEqual([])
    const restored=restoreFreshBackup(s,raw,s.listKeys,true)
    expect(restored.profiles).toEqual(old.profiles)
    expect(restored.sets).toEqual(old.sets)
    expect(s.getItem(GUEST_ORIGIN_KEY)).toBeNull()
    expect(s.getItem(CLOUD_KEY)).toBeNull()
    expect(openSession(s).document.profiles).toEqual(old.profiles)
  })
  it('existing or newly-created state is never overwritten from stale restore UI',()=>{
    const s=fixture({[STORE_KEY]:raw})
    expect(()=>restoreFreshBackup(s,raw,s.listKeys,true)).toThrow()
    expect(s.writes).toEqual([])
    expect(s.getItem(STORE_KEY)).toBe(raw)
  })
  it.each(['broken','{}',JSON.stringify({profiles:[]}),JSON.stringify({format:'easy-pro-lite-account-backup-v2',document:old})])('rejects invalid, empty or credential-bound backups: %s',bad=>{
    const s=fixture()
    expect(()=>previewFreshBackup(bad)).toThrow()
    expect(()=>restoreFreshBackup(s,bad,s.listKeys,true)).toThrow()
    expect(s.writes).toEqual([])
  })
  it('rejects a UTF-8 backup over the file limit before preview or restore, without creating a profile',()=>{
    const s=fixture()
    const large=JSON.stringify({...old,sets:[{...old.sets[0],note:'练'.repeat(7*1024*1024)}]})
    expect(large.length).toBeLessThan(20*1024*1024)
    expect(new TextEncoder().encode(large).length).toBeGreaterThan(20*1024*1024)
    expect(()=>previewFreshBackup(large)).toThrow('请选择不超过 20 MB')
    expect(()=>restoreFreshBackup(s,large,s.listKeys,true)).toThrow('请选择不超过 20 MB')
    expect(s.writes).toEqual([])
  })
  it('snapshot write failure rolls back and allows another restore attempt',()=>{
    const s=fixture(),write=s.setItem
    s.setItem=(k,v)=>{if(k===BACKUP_KEY)throw new Error('space');write(k,v)}
    expect(()=>restoreFreshBackup(s,raw,s.listKeys,true)).toThrow()
    expect(s.getItem(STORE_KEY)).toBeNull()
    expect(s.getItem(BACKUP_KEY)).toBeNull()
    expect(isFreshInstall(s,s.listKeys)).toBe(true)
  })
})
