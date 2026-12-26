import { describe, expect, it, vi } from 'vitest'
import { PROTECTED_PAIR_CONFIG_KEY, readProtectedPairConfig, createProtectedPairTransport } from '../src/core/protectedPairConfig.js'
import { CLOUD_KEY } from '../src/core/cloudSync.js'
import { STORE_KEY } from '../src/core/store.js'
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222'
const endpoint='https://imamiqvdqyhhxbzabnao.supabase.co', room='protected-room-fixture'
const config={format:'easy-pro-v3-protected-pair',ownerId:A,roomKey:room,endpoint}
const cloud={roomKey:room,endpoint,anonKey:'sb_publishable_fixture',offline:false,cursor:0}
const pullUrl=endpoint+'/rest/v1/rpc/easy_lite_pull'
const pushUrl=endpoint+'/rest/v1/rpc/easy_lite_push'
const request=(b)=>({method:'POST', body:JSON.stringify(b)})
function fixture(raw=JSON.stringify(config),old=JSON.stringify(cloud)){
 const data=new Map(), writes=[]
 if(raw!==null)data.set(PROTECTED_PAIR_CONFIG_KEY,raw)
 if(old!==null)data.set(CLOUD_KEY,old)
 data.set(STORE_KEY,'unchanged-original')
 const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>{writes.push(k);data.set(k,v)},removeItem:k=>{writes.push(k);data.delete(k)}}
 let owner=A
 const api={localIdentity:()=>owner,pairPull:vi.fn(async()=>[]),pairPush:vi.fn(async()=>({applied:1,kept:0}))}
 return {data,writes,storage,api,setOwner:id=>owner=id,route:()=>createProtectedPairTransport({storage,api})}
}
describe('protected pair candidate local enrollment marker, never inferred',()=>{
 it('absence is distinct from bad or unknown marker; no writes or inferred enrollment',()=>{
  const f=fixture(null)
  expect(readProtectedPairConfig(f.storage)).toEqual({status:'absent'})
  expect(f.writes).toEqual([])
  expect(()=>f.route()).toThrow()
 })
 it.each(['','null','{}','broken',JSON.stringify({...config,ownerId:'何'}),JSON.stringify({...config,format:'bad'}),JSON.stringify({...config,endpoint:'https://example.invalid'}),JSON.stringify({...config,roomKey:''}),JSON.stringify({...config,extra:true})])('malformed marker blocks remote outright: %s',raw=>{
  const f=fixture(raw)
  expect(readProtectedPairConfig(f.storage).status).toBe('blocked')
  expect(f.writes).toEqual([])
  return expect(f.route().fetch(pullUrl,request({p_room_key:room,p_rev:0}))).rejects.toThrow()
 })
 it.each([null,'broken',JSON.stringify({...cloud,roomKey:'different'}),JSON.stringify({...cloud,endpoint:'https://example.invalid'}),JSON.stringify({...cloud,offline:true}),JSON.stringify({...cloud,anonKey:'sb_secret_fixture'})])('cloud mismatch must not fall back: %s',raw=>{
  const f=fixture(JSON.stringify(config),raw)
  expect(readProtectedPairConfig(f.storage).status).toBe('blocked')
  return expect(f.route().fetch(pullUrl,request({p_room_key:room,p_rev:0}))).rejects.toThrow()
 })
 it('read failure is blocked, not absent',()=>{
  const f=fixture();f.storage.getItem=()=>{throw Error('unavailable')}
  expect(readProtectedPairConfig(f.storage).status).toBe('blocked')
 })
 it('matches explicit room and member, routes only existing protocol to authenticated server methods, no writes',async()=>{
  const f=fixture(),r=f.route()
  expect(readProtectedPairConfig(f.storage)).toMatchObject({status:'ready',config})
  expect(await (await r.fetch(pullUrl,request({p_room_key:room,p_rev:0}))).json()).toEqual([])
  expect(await (await r.fetch(pushUrl,request({p_room_key:room,p_items:[]}))).json()).toEqual({applied:1,kept:0})
  expect(f.api.pairPull).toHaveBeenCalledWith(room,0,A)
  expect(f.api.pairPush).toHaveBeenCalledWith(room,[],A)
  expect(f.writes).toEqual([])
  expect(f.data.get(STORE_KEY)).toBe('unchanged-original')
 })
 it('missing, wrong or revoked account never contacts pair RPC; local data remains unchanged',async()=>{
  const f=fixture(),r=f.route()
  f.setOwner(null);await expect(r.fetch(pullUrl,request({p_room_key:room,p_rev:0}))).rejects.toThrow()
  f.setOwner(B);await expect(r.fetch(pullUrl,request({p_room_key:room,p_rev:0}))).rejects.toThrow()
  expect(f.api.pairPull).not.toHaveBeenCalled()
  expect(f.data.get(STORE_KEY)).toBe('unchanged-original')
 })
 it('cursor/receipt progress may change normally, but changed marker/room freezes an old route',async()=>{
  const f=fixture(),r=f.route()
  f.data.set(CLOUD_KEY,JSON.stringify({...cloud,cursor:10,lastPushAt:'then'}))
  await expect(r.fetch(pullUrl,request({p_room_key:room,p_rev:10}))).resolves.toBeTruthy()
  f.data.delete(PROTECTED_PAIR_CONFIG_KEY)
  await expect(r.fetch(pullUrl,request({p_room_key:room,p_rev:10}))).rejects.toThrow()
  f.data.set(PROTECTED_PAIR_CONFIG_KEY,JSON.stringify(config))
  await expect(r.fetch(pullUrl,request({p_room_key:room,p_rev:10}))).rejects.toThrow()
  expect(f.api.pairPull).toHaveBeenCalledTimes(1)
 })
 it('discard an in-flight response after marker or room change; explicit close only disables transport',async()=>{
  const f=fixture(),r=f.route()
  f.api.pairPull.mockImplementationOnce(async()=>{f.data.set(CLOUD_KEY,JSON.stringify({...cloud,roomKey:'swapped'}));return []})
  await expect(r.fetch(pullUrl,request({p_room_key:room,p_rev:0}))).rejects.toThrow()
  const other=fixture(),second=other.route();second.close()
  await expect(second.fetch(pullUrl,request({p_room_key:room,p_rev:0}))).rejects.toThrow()
  expect(other.writes).toEqual([])
 })
})
