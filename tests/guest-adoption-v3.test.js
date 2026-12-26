import {describe,it,expect} from 'vitest'
import {emptyDocument} from '../src/core/schema.js'
import {verifiedAccountIdentity,createAccountScopedStorage,ACCOUNT_SYNC_KEY,ACCOUNT_DRAFT_KEY} from '../src/core/accountScope.js'
import {STORE_KEY,BACKUP_KEY,CORRUPT_KEY} from '../src/core/store.js'
import {CLOUD_KEY} from '../src/core/cloudSync.js'
import {GUEST_ORIGIN_KEY,planNeverSharedGuestAdoption,adoptNeverSharedGuestDocument,normalizeLiteNickname} from '../src/core/guestAdoption.js'

const guest='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', owner='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb', foreign='cccccccc-cccc-4ccc-accc-cccccccccccc'
const stamp='2026-12-24T10:00:00.000Z'
const d0=`scheme:default:${guest}`,d1=`scheme:default:${owner}`
const body0=`body:${guest}:2026-12-24`,body1=`body:${owner}:2026-12-24`
const dead0=`body:${guest}:2026-12-23`,dead1=`body:${owner}:2026-12-23`
function source(){return {...emptyDocument(),profiles:[{id:guest,name:'悠悠'}],movements:[{id:'custom:owned',name:'凳子'}],
 sets:[{id:'set1',profileId:guest,day:'2026-12-24',movementId:'custom:owned',weight:17.25,note:'原文',updatedAt:stamp}],
 bodyStats:[{id:body0,profileId:guest,day:'2026-12-24',weight:70,updatedAt:stamp}],
 plans:[{id:d0,profileId:guest,entryType:'planScheme',name:'默认',days:{1:{moves:[{id:'custom:owned'}]}},active:false,updatedAt:stamp},
 {id:'derived-history',profileId:guest,previousSchemeId:d0,entryType:'planScheme',name:'后续',days:{},active:true,updatedAt:stamp}],
 _tombstones:{[dead0]:{kind:'body',deleted:true,updatedAt:stamp},gone:{kind:'set',deleted:true,updatedAt:stamp}},
 _syncPending:{['profile:'+guest]:true,['scheme:'+d0]:true,['body:'+dead0]:true,'set:gone':true},
 _syncVersions:{['profile:'+guest]:stamp,'movement:custom:owned':stamp}}}
function setup(doc=source(),opts={}){
 const raw=JSON.stringify(doc), origin=JSON.stringify({format:'easy-pro-lite-v3-never-shared',profileId:guest})
 const m=new Map([[STORE_KEY,raw],[GUEST_ORIGIN_KEY,origin],[BACKUP_KEY,'previous guest bytes']])
 const s={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}
 let id=verifiedAccountIdentity({user_id:owner,legacy_profile_id:opts.alias??null,must_change_password:false},owner)
 const scope=createAccountScopedStorage({identity:id,storage:s,getIdentity:()=>id,getLegacyCloud:()=>({roomKey:''})})
 const args={scope,storage:s,expectedGuestRaw:raw,expectedOriginRaw:origin,consent:true,freshAccount:true}
 return {s,m,scope,args,sourceRaw:raw,origin}
}

describe('fresh, exclusively local guest adoption',()=>{
 it('remaps only owner and deterministic owner-derived IDs, keeps records/versions/tombstones/references and source bytes',()=>{
  const {scope,args,s,sourceRaw,origin}=setup()
  const result=planNeverSharedGuestAdoption(args)
  expect(result.sourceName).toBe('悠悠')
  expect(result.document.profiles).toEqual([{id:owner,name:'悠悠'}])
  expect(result.document.sets).toEqual([{...source().sets[0],profileId:owner}])
  expect(result.document.bodyStats).toEqual([{...source().bodyStats[0],id:body1,profileId:owner}])
  expect(result.document.plans[0].id).toBe(d1)
  expect(result.document.plans[0].days).toEqual(source().plans[0].days)
  expect(result.document.plans[1].previousSchemeId).toBe(d1)
  expect(result.document._tombstones).toEqual({[dead1]:source()._tombstones[dead0],gone:source()._tombstones.gone})
  expect(result.document._syncPending).toEqual({['profile:'+owner]:true,['scheme:'+d1]:true,['body:'+dead1]:true,'set:gone':true})
  expect(result.document._syncVersions).toEqual({['profile:'+owner]:stamp,'movement:custom:owned':stamp})
  expect(scope.getItem(STORE_KEY)).toBeNull()
  expect(adoptNeverSharedGuestDocument(args).document).toEqual(result.document)
  expect(JSON.parse(scope.getItem(STORE_KEY))).toEqual(result.document)
  expect(s.getItem(STORE_KEY)).toBe(sourceRaw)
  expect(s.getItem(BACKUP_KEY)).toBe('previous guest bytes')
  expect(s.getItem(GUEST_ORIGIN_KEY)).toBe(origin)
 })
 it('rewrites verified owner-derived plan slots without changing the actual movement or source bytes',()=>{
  const doc=source()
  doc.plans[0].days[1].moves=[{id:'preset:bench-press'}]
  doc.sets[0].planSlotId=JSON.stringify([d0,1,'preset:bench-press'])
  const {args,scope,s,sourceRaw}=setup(doc)
  const result=adoptNeverSharedGuestDocument(args).document
  expect(result.sets[0]).toEqual({...doc.sets[0],profileId:owner,planSlotId:JSON.stringify([d1,1,'preset:bench-press'])})
  expect(result.plans[0].id).toBe(d1)
  expect(s.getItem(STORE_KEY)).toBe(sourceRaw)
  expect(JSON.parse(scope.getItem(STORE_KEY))).toEqual(result)
 })
 it.each([
  'opaque historic slot',JSON.stringify([guest,1,'custom:owned']),
  JSON.stringify([body0,1,'custom:owned']),JSON.stringify([d0,0,'custom:owned']),
  JSON.stringify([d0,1,'']),JSON.stringify([d0,1,'custom:owned','extra']),
  JSON.stringify(['unknown-scheme',1,'custom:owned']),JSON.stringify(['derived-history',1,'custom:owned']),
 ])('preserves unrecognized, malformed or already stable slot %s byte-for-byte',planSlotId=>{
  const doc=source()
  doc.sets[0].planSlotId=planSlotId
  const {args,s,sourceRaw}=setup(doc)
  expect(adoptNeverSharedGuestDocument(args).document.sets[0].planSlotId).toBe(planSlotId)
  expect(s.getItem(STORE_KEY)).toBe(sourceRaw)
 })
 it('allows explicit local copy to a verified existing formal identity with no Lite backup',()=>{
  const {args,scope}=setup()
  expect(adoptNeverSharedGuestDocument({...args,freshAccount:false,emptyLiteBackupVerified:true}).sourceName).toBe('悠悠')
  expect(scope.getItem(STORE_KEY)).not.toBeNull()
 })
 it('does not accept remote empty proof without explicit consent',()=>{
  const {args,scope}=setup()
  expect(()=>adoptNeverSharedGuestDocument({...args,freshAccount:false,emptyLiteBackupVerified:true,consent:false})).toThrow()
  expect(scope.getItem(STORE_KEY)).toBeNull()
 })
 it.each(['consent','freshAccount'])('requires affirmative %s',key=>{
  const {scope,args}=setup()
  expect(()=>adoptNeverSharedGuestDocument({...args,[key]:false})).toThrow()
  expect(scope.getItem(STORE_KEY)).toBeNull()
 })
 it.each(['missing marker','wrong marker','changed raw','legacy cloud','nonempty cloud cursor','malformed cloud','corruption'])('rejects %s before writing',why=>{
  const {scope,args,s}=setup()
  if(why==='missing marker')s.removeItem(GUEST_ORIGIN_KEY)
  if(why==='wrong marker')s.setItem(GUEST_ORIGIN_KEY,JSON.stringify({format:'easy-pro-lite-v3-never-shared',profileId:foreign}))
  if(why==='changed raw')s.setItem(STORE_KEY,args.expectedGuestRaw+' ')
  if(why==='legacy cloud')s.setItem(CLOUD_KEY,JSON.stringify({roomKey:'old'}))
  if(why==='nonempty cloud cursor')s.setItem(CLOUD_KEY,JSON.stringify({roomKey:'',cursor:1}))
  if(why==='malformed cloud')s.setItem(CLOUD_KEY,'broken')
  if(why==='corruption')s.setItem(CORRUPT_KEY,'review evidence')
  expect(()=>adoptNeverSharedGuestDocument(args)).toThrow()
  expect(scope.getItem(STORE_KEY)).toBeNull()
 })
 it.each([BACKUP_KEY,ACCOUNT_SYNC_KEY,ACCOUNT_DRAFT_KEY])('refuses pre-existing destination %s',key=>{
  const {scope,args}=setup()
  const value=key===BACKUP_KEY?JSON.stringify({...emptyDocument(),profiles:[{id:owner,name:'Existing'}]}):'{}'
  scope.setItem(key,value)
  expect(()=>adoptNeverSharedGuestDocument(args)).toThrow()
  expect(scope.getItem(STORE_KEY)).toBeNull()
  expect(scope.getItem(key)).toBe(value)
 })
 it('refuses account with legacy alias even if local marker is valid',()=>{const {args}=setup(source(),{alias:guest});expect(()=>adoptNeverSharedGuestDocument(args)).toThrow()})
 it.each(['second profile','foreign nested owner','unknown field','orphan correction','unknown tombstone','profile tombstone','foreign body tombstone','inconsistent pending','credential field','duplicate id'])('refuses ambiguous %s rather than losing data',why=>{
  const doc=source()
  if(why==='second profile')doc.profiles.push({id:foreign,name:'悠悠'})
  if(why==='foreign nested owner')doc.plans[0].days[1].moves[0].profileId=foreign
  if(why==='unknown field')doc.unknown={secret:'unknown'}
  if(why==='orphan correction')doc.correctionBackups.push({entryType:'syncOrphanRecovery',profileId:guest})
  if(why==='unknown tombstone')doc._tombstones.unknown={kind:'unknown',deleted:true,updatedAt:stamp}
  if(why==='profile tombstone')doc._tombstones[foreign]={kind:'profile',deleted:true,updatedAt:stamp}
  if(why==='foreign body tombstone')doc._tombstones[`body:${foreign}:2026-12-24`]={kind:'body',deleted:true,updatedAt:stamp}
  if(why==='inconsistent pending')doc._syncPending['set:missing']=true
  if(why==='credential field')doc.sets[0].password='oops'
  if(why==='duplicate id')doc.movements.push({id:'set1',name:'collision'})
  const {args,scope,s,sourceRaw}=setup(doc)
  expect(()=>adoptNeverSharedGuestDocument(args)).toThrow()
  expect(scope.getItem(STORE_KEY)).toBeNull()
  expect(s.getItem(STORE_KEY)).toBe(sourceRaw)
 })
})
describe('same nickname validation contract',()=>{
 it('accepts trimmed Chinese and emoji display labels only',()=>{
  expect(normalizeLiteNickname('  悠悠🏋️  ')).toBe('悠悠🏋️')
  for(const invalid of [null,42,' ','x\n','a'.repeat(41),'\u200b','\u202E恶意'])expect(()=>normalizeLiteNickname(invalid)).toThrow()
 })
})
