import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const db=new PGlite()
const A='11111111-1111-4111-8111-111111111111', B='22222222-2222-4222-8222-222222222222', C='33333333-3333-4333-8333-333333333333', D='44444444-4444-4444-8444-444444444444', E='55555555-5555-4555-8555-555555555555'
const EMAIL={[A]:'a@rehearsal.invalid',[B]:'b@rehearsal.invalid',[C]:'c@rehearsal.invalid',[D]:'d@rehearsal.invalid',[E]:'e@rehearsal.invalid'}
const SID={[A]:'a0000000-0000-4000-8000-000000000001',[B]:'b0000000-0000-4000-8000-000000000002',[C]:'c0000000-0000-4000-8000-000000000003',[D]:'d0000000-0000-4000-8000-000000000004',[E]:'e0000000-0000-4000-8000-000000000005'}
let passes=0
const step=async(label,fn)=>{await fn();passes++;console.log('PASS',label)}
const read=path=>readFile(new URL(path,import.meta.url),'utf8')
async function as(id,role='authenticated',sid=SID[id]) {
 await db.exec('reset role; set role '+role)
 await db.query("select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claims',$2,false)",[id||'',JSON.stringify({session_id:sid||''})])
}
async function rpc(name,args=[]) {
 const placeholders=args.map((_,i)=>'$'+(i+1)).join(',')
 return (await db.query('select public.easy_v2_'+name+'('+placeholders+') result',args)).rows[0].result
}
const deny=callback=>assert.rejects(callback)
const counts=async()=>{await db.exec('reset role');return (await db.query("select count(*)::int n from easy_private.partner_grants where (subject_id=$1 and recorder_id=$2) or (subject_id=$2 and recorder_id=$1)",[A,B])).rows[0].n}
const unrelated=async()=>{await db.exec('reset role');return (await db.query("select count(*)::int n from easy_private.partner_grants where subject_id=$1 and recorder_id=$2",[C,D])).rows[0].n}
const actualRecord={id:'fixture-set',payload:{kind:'set',sessionId:'s1',d:'2026-12-25',exId:'bench',set:{r:8,w:25}}}
try {
 // Reuse exact legacy fixture from repository's existing local-only rehearsal
 // rather than inventing a permissive alternate auth/partner foundation.
 const rehearsal=await read('./fixtures/rehearse-staged-sql.mjs')
 const match=rehearsal.match(/const BOOT = `([\s\S]*?)\n`\n/)
 assert(match,'legacy BOOT SQL fixture unavailable')
 const substitutions={A,B,C,'EMAIL[A]':EMAIL[A],'EMAIL[B]':EMAIL[B],'EMAIL[C]':EMAIL[C],'SID[A]':SID[A],'SID[B]':SID[B],'SID[C]':SID[C]}
 const boot=match[1].replace(/\$\{([^}]+)\}/g,(_,name)=>{assert(substitutions[name]);return substitutions[name]})
 await db.exec(boot)
 await db.query('delete from easy_private.partner_grants where subject_id=$1 and recorder_id=$2',[A,B])
 for(const id of [D,E]) {
  await db.query('insert into auth.users(id,email) values($1,$2)',[id,EMAIL[id]])
  await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[SID[id],id])
  await db.query('insert into easy_private.accounts(user_id,display_name,must_change_password) values($1,$2,false)',[id,'合成其他人'])
 }
 await db.query('insert into easy_private.partner_grants(subject_id,recorder_id) values($1,$2)',[C,D])
 await db.exec(await read('./fixtures/easy_v2_partner_link.sql'))
 await db.exec(await read('./fixtures/easy_v2_partner_records.sql'))
 const legacyDefs=(await db.query("select p.proname,pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'easy_v2_partner_%' order by p.proname")).rows
 let migration
 try{migration=await read('../../scripts/sql/easy_v2_mutual_buddy.sql')}catch(e){if(e.code!=='ENOENT')throw e}
 if(migration)await db.exec(migration)

 let req
 await step('mutual request is strictly pending, no name/UID directory, no grant or write before acceptance',async()=>{
  await as(A);req=await rpc('mutual_request',[EMAIL[B]])
  assert.equal(req.owner_id,A);assert.equal(req.status,'pending');assert.equal(req.direction,'outgoing')
  assert(!JSON.stringify(req).includes(B));assert(!JSON.stringify(req).includes(EMAIL[B]))
  const list=await rpc('mutual_list');assert.equal(list.requests.length,1)
  assert.equal(list.requests[0].other_id,null);assert.equal(list.requests[0].other_name,'')
  assert.deepEqual(await rpc('partners'),[])
  await deny(()=>rpc('partner_record_push',[B,[actualRecord]]))
  await deny(()=>rpc('mutual_respond',[req.request_id,true]))
  await as(B);const incoming=await rpc('mutual_list');assert.equal(incoming.requests[0].other_id,A)
  assert.equal(incoming.requests[0].direction,'incoming')
  const reverse=await rpc('mutual_request',[EMAIL[A]])
  assert.equal(reverse.request_id,req.request_id);assert.equal(reverse.direction,'incoming')
  assert.equal(await counts(),0)
 })
 await step('only recipient may accept; stranger and stale/unauthenticated caller cannot read or mutate grants',async()=>{
  await as(C);assert.deepEqual((await rpc('mutual_list')).requests,[])
  await deny(()=>rpc('mutual_respond',[req.request_id,true]))
  await as(A,'anon');await deny(()=>rpc('mutual_list'))
  await as(B,'service_role');await deny(()=>rpc('mutual_respond',[req.request_id,true]))
  await as(B,'authenticated','wrong-session');await deny(()=>rpc('mutual_respond',[req.request_id,true]))
  await as(B);await deny(()=>db.query('select * from easy_mutual_private.requests'))
  assert.equal(await counts(),0)
 })
 await step('one explicit recipient acceptance creates exactly both directed grants and leaves unrelated grant',async()=>{
  await as(B);const accepted=await rpc('mutual_respond',[req.request_id,true]);assert.equal(accepted.status,'accepted')
  assert.equal(await counts(),2);assert.equal(await unrelated(),1)
  await as(A);const peers=await rpc('partners');assert.equal(peers.length,1);assert.equal(peers[0].user_id,B)
  assert.equal(peers[0].can_record_for,true);assert.equal(peers[0].can_record_for_me,true)
  await rpc('partner_record_push',[B,[actualRecord]])
  await as(B);assert.equal((await rpc('partner_record_pull',[0,100])).records.length,1)
  assert.equal((await rpc('mutual_respond',[req.request_id,true])).status,'accepted')
  await as(A);assert.equal((await rpc('partner_record_pull',[0,100])).records.length,0)
  await as(C);assert.equal((await rpc('partner_record_pull',[0,100])).records.length,0)
 })
 await step('unlink removes both exact pair grants; a repeated stale accept cannot restore authorization',async()=>{
  await as(A);assert.equal((await rpc('mutual_unlink',[B])).revoked,2)
  assert.equal(await counts(),0);assert.equal(await unrelated(),1)
  await as(B);const repeat=await rpc('mutual_respond',[req.request_id,true]);assert.notEqual(repeat.status,'accepted')
  await deny(()=>rpc('partner_record_push',[A,[{...actualRecord,id:'after-revoke'}]]))
  await as(A);await deny(()=>rpc('partner_record_push',[B,[actualRecord]]))
  assert.equal(await counts(),0)
 })
 await step('existing one-way grant may be upgraded only when recipient explicitly accepts; guessed UUID cannot request_existing',async()=>{
  await as(A);const token=await rpc('partner_invite')
  await as(B);await rpc('partner_accept',[token]);assert.equal(await counts(),1)
  await as(A);assert.equal((await rpc('mutual_request_existing',[C])).status,'not_found')
  const upgrade=await rpc('mutual_request_existing',[B]);assert.equal(upgrade.status,'pending')
  assert.equal(await counts(),1)
  await as(B);assert.equal((await rpc('mutual_respond',[upgrade.request_id,true])).status,'accepted')
  assert.equal(await counts(),2)
  await as(A);await rpc('mutual_unlink',[B])
 })
 await step('old directional revocation while a mutual request is pending makes acceptance stale',async()=>{
  await as(A);const token=await rpc('partner_invite')
  await as(B);await rpc('partner_accept',[token])
  await as(A);const pending=await rpc('mutual_request_existing',[B])
  await rpc('partner_set',[B,false]);assert.equal(await counts(),0)
  await as(B);const stale=await rpc('mutual_respond',[pending.request_id,true])
  assert.equal(stale.status,'stale');assert.equal(await counts(),0)
 })
 await step('decline or sender cancellation never creates either grant',async()=>{
  await as(A);const pending=await rpc('mutual_request',[EMAIL[B]])
  await as(B);await deny(()=>rpc('mutual_cancel',[pending.request_id]))
  assert.equal((await rpc('mutual_respond',[pending.request_id,false])).status,'declined')
  assert.equal(await counts(),0)
  await as(A);const newReq=await rpc('mutual_request',[EMAIL[B]])
  assert.equal((await rpc('mutual_cancel',[newReq.request_id])).status,'cancelled')
  await as(B);assert.notEqual((await rpc('mutual_respond',[newReq.request_id,true])).status,'accepted')
  assert.equal(await counts(),0)
 })
 await step('mutual unlink cancels pending legacy exact link without changing unrelated grants',async()=>{
  await as(A);const legacy=await rpc('partner_link_request',[EMAIL[B]])
  const pending=await rpc('mutual_request',[EMAIL[B]])
  await as(B);await rpc('mutual_unlink',[A])
  await deny(()=>rpc('partner_link_respond',[legacy.request_id,true]))
  assert.notEqual((await rpc('mutual_respond',[pending.request_id,true])).status,'accepted')
  assert.equal(await counts(),0);assert.equal(await unrelated(),1)
 })
 await step('invalid exact lookup is durably rate limited; legacy API definitions are unchanged',async()=>{
  await as(E)
  for(let i=0;i<20;i++)assert.equal((await rpc('mutual_request',['missing@rehearsal.invalid'])).status,'not_found')
  assert.equal((await rpc('mutual_request',[EMAIL[A]])).status,'rate_limited')
  await db.exec('reset role')
  assert.deepEqual((await db.query("select p.proname,pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'easy_v2_partner_%' order by p.proname")).rows,legacyDefs)
  assert.equal(await unrelated(),1)
  const limiterFk=(await db.query("select count(*)::int n from pg_constraint where conrelid='easy_mutual_private.attempt_limits'::regclass and contype='f'")).rows[0].n
  assert.equal(limiterFk,0) // no caller-order account lock before lock_pair
 })
 await db.exec(await read('../../scripts/sql/easy_v2_mutual_legacy_fence.sql'))
 await step('legacy replay fence: pre-unlink generic invitations of either party cannot relink this pair, but unrelated acceptances remain valid',async()=>{
  await as(A);const pending=await rpc('mutual_request',[EMAIL[B]])
  await as(B);assert.equal((await rpc('mutual_respond',[pending.request_id,true])).status,'accepted')
  await as(A);const aOld=await rpc('partner_invite')
  await as(B);const bOld=await rpc('partner_invite')
  await as(A);assert.equal((await rpc('mutual_unlink',[B])).revoked,2)
  assert.equal(await counts(),0)
  await as(A);await assert.rejects(()=>rpc('partner_accept',[bOld]),{code:'42501'})
  await as(B);await assert.rejects(()=>rpc('partner_accept',[aOld]),{code:'42501'})
  assert.equal(await counts(),0)
  await as(C);await rpc('partner_accept',[bOld])
  await as(D);await rpc('partner_accept',[aOld])
  assert.equal(await counts(),0)
  assert.equal(await unrelated(),1)
  await db.exec('reset role')
  assert.equal((await db.query("select count(*)::int n from easy_private.partner_grants where (subject_id=$1 and recorder_id=$2) or (subject_id=$3 and recorder_id=$4)",[B,C,A,D])).rows[0].n,2)
  assert.equal((await db.query('select count(*)::int n from easy_mutual_private.legacy_token_fences')).rows[0].n,0)
 })
 await step('fresh separately issued invitation after unlink permits explicit new consent; private fences inaccessible; other legacy functions unchanged',async()=>{
  await as(A);const pending=await rpc('mutual_request',[EMAIL[B]])
  await as(B);await rpc('mutual_respond',[pending.request_id,true])
  await as(B);const old=await rpc('partner_invite')
  await as(A);await rpc('mutual_unlink',[B])
  await as(B);await deny(()=>db.query('select * from easy_mutual_private.legacy_token_fences'))
  const fresh=await rpc('partner_invite')
  assert.notEqual(fresh,old)
  await as(A);await assert.rejects(()=>rpc('partner_accept',[old]),{code:'42501'})
  await rpc('partner_accept',[fresh]);assert.equal(await counts(),1)
  await db.exec('reset role')
  assert.equal((await db.query('select count(*)::int n from easy_mutual_private.legacy_token_fences')).rows[0].n,0)
  const checked=(await db.query("select p.proname,pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'easy_v2_partner_%' and p.proname<>'easy_v2_partner_accept' order by p.proname")).rows
  assert.deepEqual(checked,legacyDefs.filter(x=>x.proname!=='easy_v2_partner_accept'))
 })
 await step('explicit closure also fences tokens when old directional revocations already removed grants but mutual receipt is still accepted',async()=>{
  await as(A);const pending=await rpc('mutual_request_existing',[B])
  await as(B);assert.equal((await rpc('mutual_respond',[pending.request_id,true])).status,'accepted')
  await as(A);await rpc('partner_set',[B,false])
  await as(B);await rpc('partner_set',[A,false])
  assert.equal(await counts(),0)
  await as(B);const old=await rpc('partner_invite')
  await as(A);assert.equal((await rpc('mutual_unlink',[B])).revoked,0)
  await assert.rejects(()=>rpc('partner_accept',[old]),{code:'42501'})
  assert.equal(await counts(),0)
 })
 console.log('All '+passes+' mutual buddy scenarios passed (isolated PostgreSQL-compatible; real hosted Auth/HTTP and concurrency not tested).')
}finally{await db.close()}
