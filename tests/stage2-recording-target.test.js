import {expect,it} from 'vitest'
import {recordingTargets,resolveRecordingTarget} from '../src/core/stage2RecordingTarget'
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002',C='00000000-0000-4000-8000-000000000003'
const profiles=[{id:A,name:'自己的昵称'}]
const service={stage2Buddy:true,stage2Cap:true,enabled:true,account:{userId:A,accountName:'login-name'},recordClient:{},partners:[{id:B,name:'搭子',allow:true,allowForMe:true},{id:C,name:'只可帮我',allow:false,allowForMe:true}]}
it('verified singleton account selects authorized recording target without login or local profile change',()=>{
 expect(recordingTargets(service,profiles)).toEqual([{id:A,label:'自己',own:true},{id:B,label:'搭子',own:false}])
 expect(resolveRecordingTarget(service,profiles,{actor:A,target:B})).toMatchObject({id:B,own:false})
 expect(resolveRecordingTarget(service,profiles,{actor:A,target:C})).toMatchObject({id:A,own:true})
})
it('legacy dual profiles, blocked, binding, offline and gated off never get new switcher',()=>{
 for(const [s,p] of [[service,[...profiles,{id:B,name:'原搭子'}]],[{...service,blocked:true},profiles],[{...service,bindingRequired:true},profiles],[{...service,protectedPair:true},profiles],[{...service,stage2Buddy:false},profiles],[{...service,offlineOwner:true},profiles]])expect(recordingTargets(s,p)).toEqual([])
})
it('stale selection cannot attach to another session or revoked buddy',()=>{
 expect(resolveRecordingTarget({...service,partners:[]},profiles,{actor:A,target:B})).toMatchObject({id:A,own:true})
 expect(resolveRecordingTarget(service,profiles,{actor:C,target:B})).toMatchObject({id:A,own:true})
 expect(resolveRecordingTarget({...service,account:{userId:C}},profiles,{actor:A,target:B})).toBeNull()
})
