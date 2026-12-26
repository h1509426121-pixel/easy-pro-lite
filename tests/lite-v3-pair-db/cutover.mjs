// Synthetic targeted cutover regression. No hosted credentials or real records.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const {PGlite}=await import(process.env.PGLITE_PACKAGE||'../lite-v2-db/node_modules/@electric-sql/pglite/dist/index.js')
const db=new PGlite()
const A='11111111-1111-4111-8111-111111111111', B='22222222-2222-4222-8222-222222222222', C='33333333-3333-4333-8333-333333333333', D='44444444-4444-4444-8444-444444444444'
const session=Object.fromEntries([A,B,C,D].map((id,i)=>[id,`a${i+1}111111-1111-4111-8111-111111111111`]))
const room='synthetic-protected-room', outside='synthetic-other-room', rollback='synthetic-rollback-room'
const t1='2026-12-24T10:00:00.000Z',t2='2026-12-25T10:00:00.000Z',t3='2026-12-26T10:00:00.000Z'
const as=async(user,role='authenticated',sid=session[user],anon=false)=>{
 await db.exec('reset role;set role '+role)
 await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[user||'',JSON.stringify({session_id:sid||'',is_anonymous:anon})])
}
const admin=()=>db.exec('reset role')
const row=(kind,id,payload,updatedAt=t1,deleted=false)=>({kind,id,payload,updatedAt,deleted})
const pull=(r,rev=0,pair=false)=>db.query(`select * from public.${pair?'easy_v3_lite_pair_pull':'easy_lite_pull'}($1,$2)`,[r,rev]).then(x=>x.rows)
const push=(r,items,pair=false)=>db.query(`select public.${pair?'easy_v3_lite_pair_push':'easy_lite_push'}($1,$2) result`,[r,JSON.stringify(items)]).then(x=>x.rows[0].result)
const deny=fn=>assert.rejects(fn,e=>e.code==='42501')
const protect=(r,a=A,b=B,refA='review-A-20261226',refB='review-B-20261226')=>db.query('select easy_private.lite_pair_protect_room($1,$2,$3,$4,$5)',[r,a,b,refA,refB])
const consent=(r,a=A,b=B)=>db.query('insert into easy_private.lite_pair_memberships(room_key,user_id) values($1,$2),($1,$3)',[r,a,b])
const readSQL=file=>readFile(new URL('../../supabase/'+file,import.meta.url),'utf8')
try{
 await db.exec(`
 create role anon; create role authenticated; create role service_role bypassrls;
 alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
 alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
 alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
 create schema auth; create schema easy_private;
 revoke all on schema easy_private from public,anon,authenticated,service_role;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create table auth.users(id uuid primary key,is_anonymous bool not null);
 create table auth.sessions(id uuid primary key,user_id uuid not null,not_after timestamptz);
 create table easy_private.accounts(user_id uuid primary key,display_name text not null,active bool not null default true,must_change_password bool not null default false);
 create function easy_private.caller_ready() returns boolean language sql stable security definer set search_path='' as $$
   select exists(select 1 from auth.sessions s where s.user_id=auth.uid() and s.id::text=auth.jwt()->>'session_id' and (s.not_after is null or s.not_after>pg_catalog.statement_timestamp()))
     and exists(select 1 from easy_private.accounts a where a.user_id=auth.uid() and a.active and not a.must_change_password)$$;
 revoke all on all tables in schema easy_private from public,anon,authenticated,service_role;
 revoke all on all functions in schema easy_private from public,anon,authenticated,service_role;
 `)
 for(const u of [A,B,C,D]){
   await db.query('insert into auth.users values($1,$2)',[u,u===D])
   await db.query('insert into easy_private.accounts(user_id,display_name) values($1,$2)',[u,'same'])
   await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[session[u],u])
 }
 await db.exec(await readSQL('easy_lite_sync.sql'))
 // Deliberately inherited direct grants + an explicit column grant in the fixture.
 await db.exec('grant select(item_id) on public.easy_lite_items to anon')
 await as(null,'anon')
 const original=[row('profile','legacy-profile',{name:'fixture'}),row('set','set-1',{weight:0,reps:12}),row('set','deleted-set',{weight:9})]
 await push(room,original)
 await push(room,[row('set','deleted-set',null,t2,true)])
 await push(outside,[row('profile','outside-profile',{name:'outside'})])
 await push(rollback,[row('profile','rollback-profile',{name:'rollback'})])
 const before=await pull(room), otherBefore=await pull(outside), rollbackBefore=await pull(rollback)
 await admin()
 await db.exec(await readSQL('easy_v3_lite_pair.sql'))
 await db.exec(await readSQL('easy_v3_lite_pair_cutover.sql'))
 assert.equal((await db.query('select count(*)::int n from easy_private.lite_protected_rooms')).rows[0].n,0)
 assert.equal((await db.query('select count(*)::int n from easy_private.lite_pair_memberships')).rows[0].n,0)
 // Reviewed explicit UUID allowlist is separate from a still-unprotected room.
 await as(null,'anon');assert.deepEqual(await pull(room),before)
 await admin();await deny(()=>protect(room))
 await consent(room)
 await deny(()=>protect(room,A,A))
 await deny(()=>protect(room,A,C))
 await deny(()=>protect(room,A,B,'same-ref','same-ref'))
 await db.query('insert into easy_private.lite_pair_memberships(room_key,user_id) values($1,$2)',[room,C])
 await deny(()=>protect(room));await db.query('delete from easy_private.lite_pair_memberships where room_key=$1 and user_id=$2',[room,C])
 await db.query('update auth.users set is_anonymous=true where id=$1',[B]);await deny(()=>protect(room))
 await db.query('update auth.users set is_anonymous=false where id=$1',[B])
 await db.query('update auth.sessions set not_after=now()-interval \'1 day\' where id=$1',[session[B]]);await deny(()=>protect(room))
 await db.query('update auth.sessions set not_after=null where id=$1',[session[B]])
 for (const r of ['anon','authenticated','service_role']) {
   await as(A,r);await deny(()=>protect(room))
   await deny(()=>db.query('insert into easy_private.lite_protected_rooms(room_key,member_a,member_b,approval_ref_a,approval_ref_b) values($1,$2,$3,$4,$5)',[room,A,B,'fixture-ref-1','fixture-ref-2']))
   await deny(()=>db.query('select * from public.easy_lite_items'))
   await deny(()=>db.query('select item_id from public.easy_lite_items'))
   await deny(()=>db.query('select * from easy_private.easy_lite_pull($1,0)',[room]))
 }
 await admin();await protect(room)
 console.log('PASS explicit, distinct, reviewed UUIDs, nonanonymous active sessions, exact pair membership; no automatic room/user seed')
 for(const r of ['anon','authenticated','service_role']){
  await as(A,r);await deny(()=>pull(room));await deny(()=>push(room,[row('set','malicious',{})]))
  assert.deepEqual(await pull(outside),otherBefore)
 }
 // Valid exact pair uses original room, exact record ids/versions/tombstones.
 await as(A);assert.deepEqual(await pull(room,0,true),before)
 await as(B);assert.deepEqual(await pull(room,0,true),before)
 assert.deepEqual(await push(room,[row('set','deleted-set',{weight:9})],true),{applied:0,kept:1})
 assert.deepEqual(await push(room,[row('set','set-1',{weight:10,reps:1},t3)],true),{applied:1,kept:0})
 const increment=await pull(room,before.at(-1).rev,true)
 assert.equal(increment.length,1);assert.equal(increment[0].item_id,'set-1')
 assert.deepEqual((await pull(room,0,true)).find(x=>x.item_id==='deleted-set'),before.find(x=>x.item_id==='deleted-set'))
 await as(C);await deny(()=>pull(room,0,true))
 // Even accidental later grant of C does not expand the verified immutable pair.
 await admin();await db.query('insert into easy_private.lite_pair_memberships(room_key,user_id) values($1,$2)',[room,C])
 await as(C);await deny(()=>pull(room,0,true));await deny(()=>push(room,[row('set','bad',{})],true))
 await as(A,'authenticated','stale');await deny(()=>pull(room,0,true))
 await as(A,'authenticated',session[A],true);await deny(()=>push(room,[row('set','bad',{})],true))
 await admin();await db.query('update easy_private.accounts set active=false where user_id=$1',[A])
 await as(A);await deny(()=>pull(room,0,true))
 await admin();await db.query('update easy_private.accounts set active=true where user_id=$1',[A])
 await db.query('delete from auth.sessions where id=$1',[session[A]])
 await as(A);await deny(()=>pull(room,0,true))
 await admin();await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[session[A],A])
 await db.query('delete from easy_private.lite_pair_memberships where room_key=$1 and user_id=$2',[room,B])
 await as(B);await deny(()=>push(room,[row('set','bad',{})],true));await deny(()=>pull(room))
 await as(A);assert.equal((await pull(room,0,true)).length,3)
 console.log('PASS legacy protected route denied to all clients; pair exact original data, incremental revisions, tombstone, stale session, revoke and outsider rejection; other room unchanged')
 await admin();await consent(rollback)
 await db.exec('begin');await protect(rollback);await db.exec('rollback')
 await as(null,'anon');assert.deepEqual(await pull(rollback),rollbackBefore)
 await admin()
 await deny(()=>db.query('delete from easy_private.lite_protected_rooms where room_key=$1',[room]))
 await deny(()=>db.query('update easy_private.lite_protected_rooms set room_key=$1 where room_key=$2',[rollback,room]))
 await as(null,'anon');await deny(()=>pull(room))
 console.log('PASS uncommitted activation rollback preserves untouched legacy rows; committed fence cannot be removed or repointed')
}finally{await db.close()}
