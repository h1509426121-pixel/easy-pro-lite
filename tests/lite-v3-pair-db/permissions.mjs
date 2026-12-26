// Local PostgreSQL-compatible PGlite with synthetic users/room/records and
// the repo's exact legacy RPC. No hosted data, real JWTs or user accounts.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const {PGlite}=await import(process.env.PGLITE_PACKAGE||'@electric-sql/pglite')
const db=new PGlite()
const A='11111111-1111-4111-8111-111111111111', B='22222222-2222-4222-8222-222222222222', C='33333333-3333-4333-8333-333333333333'
const S1='a1111111-1111-4111-8111-111111111111', S2='a2222222-2222-4222-8222-222222222222', S3='a3333333-3333-4333-8333-333333333333'
const rooms=['fixture-room-private','fixture-room-outside'], timestamp='2026-12-24T10:00:00.000Z'
const sessions={[A]:S1,[B]:S2,[C]:S3}
let n=0
const step=async(label,fn)=>{await fn();n++;console.log('PASS',label)}
const as=async(user,role='authenticated',session=sessions[user],anonymous=false)=>{
 await db.exec('reset role; set role '+role)
 await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[user||'',JSON.stringify({session_id:session||'',is_anonymous:anonymous})])
}
const source=(id,name)=>({kind:'profile',id,updatedAt:timestamp,deleted:false,payload:{id,name}})
const oldPush=async(room,items)=>(await db.query('select public.easy_lite_push($1,$2) result',[room,JSON.stringify(items)])).rows[0].result
const oldPull=async(room,rev=0)=>(await db.query('select * from public.easy_lite_pull($1,$2)',[room,rev])).rows
const push=async(room,items)=>(await db.query('select public.easy_v3_lite_pair_push($1,$2) result',[room,JSON.stringify(items)])).rows[0].result
const pull=async(room,rev=0)=>(await db.query('select * from public.easy_v3_lite_pair_pull($1,$2)',[room,rev])).rows
try{
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create schema auth; create schema easy_private;
 revoke all on schema easy_private from public,anon,authenticated,service_role;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
 create table auth.sessions(id uuid primary key,user_id uuid not null,not_after timestamptz);
 create table easy_private.accounts(user_id uuid primary key,display_name text not null,active bool not null default true,must_change_password bool not null default false);
 create function easy_private.current_session() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from auth.sessions s where s.user_id=auth.uid() and s.id::text=auth.jwt()->>'session_id' and (s.not_after is null or s.not_after>now()))
 $$;
 create function easy_private.caller_ready() returns boolean language sql stable security definer set search_path='' as $$
  select easy_private.current_session() and exists(select 1 from easy_private.accounts a where a.user_id=auth.uid() and a.active and not a.must_change_password)
 $$;
 revoke all on all tables in schema easy_private from public,anon,authenticated,service_role;
 revoke all on all functions in schema easy_private from public,anon,authenticated,service_role;
 `)
 for(const id of [A,B,C]){
   await db.query('insert into easy_private.accounts(user_id,display_name) values($1,$2)',[id,'同名'])
   await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[sessions[id],id])
 }
 await db.exec(await readFile(new URL('../../supabase/easy_lite_sync.sql',import.meta.url),'utf8'))
 const oldDefs=(await db.query("select p.proname,pg_get_functiondef(p.oid) body,p.proacl::text acl from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('easy_lite_pull','easy_lite_push') order by p.proname")).rows
 await as(null,'anon')
 await oldPush(rooms[0],[source('old-A','甲'),source('old-B','乙')]);await oldPush(rooms[1],[source('outside','外')])
 const originalRows=await oldPull(rooms[0])
 await db.exec('reset role')
 await db.exec(await readFile(new URL('../../supabase/easy_v3_lite_pair.sql',import.meta.url),'utf8'))
 await step('additive migration leaves exact old functions, ACLs, rows unchanged; no automatic member',async()=>{
  assert.deepEqual((await db.query("select p.proname,pg_get_functiondef(p.oid) body,p.proacl::text acl from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('easy_lite_pull','easy_lite_push') order by p.proname")).rows,oldDefs)
  assert.equal((await db.query('select count(*)::int n from easy_private.lite_pair_memberships')).rows[0].n,0)
  await as(A);await assert.rejects(()=>pull(rooms[0]));await assert.rejects(()=>push(rooms[0],[source('bad','坏')]))
  await as(null,'anon');assert.deepEqual(await oldPull(rooms[0]),originalRows)
 })
 await db.exec('reset role')
 // Only an offline authorized DBA action can seed members; production consent
 // and identity are not assumed or inferred by this test.
 await db.query('insert into easy_private.lite_pair_memberships(room_key,user_id) values($1,$2),($1,$3)',[rooms[0],A,B])
 await step('independently authorized A and B see exact shared room and keep legacy packet shapes',async()=>{
  await as(A);assert.deepEqual(await pull(rooms[0]),originalRows)
  assert.deepEqual(await push(rooms[0],[{...source('old-A','新甲'),updatedAt:'2026-12-25T10:00:00.000Z'}]),{applied:1,kept:0})
  await as(B);const rows=await pull(rooms[0],originalRows.at(-1).rev)
  assert.equal(rows.length,1);assert.equal(rows[0].item_id,'old-A')
  assert.deepEqual(rows[0].payload,{id:'old-A',name:'新甲'})
  assert.deepEqual(await push(rooms[0],[source('old-A','旧重试')]),{applied:0,kept:1})
  await as(A);assert.deepEqual(await pull(rooms[0]),await oldPull(rooms[0]))
 })
 await step('same nickname C, wrong room, expired/anonymous identities and direct table access denied',async()=>{
  for(const [id,role,session,anonymous] of [[C,'authenticated'],[A,'anon'],[A,'service_role'],[A,'authenticated','invalid'],[A,'authenticated',S1,true]]){
   await as(id,role,session,anonymous);await assert.rejects(()=>pull(rooms[0]));await assert.rejects(()=>push(rooms[0],[source('bad','坏')]))
  }
  for(const id of [A,B]){
   await as(id);await assert.rejects(()=>pull(rooms[1]));await assert.rejects(()=>push(rooms[1],[source('bad','坏')]))
   await assert.rejects(()=>db.query('select * from easy_private.lite_pair_memberships'))
   await assert.rejects(()=>db.query('insert into easy_private.lite_pair_memberships(room_key,user_id) values($1,$2)',[rooms[1],id]))
  }
 })
 await step('explicit membership revocation, identity suspension and session deletion deny future requests; other member unaffected',async()=>{
  await db.exec('reset role')
  await db.query('delete from easy_private.lite_pair_memberships where room_key=$1 and user_id=$2',[rooms[0],B])
  await as(B);await assert.rejects(()=>pull(rooms[0]));await assert.rejects(()=>push(rooms[0],[source('bad','坏')]))
  await as(A);assert.equal((await pull(rooms[0])).length,2)
  await db.exec('reset role')
  await db.query('update easy_private.accounts set active=false where user_id=$1',[A])
  await as(A);await assert.rejects(()=>pull(rooms[0]))
  await db.exec('reset role')
  await db.query('update easy_private.accounts set active=true where user_id=$1',[A])
  await db.query('delete from auth.sessions where id=$1',[S1])
  await as(A);await assert.rejects(()=>push(rooms[0],[source('bad','坏')]))
 })
 await step('synthetic global-cutover rehearsal revokes direct old ACLs while authenticated wrapper still works',async()=>{
  await db.exec('reset role')
  await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[S1,A])
  // NOT part of additive migration. Only demonstrates a DBA-approved global
  // cutover after every other legacy room/client is separately addressed.
  await db.exec('revoke all on function public.easy_lite_pull(text,bigint),public.easy_lite_push(text,jsonb) from public,anon,authenticated,service_role')
  await as(A);assert.equal((await pull(rooms[0])).length,2);await assert.rejects(()=>oldPull(rooms[0]))
  await as(C);await assert.rejects(()=>oldPull(rooms[0]));await assert.rejects(()=>pull(rooms[0]))
  await as(null,'anon');await assert.rejects(()=>oldPush(rooms[0],[source('bad','坏')]))
 })
 console.log(n+' synthetic SQL test groups passed (single connection; no hosted concurrency claim)')
}finally{await db.close()}
