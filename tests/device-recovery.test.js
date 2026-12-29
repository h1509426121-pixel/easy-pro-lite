import {describe,it,expect,vi} from 'vitest'
import * as d from '../src/core/deviceRecovery.js'
import {webcrypto,createHash} from 'node:crypto'
const endpoint='https://imamiqvdqyhhxbzabnao.supabase.co',anonKey='public-fixture'
const config={endpoint,anonKey,roomKey:'',cursor:12,stamps:{old:'evidence'}}
const document={profiles:[{id:'a'},{id:'b'}]}
function fixture(){
 const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}
 const fetchImpl=vi.fn(async (url,opts)=>({ok:true,json:async()=>url.endsWith('_request')?{state:'pending',code:'abcd1234abcd',expires_at:'2099-01-01T00:00:00Z'}:{state:'approved'}}))
 return {storage,data,fetchImpl,run:(overrides={})=>d.checkDeviceRecovery({storage,config,document,cryptoImpl:webcrypto,fetchImpl,enabled:true,expectedRoster:createHash('sha256').update(JSON.stringify(['a','b'])).digest('hex'),...overrides})}
}
describe('device recovery never grants based on local data or public display code',()=>{
 it('first check creates only a proof request; approval must be authenticated by original private device token',async()=>{
  const f=fixture(),p=await f.run()
  expect(p.state).toBe('pending');expect(p.code).toBe('abcd1234abcd');expect(p.config).toBeUndefined()
  const payload=JSON.parse(f.fetchImpl.mock.calls[0][1].body)
  expect(payload.p_device_hash).toMatch(/^[a-f0-9]{64}$/);expect(payload.p_profile_ids).toEqual(['a','b'])
  expect(f.fetchImpl.mock.calls[0][1].body).not.toContain('epd6_')
  const result=await f.run()
  expect(result.state).toBe('approved');expect(result.config.roomKey).toMatch(/^epd6_[a-f0-9]{64}$/)
  expect(result.config.cursor).toBe(0);expect(result.config.stamps).toEqual(config.stamps)
  expect(JSON.parse(f.fetchImpl.mock.calls[1][1].body).p_token).toBe(result.config.roomKey)
 })
 it('respect local stop, roster changes, and unrelated endpoints',async()=>{
  const f=fixture();await f.run();const before=f.fetchImpl.mock.calls.length
  expect(await f.run({document:{profiles:[{id:'a'},{id:'different'}]}})).toBeNull()
  expect(await f.run({config:{...config,endpoint:'https://untrusted.invalid'}})).toBeNull()
  d.disableDeviceRecovery(f.storage)
  expect(await f.run()).toBeNull();expect(f.fetchImpl.mock.calls.length).toBe(before)
 })
 it('a purported approval response to the hash-only request cannot attach a device without a status proof',async()=>{
  const f=fixture();f.fetchImpl.mockImplementation(async()=>({ok:true,json:async()=>({state:'approved'})}))
  const result=await f.run();expect(f.fetchImpl).toHaveBeenCalledTimes(2)
  expect(f.fetchImpl.mock.calls[1][0]).toContain('_status');expect(result.state).toBe('approved')
 })
})
