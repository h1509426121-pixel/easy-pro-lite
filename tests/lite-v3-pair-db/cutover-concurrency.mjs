// Optional real PostgreSQL multi-connection synthetic test (fresh local cluster only).
// Install pg in a temporary test area; PG_PACKAGE may be an absolute file URL.
// No remote hosts, production DSNs or existing database permitted.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {setTimeout as sleep} from 'node:timers/promises'
if(process.env.EASYPRO_SYNTHETIC_PG!=='1'||process.env.PGHOST!=='127.0.0.1'||process.env.PGDATABASE!=='easypro_cutover_fixture')
 throw new Error('Require explicit fresh loopback synthetic PostgreSQL: EASYPRO_SYNTHETIC_PG=1 PGHOST=127.0.0.1 PGDATABASE=easypro_cutover_fixture')
const m=await import(process.env.PG_PACKAGE||'pg'), Client=m.Client||m.default.Client
const conn={host:'127.0.0.1',port:Number(process.env.PGPORT||55437),user:process.env.PGUSER||'postgres',database:'easypro_cutover_fixture',password:process.env.PGPASSWORD,ssl:false}
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222'
const SA='a1111111-1111-4111-8111-111111111111',SB='a2222222-2222-4222-8222-222222222222'
const rooms=['concurrent-protected-room','concurrent-repeatable-room','concurrent-rollback-room','concurrent-unrelated-room']
const t1='2026-12-24T10:00:00.000Z',t2='2026-12-25T10:00:00.000Z'
const clients=[]
const setupClient=async()=>{const client=new Client(conn);await client.connect();clients.push(client);await client.query("set statement_timeout='12s'");return client}
const entry=(id,name,updatedAt=t1)=>({kind:'profile',id,payload:{id,name},updatedAt,deleted:false})
const pull=(client,r,pair=false)=>client.query(`select * from public.${pair?'easy_v3_lite_pair_pull':'easy_lite_pull'}($1,0)`,[r]).then(x=>x.rows)
const push=(client,r,items,pair=false)=>client.query(`select public.${pair?'easy_v3_lite_pair_push':'easy_lite_push'}($1,$2) result`,[r,JSON.stringify(items)]).then(x=>x.rows[0].result)
const protect=(client,r)=>client.query('select easy_private.lite_pair_protect_room($1,$2,$3,$4,$5)',[r,A,B,'consent-A-fixture','consent-B-fixture'])
const as=async(client,user=null,sid=null)=>{await client.query('reset role');await client.query('set role '+(user?'authenticated':'anon'));await client.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[user||'',JSON.stringify({session_id:sid||'',is_anonymous:false})])}
const pending=promise=>{const p={done:false};p.result=promise.then(value=>({ok:true,value}),error=>({ok:false,error})).then(r=>{p.done=true;return r});return p}
const blocked=async(observer,client,p)=>{
 for(let i=0;i<120;i++){
   assert.equal(p.done,false,'Expected database lock wait, but operation completed')
   const s=(await observer.query('select wait_event_type from pg_stat_activity where pid=$1',[client.processID])).rows[0]
   if(s?.wait_event_type==='Lock')return
   await sleep(30)
 }
 throw new Error('No lock wait observed')
}
const expectOk=async p=>{const r=await p.result;if(!r.ok)throw r.error;return r.value}
const expectFail=async(p,code)=>{const r=await p.result;assert.equal(r.ok,false);assert.equal(r.error.code,code)}
try{
 const admin=await setupClient(),observer=await setupClient(),legacy=await setupClient(),late=await setupClient(),stale=await setupClient(),member=await setupClient()
 // Fresh cluster guard: never overwrite/drop/reuse existing tables or roles.
 assert.equal((await admin.query("select count(*)::int n from pg_roles where rolname in ('anon','authenticated','service_role')")).rows[0].n,0)
 assert.equal((await admin.query("select to_regclass('public.easy_lite_items') as t")).rows[0].t,null)
 await admin.query(`
 create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth; create schema easy_private;
 revoke all on schema easy_private from public,anon,authenticated,service_role;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create table auth.users(id uuid primary key,is_anonymous bool not null);
 create table auth.sessions(id uuid primary key,user_id uuid not null,not_after timestamptz);
 create table easy_private.accounts(user_id uuid primary key,active bool not null default true,must_change_password bool not null default false);
 create function easy_private.caller_ready() returns boolean language sql stable security definer set search_path='' as $$
   select exists(select 1 from auth.sessions s where s.user_id=auth.uid() and s.id::text=auth.jwt()->>'session_id' and (s.not_after is null or s.not_after>pg_catalog.statement_timestamp()))
     and exists(select 1 from easy_private.accounts a where a.user_id=auth.uid() and a.active and not a.must_change_password)$$;
 revoke all on all tables in schema easy_private from public,anon,authenticated,service_role;
 revoke all on all functions in schema easy_private from public,anon,authenticated,service_role;
 `)
 for(const [u,s] of [[A,SA],[B,SB]]){
  await admin.query('insert into auth.users values($1,false)',[u])
  await admin.query('insert into auth.sessions(id,user_id) values($1,$2)',[s,u])
  await admin.query('insert into easy_private.accounts(user_id) values($1)',[u])
 }
 for(const file of ['easy_lite_sync.sql','easy_v3_lite_pair.sql','easy_v3_lite_pair_cutover.sql'])
  await admin.query(await readFile(new URL('../../supabase/'+file,import.meta.url),'utf8'))
 for(const r of rooms){
  await push(admin,r,[entry('original','fixture')])
  await admin.query('insert into easy_private.lite_pair_memberships(room_key,user_id) values($1,$2),($1,$3)',[r,A,B])
 }
 for(const c of [legacy,late,stale])await as(c)
 await as(member,A,SA)
 // Operation already admitted via fenced *adapter* may finish before
 // activation. Activation waits, retains committed old write/revision, and
 // a late READ COMMITTED request queued behind uncommitted activation fails.
 await legacy.query('begin')
 await pull(legacy,rooms[0])
 await legacy.query("select pg_advisory_xact_lock(hashtext('easy_lite:'||$1))",[rooms[0]])
 await admin.query('begin')
 const activation=pending(protect(admin,rooms[0]))
 await blocked(observer,admin,activation)
 assert.deepEqual(await push(legacy,rooms[0],[entry('in-flight','retained',t2)]),{applied:1,kept:0})
 await legacy.query('commit')
 await expectOk(activation)
 const lateRead=pending(pull(late,rooms[0]))
 await blocked(observer,late,lateRead)
 await admin.query('commit')
 await expectFail(lateRead,'42501')
 assert.deepEqual((await pull(member,rooms[0],true)).map(x=>x.item_id),['original','in-flight'])
 assert.equal((await pull(late,rooms[3])).length,1)
 console.log('PASS actual concurrent admission/drain, in-flight write retained, late read denied, unrelated room accessible')
 // The RR client has a snapshot older than the activation but no gate lock.
 await stale.query('begin isolation level repeatable read')
 await stale.query('select pg_current_snapshot()')
 await protect(admin,rooms[1])
 await assert.rejects(()=>pull(stale,rooms[1]),e=>e.code==='40001')
 await stale.query('rollback')
 await assert.rejects(()=>pull(stale,rooms[1]),e=>e.code==='42501')
 console.log('PASS actual stale repeatable-read snapshot rejected with serialization failure')
 // Uncommitted activation rollback: waiter resumes legacy access, data intact.
 await admin.query('begin')
 await protect(admin,rooms[2])
 const afterRollback=pending(pull(legacy,rooms[2]))
 await blocked(observer,legacy,afterRollback)
 await admin.query('rollback')
 assert.equal((await expectOk(afterRollback))[0].item_id,'original')
 console.log('PASS actual concurrent activation rollback resumes legacy access without changing data')
 // Pair membership and real session revocation wait for admitted operation;
 // only future requests are denied. Other verified member remains authorized.
 await member.query('begin')
 await pull(member,rooms[0],true)
 const revoke=pending(admin.query('delete from easy_private.lite_pair_memberships where room_key=$1 and user_id=$2',[rooms[0],A]))
 await blocked(observer,admin,revoke)
 await member.query('commit')
 await expectOk(revoke)
 await assert.rejects(()=>pull(member,rooms[0],true),e=>e.code==='42501')
 await as(member,B,SB)
 await member.query('begin')
 await pull(member,rooms[0],true)
 const logout=pending(admin.query('delete from auth.sessions where id=$1',[SB]))
 await blocked(observer,admin,logout)
 await member.query('commit')
 await expectOk(logout)
 await assert.rejects(()=>pull(member,rooms[0],true),e=>e.code==='42501')
 await assert.rejects(()=>pull(legacy,rooms[0]),e=>e.code==='42501')
 console.log('PASS actual concurrent membership and session revocation: admitted transaction completes, future access denied, permanent legacy fence')
}finally{
 await Promise.allSettled(clients.map(async c=>{try{await c.query('rollback')}catch{}await c.end()}))
}
