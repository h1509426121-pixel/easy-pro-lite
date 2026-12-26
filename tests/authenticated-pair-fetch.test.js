import {describe,it,expect,vi} from 'vitest'
import {createAuthenticatedPairFetch} from '../src/core/authenticatedPairFetch.js'
const A='11111111-1111-4111-8111-111111111111', B='22222222-2222-4222-8222-222222222222'
const endpoint='https://imamiqvdqyhhxbzabnao.supabase.co',room='synthetic-room-key',prefix=endpoint+'/rest/v1/rpc/'
const req=(body,signal)=>({method:'POST',body:JSON.stringify(body),signal})
function setup(){
 let actor=A,active=true
 const api={localIdentity:()=>actor,pairPull:vi.fn(async()=>[{kind:'set',item_id:'test'}]),pairPush:vi.fn(async()=>({applied:1,kept:0}))}
 const transport=createAuthenticatedPairFetch({api,expectedEndpoint:endpoint,roomKey:room,ownerId:A,isActive:()=>active})
 return {api,transport,setActor:a=>actor=a,revoke:()=>active=false}
}
describe('verified legacy pair transport candidate',()=>{
 it('routes exact existing protocol to member-authenticated endpoints without a fallback',async()=>{
   const {api,transport}=setup();const p=await transport(prefix+'easy_lite_pull',req({p_room_key:room,p_rev:0}))
   expect(p.ok).toBe(true);expect(await p.json()).toEqual([{kind:'set',item_id:'test'}]);expect(api.pairPull).toHaveBeenCalledWith(room,0,A)
   const items=[{kind:'set',item_id:'test',deleted:false}];const a=await transport(prefix+'easy_lite_push',req({p_room_key:room,p_items:items}))
   expect(await a.json()).toEqual({applied:1,kept:0});expect(api.pairPush).toHaveBeenCalledWith(room,items,A)
 })
 it('rejects unrelated endpoint, mismatched room, owner and unexpected RPC',async()=>{
   const {api,transport,setActor}=setup()
   for(const url of ['https://example.invalid/rest/v1/rpc/easy_lite_pull',prefix+'easy_v2_me'])await expect(transport(url,req({p_room_key:room,p_rev:0}))).rejects.toThrow()
   await expect(transport(prefix+'easy_lite_pull',req({p_room_key:'other-room',p_rev:0}))).rejects.toThrow()
   setActor(B);await expect(transport(prefix+'easy_lite_pull',req({p_room_key:room,p_rev:0}))).rejects.toThrow()
   expect(api.pairPull).not.toHaveBeenCalled()
 })
 it('revocation or account change in flight cannot publish a response to stale scope',async()=>{
   const {api,transport,revoke}=setup();api.pairPull.mockImplementationOnce(async()=>{revoke();return []})
   await expect(transport(prefix+'easy_lite_pull',req({p_room_key:room,p_rev:0}))).rejects.toThrow()
 })
 it('aborted requests cannot start or deliver writes',async()=>{
   const {api,transport}=setup(),c=new AbortController();c.abort()
   await expect(transport(prefix+'easy_lite_push',req({p_room_key:room,p_items:[]},c.signal))).rejects.toThrow()
   expect(api.pairPush).not.toHaveBeenCalled()
 })
})
