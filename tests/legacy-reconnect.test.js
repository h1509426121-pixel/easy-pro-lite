import { describe, expect, it, vi } from 'vitest'
import * as recovery from '../src/state/StoreContext.jsx'

const endpoint='https://synthetic.invalid'
const key='a'.repeat(32)
const code='EASY-RECOVER-1:'+key
const time='2026-12-28T11:00:00.000Z'
const doc={profiles:[{id:'a',name:'甲'},{id:'b',name:'乙'}]}
const cfg={endpoint,anonKey:'fixture',roomKey:'',offline:true,cursor:88,lastPushAt:time,stamps:{old:time}}
const remote=(id,name,rev)=>({kind:'profile',item_id:id,payload:{id,name},deleted:false,updated_at:time,rev})
const rpc=rows=>vi.fn(async()=>({ok:true,json:async()=>rows}))
describe('legacy recovery preflight',()=>{
 it('requires the exact same two stable IDs and retains only the verified room configuration',async()=>{
   const f=rpc([remote('a','另一姓名',1),remote('b','乙',2)])
   const result=await recovery.verifyLegacyReconnect?.({config:cfg,document:doc,code,trustedEndpoint:endpoint,fetchImpl:f})
   expect(result).toMatchObject({roomKey:key,offline:false,cursor:0,lastPushAt:'',stamps:{old:time}})
   expect(f).toHaveBeenCalledTimes(1)
   expect(f.mock.calls[0][0]).toBe(endpoint+'/rest/v1/rpc/easy_lite_pull')
   expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({p_room_key:key,p_rev:0})
   expect(cfg.roomKey).toBe('')
 })
 it('rejects same names with different IDs even when the room credential is correct',async()=>{
   const f=rpc([remote('a','甲',1),remote('c','乙',2)])
   await expect(Promise.resolve().then(()=>recovery.verifyLegacyReconnect({config:cfg,document:doc,code,trustedEndpoint:endpoint,fetchImpl:f}))).rejects.toThrow(/档案不一致/)
   expect(f).toHaveBeenCalledTimes(1)
   expect(cfg.roomKey).toBe('')
 })
 it('rejects one profile, wrong endpoint, or invalid code before accessing the network',async()=>{
   const f=rpc([])
   for(const overrides of [{document:{profiles:[doc.profiles[0]]}},{trustedEndpoint:'https://wrong.invalid'},{code:'invalid'}]){
     await expect(Promise.resolve().then(()=>recovery.verifyLegacyReconnect({config:cfg,document:doc,code,trustedEndpoint:endpoint,fetchImpl:f,...overrides}))).rejects.toThrow()
   }
   expect(f).not.toHaveBeenCalled()
 })
 it('does not offer recovery from an unknown or unrelated configuration',()=>{
   expect(recovery.legacyRecoveryCode?.({config:{...cfg,roomKey:key,offline:false},document:doc,trustedEndpoint:endpoint})).toBe(code)
   expect(recovery.legacyRecoveryCode?.({config:cfg,document:doc,trustedEndpoint:endpoint})).toBe('')
   expect(recovery.legacyRecoveryCode?.({config:{...cfg,roomKey:key,offline:false},document:{profiles:[doc.profiles[0]]},trustedEndpoint:endpoint})).toBe('')
 })
})
