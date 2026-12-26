// Candidate-only bridge for an explicitly enrolled existing pair room.
// The existing sync engine still handles revisions, ACKs, and local storage;
// the bridge replaces public room-key access with verified membership RPCs.
// Never mount it for an ordinary guest and never fall back to public endpoints.
const fail=()=>{throw Error('双人同步身份或授权待核对，本机记录保持不变。')}
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)
export function createAuthenticatedPairFetch({api,expectedEndpoint,roomKey,ownerId,isActive}={}){
 const base=String(expectedEndpoint||'').replace(/\/+$/,'')
 if(!uuid(ownerId)||typeof roomKey!=='string'||roomKey.length<8||typeof isActive!=='function'||typeof api?.pairPull!=='function'||typeof api?.pairPush!=='function'||!/^https:\/\/[^/]+$/.test(base))fail()
 const guard=signal=>{if(signal?.aborted||isActive()!==true||api.localIdentity()!==ownerId)fail()}
 return async(url,options)=>{
   guard(options?.signal)
   if(options?.method!=='POST'||typeof options.body!=='string')fail()
   let b;try{b=JSON.parse(options.body)}catch{fail()}
   if(!b||typeof b!=='object'||Array.isArray(b)||b.p_room_key!==roomKey)fail()
   let result
   if(url===base+'/rest/v1/rpc/easy_lite_pull'&&Object.keys(b).length===2&&Number.isSafeInteger(b.p_rev)&&b.p_rev>=0){
      result=await api.pairPull(roomKey,b.p_rev,ownerId)
      if(!Array.isArray(result))fail()
   }else if(url===base+'/rest/v1/rpc/easy_lite_push'&&Object.keys(b).length===2&&Array.isArray(b.p_items)){
      result=await api.pairPush(roomKey,b.p_items,ownerId)
      if(!result||!Number.isSafeInteger(result.applied)||!Number.isSafeInteger(result.kept)||result.applied<0||result.kept<0)fail()
   }else fail()
   guard(options.signal)
   return {ok:true,status:200,json:async()=>{guard(options.signal);return result}}
 }
}
