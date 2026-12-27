import { describe,it,expect } from 'vitest'
import * as trial from '../src/core/accountScope.js'
import { exportBackup,emptyDocument,parseBackup,importBackup } from '../src/core/schema.js'
import { previewTrialMigration } from '../src/core/trialPortabilityPreview.js'
const A='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',C='cccccccc-cccc-4ccc-accc-cccccccccccc'
const date='2026-12-26', stamp=date+'T12:00:00.123Z'
const off={roomKey:'',offline:true}
function mockScope(api,id,doc){
 const iden=api.verifiedAccountIdentity({user_id:id,legacy_profile_id:null,name:'测试',must_change_password:false},id)
 const m=new Map(),s={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}
 const scope=api.createAccountScopedStorage({identity:iden,storage:s,getIdentity:()=>iden,getLegacyCloud:()=>off})
 if(doc)scope.setItem('easy-pro-store-v1',JSON.stringify(doc))
 return {scope,m}
}
const custom={id:'custom:unique',name:'自定义测试动作'}
const map={version:1,stations:[{id:'gym-station:test',movementId:custom.id,label:'测试机器',loadContext:'machine:测试机器',mode:'plates',x:2,y:3}]}
const scheme=(id,blank=false)=>({id:'scheme:default:'+id,profileId:id,entryType:'planScheme',source:blank?'blank':'custom',name:'自定义周计划',active:true,days:blank?{}:{1:{moves:[{id:custom.id,name:custom.name,target:'3 组'}]}},updatedAt:stamp})
const row={id:'set-stable',profileId:A,day:date,movementId:custom.id,movementName:custom.name,equipmentId:'',loadContext:'machine:测试机器',mode:'plates',weight:17.25,reps:11,note:'原文',perSide:false,createdAt:stamp,updatedAt:stamp,planSlotId:JSON.stringify(['scheme:default:'+A,1,custom.id])}
const source={...emptyDocument(),profiles:[{id:A,name:'测试',gymMode:'generic',gymMap:map}],movements:[custom],sets:[row],plans:[scheme(A)],bodyStats:[{id:'body:'+A+':'+date,profileId:A,day:date,weight:75,createdAt:stamp,updatedAt:stamp}]}
const target={...emptyDocument(),profiles:[{id:B,name:'另一测试',gymMode:'generic'}],plans:[scheme(B,true)]}
const accountExport=(api,id,doc)=>api.exportAccountBackup(mockScope(api,id,doc))
describe('portable source backups are not automatic official account authorizations',()=>{
 it('actual account and guest backup export retain complete nested map, plan, record and weight history',()=>{
  const wrapper=accountExport(trial,A,source),parsed=JSON.parse(wrapper)
  expect(parsed.document).toEqual(source)
  expect(parsed.ownerId).toBe(A)
  expect(parseBackup(exportBackup(source))).toEqual(source)
  expect(importBackup(exportBackup(source)).sets[0]).toEqual(row)
  expect(importBackup(exportBackup(source)).profiles[0].gymMap).toEqual(map)
  expect(()=>parseBackup(wrapper)).toThrow()
  expect(()=>trial.restoreAccountBackup({scope:mockScope(trial,B).scope,text:wrapper,consent:true,expectedRaw:null})).toThrow(/不一致/)
 })
 it('offline review-only projection keeps all source fields, stable IDs, timestamps and map; rekeys only identity references',()=>{
  const sourceText=accountExport(trial,A,source),targetText=accountExport(trial,B,target)
  const report=previewTrialMigration({sourceText,targetText,expectedSourceId:A,expectedTargetId:B})
  expect(report.readOnly).toBe(true)
  expect(report.sourceCounts).toEqual(report.targetCounts)
  expect(report.proposed.profiles[0]).toEqual({...source.profiles[0],id:B})
  expect(report.proposed.movements).toEqual([custom])
  expect(report.proposed.sets[0]).toEqual({...row,profileId:B,planSlotId:JSON.stringify(['scheme:default:'+B,1,custom.id])})
  expect(report.proposed.plans[0]).toEqual({...scheme(A),id:'scheme:default:'+B,profileId:B})
  expect(report.proposed.bodyStats[0]).toEqual({...source.bodyStats[0],id:'body:'+B+':'+date,profileId:B})
  expect(JSON.parse(sourceText).document).toEqual(source);expect(JSON.parse(targetText).document).toEqual(target)
  expect(previewTrialMigration({sourceText:exportBackup(source),targetText,expectedSourceId:A,expectedTargetId:B}).proposed).toEqual(report.proposed)
 })
 it('fails closed for different owner, target nonempty, hidden tombstone, nested foreign owner or ambiguous plan',()=>{
  const src=JSON.parse(accountExport(trial,A,source)),dst=JSON.parse(accountExport(trial,B,target))
  const args={sourceText:JSON.stringify(src),targetText:JSON.stringify(dst),expectedSourceId:A,expectedTargetId:B}
  expect(()=>previewTrialMigration({...args,expectedSourceId:C})).toThrow()
  for(const doc of [
   {...target,movements:[custom]},
   {...target,_tombstones:{deleted:{kind:'set',deleted:true,updatedAt:stamp}}},
   {...target,profiles:[{...target.profiles[0],gymMap:map}]}
  ])expect(()=>previewTrialMigration({...args,targetText:JSON.stringify({...dst,document:doc})})).toThrow()
  for(const doc of [
   {...source,sets:[{...row,profileId:C}]},
   {...source,_tombstones:{dead:{kind:'set',deleted:true,updatedAt:stamp}}},
   {...source,sets:[{...row,planSlotId:'unmapped'}]},
   {...source,sets:[{...row,metadata:{ownerId:C}}]}
  ])expect(()=>previewTrialMigration({...args,sourceText:JSON.stringify({...src,document:doc})})).toThrow()
 })
})
