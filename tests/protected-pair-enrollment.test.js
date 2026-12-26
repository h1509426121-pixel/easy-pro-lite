import { describe, expect, it, vi } from 'vitest'
import { enrollProtectedPair, protectedPairEnrollmentAvailable } from '../src/core/protectedPairEnrollment.js'
import { PROTECTED_PAIR_CONFIG_KEY, readProtectedPairConfig } from '../src/core/protectedPairConfig.js'
import { ACCOUNT_PARTNER_SESSION_KEY as SESSION, ACCOUNT_PARTNER_LEASE_KEY as LEASE } from '../src/core/accountPartnerV2.js'
import { STORE_KEY } from '../src/core/store.js'
import { CLOUD_KEY } from '../src/core/cloudSync.js'
import { newDeviceDocument } from '../src/core/schema.js'
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222'
const endpoint='https://imamiqvdqyhhxbzabnao.supabase.co',roomKey='synthetic-pair-room'
const cloud=JSON.stringify({roomKey,endpoint,anonKey:'fixture',cursor:17,offline:false})
const original=JSON.stringify(newDeviceDocument())
const auth=(ownerId,lease='synthetic-lease')=>JSON.stringify({tenant:endpoint,user_id:ownerId,access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_at:Math.floor(Date.now()/1000)+3600,lease,must_change_password:false})
const marker=ownerId=>JSON.stringify({format:'easy-pro-v3-protected-pair',ownerId,roomKey,endpoint})
function fixture(){
  const data=new Map([[STORE_KEY,original],[CLOUD_KEY,cloud]]),writes=[]
  const actual={getItem:k=>data.get(k)??null,setItem(k,v){writes.push(k);data.set(k,v)},removeItem(k){writes.push(k);data.delete(k)}}
  const opts={owner:A,identity:A,duringPull:null,deny:false}
  let temp
  const logout=vi.fn(async()=>{temp.removeItem(SESSION);return {remoteRevoked:true}})
  const login=vi.fn(async()=>{temp.setItem(LEASE,'synthetic-lease');temp.setItem(SESSION,auth(opts.owner));return {user_id:opts.owner,active:true,must_change_password:false}})
  const pairPull=vi.fn(async(key,cursor,owner)=>{opts.duringPull?.();if(opts.deny)throw Error('not a member');return []})
  const apiFactory=vi.fn(({storage})=>{temp=storage;return {login,pairPull,localIdentity:()=>opts.identity,logout}})
  return {data,writes,actual,opts,logout,login,pairPull,apiFactory,run(overrides={}){return enrollProtectedPair({storage:actual,apiFactory,account:'12345678901',password:'synthetic-password',consent:true,enabled:true,...overrides})}}
}
describe('protected pair enrollment',()=>{
  it('verified own member writes marker first then lease/session, preserves document and exact old route, pulls only current cursor', async()=>{
    const f=fixture();f.opts.duringPull=()=>{expect(f.data.has(SESSION)).toBe(false);expect(f.data.has(LEASE)).toBe(false);expect(f.data.has(PROTECTED_PAIR_CONFIG_KEY)).toBe(false)}
    expect(await f.run()).toEqual({status:'ready',ownerId:A})
    expect(f.writes).toEqual([PROTECTED_PAIR_CONFIG_KEY,LEASE,SESSION])
    expect(f.data.get(STORE_KEY)).toBe(original);expect(f.data.get(CLOUD_KEY)).toBe(cloud)
    expect(f.pairPull).toHaveBeenCalledWith(roomKey,17,A)
    expect(readProtectedPairConfig(f.actual).status).toBe('ready')
    expect(f.logout).not.toHaveBeenCalled()
  })
  it.each([{enabled:false},{consent:false},{account:'何'}])('requires candidate flag, explicit consent and actual account identifier %j',async input=>{
    const f=fixture();await expect(f.run(input)).rejects.toThrow();expect(f.apiFactory).not.toHaveBeenCalled();expect(f.writes).toEqual([])
  })
  it('unauthorized member or mismatched owner does not persist any real credentials/marker',async()=>{
    for(const denied of [true,false]){const f=fixture();f.opts.deny=denied;if(!denied)f.opts.identity=B
      await expect(f.run()).rejects.toThrow();expect(f.writes).toEqual([]);expect(f.logout).toHaveBeenCalledTimes(1)}
  })
  it.each([STORE_KEY,CLOUD_KEY])('source mutation during membership verification aborts before marker: %s',async key=>{
    const f=fixture();f.opts.duringPull=()=>f.data.set(key,'changed source bytes')
    await expect(f.run()).rejects.toThrow();expect(f.writes).toEqual([]);expect(f.logout).toHaveBeenCalledTimes(1)
  })
  it('existing foreign session is never overwritten (fails before login)',async()=>{
    const f=fixture();f.data.set(SESSION,auth(B));f.data.set(LEASE,'synthetic-lease')
    await expect(f.run()).rejects.toThrow();expect(f.apiFactory).not.toHaveBeenCalled();expect(f.writes).toEqual([])
  })
  it('marker write failure never transfers session to the physical storage',async()=>{
    const f=fixture();const orig=f.actual.setItem;f.actual.setItem=(k,v)=>{if(k===PROTECTED_PAIR_CONFIG_KEY)throw Error('disk');orig(k,v)}
    await expect(f.run()).rejects.toThrow();expect(f.data.has(SESSION)).toBe(false);expect(f.data.has(LEASE)).toBe(false);expect(f.logout).toHaveBeenCalledTimes(1)
  })
  it('session transfer failure keeps marker selected, never restores public route, and revokes transient session',async()=>{
    const f=fixture();const orig=f.actual.setItem;f.actual.setItem=(k,v)=>{if(k===SESSION)throw Error('disk');orig(k,v)}
    await expect(f.run()).rejects.toMatchObject({code:'ENROLLMENT_BLOCKED'})
    expect(f.data.get(PROTECTED_PAIR_CONFIG_KEY)).toBe(marker(A));expect(f.data.get(STORE_KEY)).toBe(original)
    expect(f.data.has(SESSION)).toBe(false);expect(f.data.has(LEASE)).toBe(false);expect(f.logout).toHaveBeenCalledTimes(1)
    expect(readProtectedPairConfig(f.actual).status).toBe('ready')
  })
  it('retry with existing verified marker only accepts original owner and requires another membership proof',async()=>{
    const f=fixture();f.data.set(PROTECTED_PAIR_CONFIG_KEY,marker(A));f.opts.identity=B;f.opts.owner=B
    await expect(f.run()).rejects.toThrow();expect(f.data.get(PROTECTED_PAIR_CONFIG_KEY)).toBe(marker(A));expect(f.writes).toEqual([])
    f.opts.identity=A;f.opts.owner=A
    await expect(f.run()).resolves.toEqual({status:'ready',ownerId:A})
    expect(f.writes).toEqual([LEASE,SESSION])
  })
  it('interrupted same-owner re-enrollment can re-verify without old lease; foreign login remains rejected',async()=>{
    const f=fixture();const old=auth(A,'old-lease')
    f.data.set(PROTECTED_PAIR_CONFIG_KEY,marker(A));f.data.set(SESSION,old);f.data.set(LEASE,'old-lease')
    const write=f.actual.setItem
    f.actual.setItem=(k,v)=>{if(k===SESSION)throw Error('disk');write(k,v)}
    await expect(f.run()).rejects.toMatchObject({code:'ENROLLMENT_BLOCKED'})
    expect(f.data.get(PROTECTED_PAIR_CONFIG_KEY)).toBe(marker(A));expect(f.data.get(SESSION)).toBe(old)
    expect(f.data.get(LEASE)).toBeUndefined();expect(f.data.get(STORE_KEY)).toBe(original)
    expect(protectedPairEnrollmentAvailable(f.actual,true)).toBe(true)
    f.actual.setItem=write;f.opts.identity=B;f.opts.owner=B
    await expect(f.run()).rejects.toThrow()
    expect(f.data.get(SESSION)).toBe(old);expect(f.data.has(LEASE)).toBe(false)
    f.opts.identity=A;f.opts.owner=A
    await expect(f.run()).resolves.toEqual({status:'ready',ownerId:A})
    expect(f.data.get(LEASE)).toBe('synthetic-lease')
    expect(JSON.parse(f.data.get(SESSION))).toMatchObject({user_id:A,lease:'synthetic-lease'})
    expect(f.data.get(STORE_KEY)).toBe(original);expect(f.data.get(CLOUD_KEY)).toBe(cloud)
  })
  it('foreign or other-tenant stale session alongside protected marker fails before login',async()=>{
    for(const raw of [auth(B,'old-lease'),JSON.stringify({...JSON.parse(auth(A,'old-lease')),tenant:'https://foreign.invalid'})]){
      const f=fixture();f.data.set(PROTECTED_PAIR_CONFIG_KEY,marker(A));f.data.set(SESSION,raw)
      expect(protectedPairEnrollmentAvailable(f.actual,true)).toBe(false)
      await expect(f.run()).rejects.toThrow();expect(f.apiFactory).not.toHaveBeenCalled();expect(f.writes).toEqual([])
    }
  })

})
