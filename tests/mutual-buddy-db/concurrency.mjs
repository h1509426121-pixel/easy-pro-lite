// Optional real local PostgreSQL multi-session race rehearsal. Requires root
// npm --prefix tests/mutual-buddy-db ci (isolated test dependency).
import EmbeddedPostgres from 'embedded-postgres'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, rm, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const A='11111111-1111-4111-8111-111111111111', B='22222222-2222-4222-8222-222222222222', C='33333333-3333-4333-8333-333333333333'
const EMAIL={[A]:'a@rehearsal.invalid',[B]:'b@rehearsal.invalid',[C]:'c@rehearsal.invalid'}
const SID={[A]:'a0000000-0000-4000-8000-000000000001',[B]:'b0000000-0000-4000-8000-000000000002',[C]:'c0000000-0000-4000-8000-000000000003'}
const read=p=>readFile(new URL(p,import.meta.url),'utf8')
const dir=await mkdtemp(join(tmpdir(),'v2-mutual-race-'))
const db=new EmbeddedPostgres({databaseDir:dir,user:'postgres',password:'local-synthetic-only',port:55501+Math.floor(Math.random()*500),persistent:false,onLog:(line)=>console.log(String(line)),onError:(line)=>console.error(String(line))})
let admin,a,b
const creds=async(pg,id)=>{
 await pg.query('reset role; set role authenticated')
 await pg.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[id,JSON.stringify({session_id:SID[id]})])
 await pg.query("set statement_timeout='6s'")
}
const rpc=async(pg,name,args=[])=>{
 const vals=args.map((_,i)=>'$'+(i+1)).join(',')
 return (await pg.query('select public.easy_v2_'+name+'('+vals+') result',args)).rows[0].result
}
const count=async()=>(await admin.query("select count(*)::int n from easy_private.partner_grants where (subject_id=$1 and recorder_id=$2) or (subject_id=$2 and recorder_id=$1)",[A,B])).rows[0].n
const set={id:'synthetic-concurrent-record',payload:{kind:'set',sessionId:'s',d:'2026-12-25',exId:'bench',set:{w:10,r:8}}}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
try{
 await db.initialise();await appendFile(join(dir,'postgresql.conf'),"\nunix_socket_directories = ''\n");await db.start()
 admin=db.getPgClient();a=db.getPgClient();b=db.getPgClient()
 await Promise.all([admin.connect(),a.connect(),b.connect()])
 const rehearsal=await read('./fixtures/rehearse-staged-sql.mjs')
 const boot=rehearsal.match(/const BOOT = `([\s\S]+?)\n`\n/)[1]
 const substitutions={A,B,C,'EMAIL[A]':EMAIL[A],'EMAIL[B]':EMAIL[B],'EMAIL[C]':EMAIL[C],'SID[A]':SID[A],'SID[B]':SID[B],'SID[C]':SID[C]}
 await admin.query(boot.replace(/\$\{([^}]+)\}/g,(_,name)=>substitutions[name]))
 await admin.query('delete from easy_private.partner_grants')
 await admin.query(await read('./fixtures/easy_v2_partner_link.sql'))
 await admin.query(await read('./fixtures/easy_v2_partner_records.sql'))
 await admin.query(await read('../../scripts/sql/easy_v2_mutual_buddy.sql'))
 await admin.query(await read('../../scripts/sql/easy_v2_mutual_legacy_fence.sql'))
 await creds(a,A);await creds(b,B)
 let [ra,rb]=await Promise.all([rpc(a,'mutual_request',[EMAIL[B]]),rpc(b,'mutual_request',[EMAIL[A]])])
 assert.equal(ra.request_id,rb.request_id);assert.notEqual(ra.direction,rb.direction);assert.equal(await count(),0)
 console.log('PASS real PG: simultaneous reciprocal first requests serialize into one pending, no deadlock or automatic grant')
 const accepter=ra.direction==='incoming'?a:b
 const unlinker=ra.direction==='incoming'?b:a
 const unlinkTarget=unlinker===a?B:A
 const results=await Promise.all([rpc(accepter,'mutual_respond',[ra.request_id,true]),rpc(unlinker,'mutual_unlink',[unlinkTarget])])
 assert.equal(await count(),0);assert(results.every(Boolean))
 console.log('PASS real PG: acceptance racing exact unlink never leaves reactivated grants')
 const pending=await rpc(a,'mutual_request',[EMAIL[B]]);assert.equal(pending.direction,'outgoing')
 assert.equal((await rpc(b,'mutual_respond',[pending.request_id,true])).status,'accepted');assert.equal(await count(),2)
 // Hold unlink's pair lock before commit; helper's submit waits. Once
 // revocation commits, the blocked old V2 record RPC must deny the write.
 await a.query('begin')
 await rpc(a,'mutual_unlink',[B])
 let settled=false
 const denied=rpc(b,'partner_record_push',[A,JSON.stringify([set])]).then(()=>({ok:true}),err=>({ok:false,code:err.code})).finally(()=>{settled=true})
 await wait(120);assert.equal(settled,false)
 await a.query('commit')
 const deniedResult=await denied;assert.equal(deniedResult.ok,false);assert.equal(deniedResult.code,'42501')
 assert.equal(await count(),0)
 console.log('PASS real PG: in-flight record push behind uncommitted unlink is denied after revoke commits')
 // If delivery commits before unlink, that already accepted record survives.
 const next=await rpc(a,'mutual_request',[EMAIL[B]])
 await rpc(b,'mutual_respond',[next.request_id,true])
 await b.query('begin')
 await rpc(b,'partner_record_push',[A,JSON.stringify([set])])
 let finished=false
 const rev=rpc(a,'mutual_unlink',[B]).finally(()=>{finished=true})
 await wait(120);assert.equal(finished,false)
 await b.query('commit');assert.equal((await rev).revoked,2)
 assert.equal(await count(),0)
 const box=await rpc(a,'partner_record_pull',[0,100])
 assert.equal(box.records.length,1)
 console.log('PASS real PG: pre-revocation accepted record commits and remains owner-only; later grant rows gone')
 // Legacy A token exists before unlink. Accept by B in another committed
 // request must block on the pair lock and fail after fence commits.
 const third=await rpc(a,'mutual_request',[EMAIL[B]])
 await rpc(b,'mutual_respond',[third.request_id,true])
 const old=await rpc(a,'partner_invite')
 await a.query('begin')
 await rpc(a,'mutual_unlink',[B])
 let oldSettled=false
 const staleAccept=rpc(b,'partner_accept',[old]).then(()=>({ok:true}),err=>({ok:false,code:err.code})).finally(()=>{oldSettled=true})
 await wait(120);assert.equal(oldSettled,false)
 await a.query('commit')
 assert.deepEqual(await staleAccept,{ok:false,code:'42501'});assert.equal(await count(),0)
 console.log('PASS real PG: legacy token accept behind in-flight unlink waits, then is denied by exact pair fence')
 // Establish again via the new explicit consent. A starts an RR transaction
 // before B's unlink. Its old snapshot cannot see the new fence; token-row
 // version change must force serialization failure, never a stale grant.
 const fourth=await rpc(a,'mutual_request',[EMAIL[B]])
 await rpc(b,'mutual_respond',[fourth.request_id,true])
 const repeatable=await rpc(b,'partner_invite')
 await a.query('begin isolation level repeatable read')
 await a.query('select now()')
 await rpc(b,'mutual_unlink',[A])
 await assert.rejects(()=>rpc(a,'partner_accept',[repeatable]),{code:'40001'})
 await a.query('rollback')
 assert.equal(await count(),0)
 await assert.rejects(()=>rpc(a,'partner_accept',[repeatable]),{code:'42501'})
 console.log('PASS real PG: pre-unlink repeatable-read snapshot cannot bypass fence; serialization fails and retry denies')
 // Unlink with a stale snapshot must not claim success after missing an
 // invitation issued during another transaction; fresh RC retry is explicit.
 await a.query('begin isolation level repeatable read')
 await assert.rejects(()=>rpc(a,'mutual_unlink',[B]),{code:'40001'})
 await a.query('rollback')
 console.log('PASS real PG: stale-snapshot unlink rejected fail-closed; normal RC path unchanged')

}finally{
 await Promise.allSettled([a?.end(),b?.end(),admin?.end()])
 await db.stop().catch(()=>{})
 await rm(dir,{recursive:true,force:true})
}
