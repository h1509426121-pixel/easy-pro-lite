import {it,expect} from 'vitest'
import {mergeVerifiedGuestDocuments} from '../src/core/stage2GuestMerge.js'
import {emptyDocument} from '../src/core/schema.js'
const id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'
const scope={ownerId:id,profileId:id}
const target={...emptyDocument(),profiles:[{id,name:'账号'}],sets:[{id:'a',profileId:id,day:'2026-12-27',weight:20}],plans:[{id:'scheme:default:'+id,profileId:id,entryType:'planScheme',active:true,name:'计划',days:{}}]}
const guest={...emptyDocument(),profiles:[{id,name:'我'}],sets:[{id:'b',profileId:id,day:'2026-12-27',weight:15}],plans:[{id:'scheme:guest:1',profileId:id,entryType:'planScheme',active:true,name:'原计划',days:{}}]}
it('keeps existing profile, active plan and set; imports stable ids, never repeats a second merge',()=>{
 const result=mergeVerifiedGuestDocuments({target,guest,scope})
 expect(result.profiles).toEqual(target.profiles)
 expect(result.sets.map(s=>s.id)).toEqual(['a','b'])
 expect(result.plans.map(p=>p.active)).toEqual([true,false])
 expect(mergeVerifiedGuestDocuments({target:result,guest,scope})).toEqual(result)
 expect(target.sets).toHaveLength(1);expect(guest.plans[0].active).toBe(true)
})
it('different data on identical id or tombstone blocks with both originals preserved',()=>{
 const collision={...guest,sets:[{...guest.sets[0],id:'a'}]}
 expect(()=>mergeVerifiedGuestDocuments({target,guest:collision,scope})).toThrow()
 const deleted={...target,_tombstones:{b:{kind:'set',deleted:true,updatedAt:'2026-12-26T12:00:00Z'}}}
 expect(()=>mergeVerifiedGuestDocuments({target:deleted,guest,scope})).toThrow()
})
it('imports a valid guest map only into empty generic account, preserves existing map',()=>{
 const gm={version:1,stations:[{id:'gym-station:first',movementId:'preset:pull-up',label:'引体向上',loadContext:'',mode:'body',x:0,y:0}]}
 const gm2={version:1,stations:[{...gm.stations[0],id:'gym-station:second',x:1}]}
 const source={...guest,profiles:[{id,name:'我',gymMode:'generic',gymMap:gm}]}
 const base={...target,profiles:[{id,name:'账号',gymMode:'generic'}]}
 expect(mergeVerifiedGuestDocuments({target:base,guest:source,scope}).profiles[0].gymMap).toEqual(gm)
 base.profiles[0].gymMap=gm2
 expect(mergeVerifiedGuestDocuments({target:base,guest:source,scope}).profiles[0].gymMap).toEqual(gm2)
 expect(source.profiles[0].gymMap).toEqual(gm)
})
