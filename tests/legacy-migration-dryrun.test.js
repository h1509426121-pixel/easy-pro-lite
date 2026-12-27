import { describe,it,expect } from 'vitest'
import { emptyDocument } from '../src/core/schema.js'
import { verifiedAccountIdentity,createAccountScopedStorage } from '../src/core/accountScope.js'
import { STORE_KEY,DEVICE_KEY } from '../src/core/store.js'
import { gymModeFor } from '../src/core/equipment.js'
import { previewLegacyMigration } from '../src/core/legacyMigrationDryRun.js'

const ids={he:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',yu:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'}
const identity=(owner,profile)=>verifiedAccountIdentity({user_id:owner,legacy_profile_id:profile,must_change_password:false},owner)
const he=identity(ids.he,'legacy-he'),yu=identity(ids.yu,'legacy-yu')
const day='2026-12-25'
const fixture=()=>({...emptyDocument(),
 profiles:[{id:'legacy-he',name:'何'},{id:'legacy-yu',name:'玉',gymMode:'mapped'}],
 movements:[{id:'custom:shared',name:'自定义动作'},{id:'custom:he',name:'自己的动作',profileId:'legacy-he'}],
 sets:[
  {id:'he-one',profileId:'legacy-he',day,movementId:'preset:bench-press',equipmentId:'eq-29',mode:'plates',weight:20,reps:8,perSide:true},
  {id:'he-two',profileId:'legacy-he',day,movementId:'custom:he',equipmentId:'',mode:'dumbbell',weight:12,reps:10,perSide:false},
  {id:'yu-one',profileId:'legacy-yu',day,movementId:'custom:shared',equipmentId:'eq-16',mode:'total',weight:40,reps:12,perSide:false},
 ],
 activities:[{id:'he-a',profileId:'legacy-he',movementId:'custom:shared'}],
 sports:[{id:'yu-sport',profileId:'legacy-yu',day,name:'跑步'}],
 bodyStats:[{id:'body:legacy-he:'+day,profileId:'legacy-he',day,weight:73}],
 plans:[
  {id:'scheme:default:legacy-he',profileId:'legacy-he',entryType:'planScheme',name:'何的计划',active:true,days:{1:{title:'胸',moves:[{id:'preset:bench-press',pointId:'eq-29',targetSets:3}]}}},
  {id:'scheme:default:legacy-yu',profileId:'legacy-yu',entryType:'planScheme',name:'玉的计划',active:true,days:{1:{title:'腿',moves:[{id:'custom:shared',pointId:'eq-16',targetSets:4}]}}},
 ],
})
const device={theme:'dark',lastProfileId:'legacy-he',defaultProfileId:'legacy-yu',gymModeByProfile:{'legacy-he':'mapped','legacy-yu':'generic'},subs:{'legacy-he':{},'legacy-yu':{}},skipped:{'legacy-he':{},'legacy-yu':{}},dayOverrides:{'legacy-he':{},'legacy-yu':{}}}
const input=(doc=fixture(),extra={})=>({sourceRaw:JSON.stringify(doc,null,2),deviceRaw:JSON.stringify(device),identities:[he,yu],...extra})
describe('read-only synthetic legacy migration rehearsal',()=>{
 it('preserves distinct verified identity, all exact owned records, plan, map references and weight mode, and is deterministic',async()=>{
  const doc=fixture(),args=input(doc)
  const report=await previewLegacyMigration(args)
  expect(report.dryRunOnly).toBe(true);expect(report.applied).toBe(false);expect(report.requiresAuthorization).toBe(true)
  expect(report.blockers).toEqual([])
  expect(report.bindings).toEqual([{ownerId:ids.he,profileId:'legacy-he'},{ownerId:ids.yu,profileId:'legacy-yu'}])
  expect(report.owners.map(x=>x.counts.sets)).toEqual([2,1])
  expect(report.owners[0].document.sets).toEqual(doc.sets.slice(0,2))
  expect(report.owners[1].document.sets).toEqual(doc.sets.slice(2))
  expect(report.owners.map(x=>x.document.plans[0])).toEqual(doc.plans)
  expect(report.owners[0].document.movements.map(x=>x.id).sort()).toEqual(['custom:he','custom:shared'])
  expect(report.owners[1].document.movements.map(x=>x.id)).toEqual(['custom:shared'])
  expect(report.owners.map(x=>x.gymMode)).toEqual(['mapped','generic'])
  expect(report.owners[0].mapReferences).toContain('eq-29');expect(report.owners[1].mapReferences).toContain('eq-16')
  expect(report.owners[0].document.sets.map(x=>[x.mode,x.weight,x.perSide])).toEqual([['plates',20,true],['dumbbell',12,false]])
  expect(report.rollback.sourceUnchanged).toBe(true);expect(report.rollback.deviceUnchanged).toBe(true);expect(report.rollback.writesPerformed).toBe(0)
  expect(await previewLegacyMigration({...args,existingBindings:report.bindings,identities:[yu,he]})).toEqual(report)
  expect(args.sourceRaw).toBe(JSON.stringify(doc,null,2))
 })
 it('never assigns by names, rejects missing/mismatched identities and conflicting mappings',async()=>{
  const doc=fixture();doc.profiles[1].name='何'
  expect((await previewLegacyMigration(input(doc))).owners.map(x=>x.profileId)).toEqual(['legacy-he','legacy-yu'])
  await expect(previewLegacyMigration(input(doc,{identities:[he,identity(ids.yu,'foreign')]}))).rejects.toThrow()
  await expect(previewLegacyMigration(input(doc,{identities:[he,{...yu}]}))).rejects.toThrow()
  await expect(previewLegacyMigration(input(doc,{existingBindings:[{ownerId:ids.yu,profileId:'legacy-he'}]}))).rejects.toThrow()
 })
 it('reports ambiguous history and unknown map/device fields; never silently discards them',async()=>{
  const doc=fixture();doc.sets.push({id:'unknown',profileId:'unassigned',day,weight:7,mode:'total',equipmentId:'unknown-eq'})
  doc.correctionBackups.push({id:'held',profileId:'legacy-he'});doc._tombstones.unknown={kind:'set',deleted:true}
  doc.movements.push({id:'orphan',name:'未归属'});doc.sets[0].equipmentId='unknown-eq'
  const report=await previewLegacyMigration(input(doc,{deviceRaw:JSON.stringify({...device,customMap:{points:[]}})}))
  expect(report.held).toMatchObject({sets:1,correctionBackups:1,movements:1,tombstones:1})
  expect(report.heldDeviceKeys).toEqual(['customMap'])
  expect(report.owners[0].unknownMapReferences).toEqual(['unknown-eq'])
  expect(report.blockers.length).toBeGreaterThan(0)
  expect(report.applied).toBe(false)
 })
 it('temporary rehearsal uses disjoint scopes and rollback leaves exact original bytes untouched',async()=>{
  const args=input(),report=await previewLegacyMigration(args),mem=new Map([[STORE_KEY,args.sourceRaw],[DEVICE_KEY,args.deviceRaw]])
  const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)}
  const a=createAccountScopedStorage({identity:he,storage,getIdentity:()=>he,getLegacyCloud:()=>({roomKey:''})})
  const b=createAccountScopedStorage({identity:yu,storage,getIdentity:()=>yu,getLegacyCloud:()=>({roomKey:''})})
  for(const [scope,row] of [[a,report.owners[0]],[b,report.owners[1]]]){
    scope.setItem(STORE_KEY,JSON.stringify(row.document));scope.setItem(DEVICE_KEY,JSON.stringify(row.device))
    expect(JSON.parse(scope.getItem(STORE_KEY))).toEqual(row.document)
    expect(gymModeFor(JSON.parse(scope.getItem(DEVICE_KEY)),row.document.profiles[0])).toBe(row.gymMode)
  }
  expect(()=>a.setItem(STORE_KEY,b.getItem(STORE_KEY))).toThrow()
  expect(a.key(STORE_KEY)).not.toBe(b.key(STORE_KEY))
  for(const scope of [a,b]){scope.removeItem(STORE_KEY);scope.removeItem(DEVICE_KEY);scope.freeze()}
  expect(mem).toEqual(new Map([[STORE_KEY,args.sourceRaw],[DEVICE_KEY,args.deviceRaw]]))
 })
})
