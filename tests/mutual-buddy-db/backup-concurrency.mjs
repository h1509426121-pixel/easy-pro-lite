// Optional genuine local Postgres transaction race rehearsal. Synthetic only.
import EmbeddedPostgres from 'embedded-postgres'
import assert from 'node:assert/strict'
import {readFile,mkdtemp,rm,appendFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import net from 'node:net'
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',C='33333333-3333-4333-8333-333333333333'
const EMAIL={[A]:'a@rehearsal.invalid',[B]:'b@rehearsal.invalid',[C]:'c@rehearsal.invalid'}
const SID={[A]:'a0000000-0000-4000-8000-000000000001',[B]:'b0000000-0000-4000-8000-000000000002',[C]:'c0000000-0000-4000-8000-000000000003'}
const op=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const doc=(id,label)=>({_schemaVersion:1,profiles:[{id,name:'测试'}],movements:[],sets:[{id:label,profileId:id,note:label}],activities:[],sports:[],bodyStats:[],plans:[],correctionBackups:[],_tombstones:{}})
const d1=doc(A,'first'),d2=doc(A,'second'),d3=doc(A,'third'),db1=doc(B,'B own data')
const dir=await mkdtemp(join(tmpdir(),'easy-private-backup-race-')),reserve=net.createServer()
await new Promise((resolve,reject)=>reserve.listen(0,'127.0.0.1',resolve).once('error',reject))
const port=reserve.address().port
await new Promise(resolve=>reserve.close(resolve))
const db=new EmbeddedPostgres({databaseDir:dir,user:'postgres',password:'local-synthetic-only',port,persistent:false,onLog:()=>{},onError:line=>console.error(String(line))})
let admin,a,a2,b
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const read=p=>readFile(new URL(p,import.meta.url),'utf8')
async function creds(pg,id){
 await pg.query('reset role; set role authenticated')
 await pg.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[id,JSON.stringify({session_id:SID[id],is_anonymous:false})])
 await pg.query("set statement_timeout='7s'")
}
const get=async pg=>(await pg.query('select public.easy_v3_lite_backup_get() r')).rows[0].r
const put=async(pg,rev,operation,document)=>(await pg.query('select public.easy_v3_lite_backup_put($1,$2,$3::jsonb) r',[rev,operation,JSON.stringify(document)])).rows[0].r
async function blocked(pg,promise){
 let settled=false
 const result=promise.then(value=>({value}),error=>({error})).finally(()=>{settled=true})
 const until=Date.now()+3000
 while(Date.now()<until&&!settled){
  if((await admin.query('select wait_event_type from pg_stat_activity where pid=$1',[pg.processID])).rows[0]?.wait_event_type==='Lock')return {result}
  await wait(20)
 }
 assert.fail('second writer did not wait on DB lock')
}
try{
 await db.initialise()
 await appendFile(join(dir,'postgresql.conf'),"\nunix_socket_directories = ''\nlisten_addresses = '127.0.0.1'\n")
 await db.start()
 admin=db.getPgClient();a=db.getPgClient();a2=db.getPgClient();b=db.getPgClient()
 await Promise.all([admin.connect(),a.connect(),a2.connect(),b.connect()])
 console.log('REAL local PG version:',(await admin.query('show server_version')).rows[0].server_version)
 const fixture=await read('./fixtures/rehearse-staged-sql.mjs')
 const boot=fixture.match(/const BOOT = `([\s\S]+?)\n`\n/)[1]
 const subs={A,B,C,'EMAIL[A]':EMAIL[A],'EMAIL[B]':EMAIL[B],'EMAIL[C]':EMAIL[C],'SID[A]':SID[A],'SID[B]':SID[B],'SID[C]':SID[C]}
 await admin.query(boot.replace(/\$\{([^}]+)\}/g,(_,name)=>subs[name]))
 await admin.query('alter table auth.users add column is_anonymous boolean not null default false')
 await admin.query(await read('../../supabase/easy_v3_lite_backup.sql'))
 await Promise.all([creds(a,A),creds(a2,A),creds(b,B)])

 // Neither account pre-exists in the backup storage. First same-owner writes
 // must serialize; a separate owner is never blocked on A's document lock.
 await a.query('begin')
 assert.equal((await put(a,'0',op(1),d1)).status,'applied')
 const {result:race}=await blocked(a2,put(a2,'0',op(2),d2))
 assert.deepEqual(await put(b,'0',op(1),db1),{owner_id:B,revision:'1',status:'applied',operation_id:op(1)})
 assert.deepEqual((await get(b)).document,db1)
 await a.query('commit')
 assert.deepEqual((await race).value,{owner_id:A,revision:'1',status:'conflict',operation_id:op(2)})
 assert.deepEqual((await get(a2)).document,d1)
 console.log('PASS real PG: concurrent first writers serialize, stale CAS conflicts, distinct owner proceeds')

 // Same-owner retry arriving before first response commit must see the exact
 // receipt after commit; another payload using same op id must never overwrite.
 await a.query('begin')
 assert.equal((await put(a,'1',op(3),d2)).status,'applied')
 const {result:retry}=await blocked(a2,put(a2,'1',op(3),d2))
 await a.query('commit')
 assert.deepEqual((await retry).value,{owner_id:A,revision:'2',status:'already',operation_id:op(3)})
 await assert.rejects(put(a2,'1',op(3),d3),{code:'22023'})
 assert.deepEqual((await get(a2)).document,d2)
 console.log('PASS real PG: in-flight retry receives same durable receipt; changed payload rejected')

 // No write after account suspension wins the same database row lock.
 await admin.query('begin')
 await admin.query('update easy_private.accounts set active=false where user_id=$1',[A])
 const {result:suspended}=await blocked(a2,put(a2,'2',op(4),d3))
 await admin.query('commit')
 assert.equal((await suspended).error?.code,'42501')
 await admin.query('update easy_private.accounts set active=true where user_id=$1',[A])
 assert.deepEqual((await get(a)).document,d2)
 console.log('PASS real PG: account suspension committing first blocks in-flight backup; prior snapshot preserved')
}finally{
 await Promise.allSettled([a?.end(),a2?.end(),b?.end(),admin?.end()])
 await db.stop().catch(()=>{})
 await rm(dir,{recursive:true,force:true})
}
