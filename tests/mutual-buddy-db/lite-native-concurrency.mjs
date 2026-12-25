// Real local PostgreSQL multi-session test; no hosted Auth/REST/production.
import EmbeddedPostgres from 'embedded-postgres'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, rm, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import net from 'node:net'
const A='11111111-1111-4111-8111-111111111111', B='22222222-2222-4222-8222-222222222222', C='33333333-3333-4333-8333-333333333333'
const EMAIL={[A]:'a@rehearsal.invalid',[B]:'b@rehearsal.invalid',[C]:'c@rehearsal.invalid'}
const SID={[A]:'a0000000-0000-4000-8000-000000000001',[B]:'b0000000-0000-4000-8000-000000000002',[C]:'c0000000-0000-4000-8000-000000000003'}
const read=p=>readFile(new URL(p,import.meta.url),'utf8')
const dir=await mkdtemp(join(tmpdir(),'easy-lite-native-race-'))
const reserv=net.createServer()
await new Promise((resolve,reject)=>reserv.listen(0,'127.0.0.1',resolve).once('error',reject))
const port=reserv.address().port
await new Promise(resolve=>reserv.close(resolve))
const db=new EmbeddedPostgres({databaseDir:dir,user:'postgres',password:'local-synthetic-only',port,persistent:false,onLog:line=>console.log(String(line)),onError:line=>console.error(String(line))})
let admin,a,b,b2,c
const creds=async(pg,id)=>{
 await pg.query('reset role; set role authenticated')
 await pg.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[id,JSON.stringify({session_id:SID[id]})])
 await pg.query("set statement_timeout='7s'")
}
const rpc=async(pg,name,...args)=> {
 const vals=args.map((_,i)=>'$'+(i+1)).join(',')
 return (await pg.query('select public.easy_v2_'+name+'('+vals+') result',args)).rows[0].result
}
const data={day:'2026-12-25',movementId:'custom:合成距离',movementName:'合成距离',equipmentId:'eq:fixture',mode:'body',weight:null,reps:125,perSide:false,note:'合成备注\n第二行'}
const submit=(pg,owner,id,payload=data)=>rpc(pg,'lite_partner_submit',owner,id,payload)
const pull=(pg,after='0',limit=100)=>rpc(pg,'lite_partner_pull',after,limit)
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const outcome=promise=>promise.then(value=>({ok:true,value}),error=>({ok:false,error}))
const delayed=async(pg,promise)=>{
 let settled=false
 const result=outcome(promise).finally(()=>{settled=true})
 const deadline=Date.now()+3000
 assert(Number.isInteger(pg.processID))
 // A real server Lock wait event, not just a guessed browser-side delay.
 while(Date.now()<deadline&&!settled){
  const r=await admin.query('select wait_event_type from pg_stat_activity where pid=$1',[pg.processID])
  if(r.rows[0]?.wait_event_type==='Lock')return {result}
  await wait(20)
 }
 assert.fail('other session did not wait under the account row lock')
}
async function pair(owner,other,ownerId,otherId){
 const pending=await rpc(owner,'mutual_request',EMAIL[otherId]);assert.equal(pending.direction,'outgoing')
 const accepted=await rpc(other,'mutual_respond',pending.request_id,true);assert.equal(accepted.status,'accepted')
 const grants=await admin.query('select count(*)::int n from easy_private.partner_grants where (subject_id=$1 and recorder_id=$2) or (subject_id=$2 and recorder_id=$1)',[ownerId,otherId])
 assert.equal(grants.rows[0].n,2)
}
try{
 await db.initialise()
 await appendFile(join(dir,'postgresql.conf'),"\nunix_socket_directories = ''\nlisten_addresses = '127.0.0.1'\n")
 await db.start()
 admin=db.getPgClient();a=db.getPgClient();b=db.getPgClient();b2=db.getPgClient();c=db.getPgClient()
 await Promise.all([admin.connect(),a.connect(),b.connect(),b2.connect(),c.connect()])
 console.log('REAL local PG version:',(await admin.query('show server_version')).rows[0].server_version)
 const rehearsal=await read('./fixtures/rehearse-staged-sql.mjs')
 const boot=rehearsal.match(/const BOOT = `([\s\S]+?)\n`\n/)[1]
 const substitutions={A,B,C,'EMAIL[A]':EMAIL[A],'EMAIL[B]':EMAIL[B],'EMAIL[C]':EMAIL[C],'SID[A]':SID[A],'SID[B]':SID[B],'SID[C]':SID[C]}
 await admin.query(boot.replace(/\$\{([^}]+)\}/g,(_,name)=>substitutions[name]))
 await admin.query('delete from easy_private.partner_grants')
 await admin.query(await read('./fixtures/easy_v2_partner_link.sql'))
 await admin.query(await read('./fixtures/easy_v2_partner_records.sql'))
 await admin.query(await read('../../scripts/sql/easy_v2_mutual_buddy.sql'))
 await admin.query(await read('../../supabase/easy_v2_lite_partner.sql'))
 await Promise.all([creds(a,A),creds(b,B),creds(b2,B),creds(c,C)])
 await pair(a,b,A,B);await pair(a,c,A,C)
 console.log('PASS real PG: both relationships use exact mutual consent RPC; each pair has two directed grants')

 // Hold B's owner account row lock through commit. C must not allocate
 // a later owner's sequence and commit before B. A can read only committed rows.
 await b.query('begin')
 const r1=await submit(b,A,'concurrency-B')
 const {result:cWait}=await delayed(c,submit(c,A,'concurrency-C'))
 assert.deepEqual((await pull(a)).records,[])
 await b.query('commit')
 const r2=await cWait;assert.equal(r2.ok,true)
 const first=await pull(a,'0',1);assert.equal(first.records[0].entry_id,r1.entry_id)
 const second=await pull(a,first.server_cursor,1);assert.equal(second.records[0].entry_id,r2.value.entry_id)
 assert(BigInt(second.server_cursor)>BigInt(first.server_cursor))
 assert.deepEqual((await pull(b)).records,[]);assert.deepEqual((await pull(c)).records,[])
 console.log('PASS real PG: two helpers racing same owner serialize, no uncommitted or skipped cursor rows; helper inboxes empty')

 // Same helper, second session, same client-id and changed payload.
 await b.query('begin')
 const exact=await submit(b,A,'concurrency-collision')
 const {result:collision}=await delayed(b2,submit(b2,A,'concurrency-collision',{...data,note:'changed'}))
 await b.query('commit')
 const collisionResult=await collision
 assert.equal(collisionResult.ok,false);assert.equal(collisionResult.error.code,'22023')
 assert.deepEqual(await submit(b2,A,'concurrency-collision'),{...exact,duplicate:true})
 const afterCollision=await pull(a,second.server_cursor)
 assert.equal(afterCollision.records.length,1);assert.equal(afterCollision.records[0].entry_id,exact.entry_id)
 console.log('PASS real PG: simultaneous same client ID immutability, changed payload rejects, exact retry returns original ID')

 // Existing mutual unlink wins the lock before B attempts a Lite write.
 await a.query('begin')
 await rpc(a,'mutual_unlink',B)
 const {result:late}=await delayed(b,submit(b,A,'after-unlink'))
 await a.query('commit')
 const lateResult=await late
 assert.equal(lateResult.ok,false);assert.equal(lateResult.error.code,'42501')
 assert.deepEqual((await pull(a,afterCollision.server_cursor)).records,[])
 console.log('PASS real PG: unlink commits before blocked Lite submit; under-lock recheck prevents append')

 // Delivery wins the lock before existing mutual unlink.
 await pair(a,b,A,B)
 await b.query('begin')
 const before=await submit(b,A,'before-unlink')
 const {result:rev}=await delayed(a,rpc(a,'mutual_unlink',B))
 await b.query('commit')
 assert.equal((await rev).value.revoked,2)
 const kept=await pull(a,afterCollision.server_cursor)
 assert.equal(kept.records.length,1);assert.equal(kept.records[0].entry_id,before.entry_id)
 assert.equal(kept.records[0].payload.movementId,data.movementId)
 await assert.rejects(submit(b,A,'after-unlink-later'),{code:'42501'})
 console.log('PASS real PG: accepted pre-revocation append persists; all later appends blocked')

 // Reciprocal writes use identical account row order, not caller-first locking.
 await pair(a,b,A,B)
 const reciprocal=await Promise.all([submit(a,B,'A-to-B'),submit(b,A,'B-to-A')])
 assert.equal(reciprocal[0].owner_id,B);assert.equal(reciprocal[1].owner_id,A)
 assert.deepEqual((await pull(b)).records.map(r=>r.entry_id),[reciprocal[0].entry_id])
 assert.deepEqual((await pull(a,kept.server_cursor)).records.map(r=>r.entry_id),[reciprocal[1].entry_id])
 console.log('PASS real PG: reciprocal submits no deadlock and exact authenticated owner deliveries')
}finally{
 await Promise.allSettled([a?.end(),b?.end(),b2?.end(),c?.end(),admin?.end()])
 await db.stop().catch(()=>{})
 await rm(dir,{recursive:true,force:true})
}
