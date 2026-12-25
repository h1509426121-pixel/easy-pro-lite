import { describe, it, expect } from 'vitest'
import { PRESETS } from '../src/core/movements.js'
import { encodeLitePartnerSubmit, decodeLitePartnerRecord, decodeLitePartnerPull, validateLitePartnerAck, assertLitePartnerSet } from '../src/core/partnerNativeCodec.js'

const ownerId='11000000-0000-4000-8000-000000000001'
const helperId='11000000-0000-4000-8000-000000000002'
const other='11000000-0000-4000-8000-000000000003'
const entryId='lite-partner:33000000-0000-4000-8000-000000000001'
const clientId='opaque-retry-client-id'
const profileId='verified-profile'
const stamp='2026-12-25T12:30:00.345Z'
const base={day:'2026-12-25',movementId:'preset:bench-press',movementName:'平板杠铃卧推',equipmentId:'eq-29',mode:'plates',weight:12.34567,reps:9,perSide:false,note:'原值'}
const row=(payload=base,changes={})=>({cursor:'9223372036854775806',entry_id:entryId,created_by:helperId,received_at:stamp,payload:{...payload,id:entryId,createdAt:stamp,updatedAt:stamp},...changes})
const decode=(payload=base,changes={})=>decodeLitePartnerRecord({expectedOwnerId:ownerId,verifiedProfileId:profileId,row:row(payload),...changes})
const encode=(payload=base,changes={})=>encodeLitePartnerSubmit({ownerId,helperId,clientId,payload,...changes})
const response=rows=>({owner_id:ownerId,records:rows,server_cursor:rows.at(-1)?.cursor??'9223372036854775805'})

describe('formal-account Lite-native record transport, no full-app exercise translation',()=>{
 it.each(PRESETS.map(p=>[p.id,p]))('round-trips exact native preset %s including timed/distance and each/side modes',(_,preset)=>{
  const payload={...base,movementId:preset.id,movementName:preset.name,equipmentId:'',mode:preset.mode||'total',
   weight:['body','bar'].includes(preset.mode)?null:17.25,
   reps:preset.timed?90:preset.distance?30:8,perSide:!preset.timed&&!preset.distance&&Boolean(preset.perSide)}
  expect(assertLitePartnerSet(payload)).toStrictEqual(payload)
  const encoded=encode(payload)
  expect(encoded.ok).toBe(true)
  expect(encoded.rpc.params.p_set).toStrictEqual(payload)
  const result=decode(payload)
  expect(result.ok).toBe(true)
  expect(result.record).toStrictEqual({...payload,id:entryId,profileId,createdAt:stamp,updatedAt:stamp})
  expect(result.original).toStrictEqual(row(payload))
 })
 it.each(['total','plates','dumbbell','assisted','bar','body'])('preserves mode %s, zero/null numbers, physical equipment ID and exact decimal',mode=>{
  const payload={...base,mode,weight:['body','bar'].includes(mode)?null:0,reps:0}
  expect(decode(payload).record).toStrictEqual({...payload,id:entryId,profileId,createdAt:stamp,updatedAt:stamp})
 })
 it('keeps exact native record and idempotency IDs; no local profile ID in wire or ACK',()=>{
  const r=encode()
  expect(r.rpc).toStrictEqual({name:'easy_v2_lite_partner_submit',params:{p_owner:ownerId,p_client_id:clientId,p_set:base}})
  expect(encode().rpc).toStrictEqual(r.rpc)
  expect(validateLitePartnerAck({owner_id:ownerId,entry_id:entryId,duplicate:true},ownerId)).toStrictEqual({owner_id:ownerId,entry_id:entryId,duplicate:true})
  for(const ack of [{owner_id:other,entry_id:entryId,duplicate:true},{owner_id:ownerId,entry_id:'partner:0000',duplicate:false},{owner_id:ownerId,entry_id:entryId,duplicate:'true'},{owner_id:ownerId,entry_id:entryId,duplicate:false,profileId:'private'}])
   expect(()=>validateLitePartnerAck(ack,ownerId)).toThrow()
 })
 it('custom movement retains exact opaque ID/name, suggests no-loss definition and quarantines a conflicting local definition',()=>{
  const custom={...base,movementId:'custom:opaque-native-id',movementName:'我的动作'}
  const result=decode(custom)
  expect(result.ok).toBe(true)
  expect(result.record.movementId).toBe(custom.movementId)
  expect(result.movementDefinition).toStrictEqual({id:custom.movementId,name:custom.movementName})
  expect(decode(custom,{ownerMovements:[{id:custom.movementId,name:'其他动作'}]}).ok).toBe(false)
  expect(decode(custom,{ownerMovements:[{id:custom.movementId,name:custom.movementName}]}).movementDefinition).toBeNull()
 })
 it('accepts missing weight or repetitions exactly, rejects malformed/unsupported shapes without coercing or dropping original',()=>{
  expect(decode({...base,weight:null}).record.weight).toBeNull()
  expect(decode({...base,reps:null}).record.reps).toBeNull()
  for(const payload of [
   {...base,weight:'12.5'},{...base,reps:8.5},{...base,weight:-1},
   {...base,mode:'body',weight:3},{...base,mode:'bad'},{...base,perSide:'false'},
   {...base,weight:null,reps:null},{...base,day:'2026-02-30'},{...base,reps:9007199254740992},
   {...base,profileId:'private'},{...base,note:'超'.repeat(1001)},{...base,movementId:'a'.repeat(161)}
  ]){
   expect(()=>assertLitePartnerSet(payload)).toThrow()
   expect(encode(payload).quarantine.original.payload).toStrictEqual(payload)
   expect(decode(payload).quarantine.original).toStrictEqual(row(payload))
  }
  expect(decode({...base,movementId:'preset:future-version'}).ok).toBe(false)
 })
 it('validates immutable exact UTC millisecond timestamps, owner binding, response IDs and canonical decimal cursor',()=>{
   for(const changes of [{entry_id:entryId.toUpperCase()},{received_at:'2026-12-25T12:30:00Z'},
     {received_at:'2026-02-30T00:00:00.000Z'},{created_by:ownerId},{cursor:'012'},{cursor:12},{cursor:'9223372036854775808'}]){
     expect(decode(base,{row:row(base,changes)}).ok).toBe(false)
   }
   expect(decode(base,{row:row(base,{payload:{...row().payload,id:'wrong'}})}).ok).toBe(false)
   expect(decode(base,{row:row(base,{payload:{...row().payload,profileId:'wrong'}})}).ok).toBe(false)
   expect(decode(base,{verifiedProfileId:''}).ok).toBe(false)
   expect(encode(base,{ownerId:helperId}).ok).toBe(false)
 })

 it('mirrors deployed-contract calendar bounds, control characters and page size while allowing multiline notes',()=>{
  for(const payload of [{...base,day:'0000-12-25'},{...base,movementName:'a\n'},{...base,equipmentId:'eq\t'},{...base,note:'bad\u0007'}])expect(()=>assertLitePartnerSet(payload)).toThrow()
  expect(assertLitePartnerSet({...base,note:'line1\nline2\tlast\rline'}).note).toBe('line1\nline2\tlast\rline')
  expect(decodeLitePartnerPull({expectedOwnerId:ownerId,verifiedProfileId:profileId,after:'0',response:{owner_id:ownerId,records:[],server_cursor:'0'},limit:201}).ok).toBe(false)
 })
 it('large exact cursor is only proposed after accepted rows and raw quarantine can be committed atomically',()=>{
   const good=row()
   const bad=row({...base,mode:'future-mode'},{cursor:'9223372036854775807',entry_id:'lite-partner:33000000-0000-4000-8000-000000000002',payload:{...row({...base,mode:'future-mode'}).payload,id:'lite-partner:33000000-0000-4000-8000-000000000002'}})
   const args={expectedOwnerId:ownerId,verifiedProfileId:profileId,after:'9223372036854775805',response:response([good,bad])}
   const r=decodeLitePartnerPull(args)
   expect(r.ok).toBe(true);expect(r.accepted).toHaveLength(1);expect(r.quarantined[0].original).toStrictEqual(bad)
   expect(r.cursor).toBe(args.after);expect(r.proposedCursor).toBe('9223372036854775807');expect(r.requiresAtomicPersistence).toBe(true)
   for(const x of [{...args.response,owner_id:other},{...args.response,server_cursor:'9223372036854775808'},
    response([bad,good]),response([good,{...bad,entry_id:entryId}])]){
     const broken=decodeLitePartnerPull({...args,response:x})
     expect(broken.ok).toBe(false);expect(broken.accepted).toEqual([]);expect(broken.proposedCursor).toBe(args.after)
   }
 })
})
