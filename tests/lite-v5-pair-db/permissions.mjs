import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const {PGlite}=await import(process.env.PGLITE_PACKAGE||'@electric-sql/pglite')
const db=new PGlite()
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',C='33333333-3333-4333-8333-333333333333',P='44444444-4444-4444-8444-444444444444'
const sessions={[A]:'a1111111-1111-4111-8111-111111111111',[B]:'a2222222-2222-4222-8222-222222222222',[C]:'a3333333-3333-4333-8333-333333333333'}
const room='fixture-original-room',outside='fixture-other-room',stamp='2026-12-29T11:00:00Z'
const as=async(user,role='authenticated',session=sessions[user],anonymous=false)=>{
 await db.exec('reset role; set role '+role)
 await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[user||'',JSON.stringify({session_id:session||'',is_anonymous:anonymous})])
}
const oldPush=async(key,items)=>(await db.query('select public.easy_lite_push($1,$2) v',[key,JSON.stringify(items)])).rows[0].v
const oldPull=async(key)=>(await db.query('select * from public.easy_lite_pull($1,0)',[key])).rows
const info=async()=>(await db.query('select public.easy_v5_pair_info() v')).rows[0].v
const join=async(ids)=>(await db.query('select public.easy_v5_pair_join($1) v',[ids])).rows[0].v
const pull=async(pair=P)=>(await db.query('select * from public.easy_v5_pair_pull($1,0)',[pair])).rows
const push=async(items,pair=P)=>(await db.query('select public.easy_v5_pair_push($1,$2) v',[pair,JSON.stringify(items)])).rows[0].v
const prof=(id,name)=>({kind:'profile',id,updatedAt:stamp,deleted:false,payload:{id,name}})
const set=(id,owner)=>({kind:'set',id,updatedAt:stamp,deleted:false,payload:{id,profileId:owner,weight:20,reps:12}})
try {
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema auth;create schema easy_private;revoke all on schema easy_private from public,anon,authenticated,service_role;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
 create table auth.sessions(id uuid primary key,user_id uuid not null,not_after timestamptz);
 create table easy_private.accounts(user_id uuid primary key,active bool not null default true,must_change_password bool not null default false);
 create function easy_private.caller_ready() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.sessions s where s.user_id=auth.uid() and s.id::text=auth.jwt()->>'session_id' and (s.not_after is null or s.not_after>now())) and exists(select 1 from easy_private.accounts a where a.user_id=auth.uid() and a.active and not a.must_change_password)
 $$;
 revoke all on all functions in schema easy_private from public,anon,authenticated,service_role;
 `)
 for(const id of [A,B,C]){await db.query('insert into easy_private.accounts(user_id) values($1)',[id]);await db.query('insert into auth.sessions(id,user_id) values($1,$2)',[sessions[id],id])}
 await db.exec(await readFile(new URL('../../supabase/easy_lite_sync.sql',import.meta.url),'utf8'))
 await as(null,'anon');await oldPush(room,[prof('A','同名'),prof('B','同名'),set('old-A','A'),set('old-B','B')]);await oldPush(outside,[prof('C','同名')])
 const original=await oldPull(room),other=await oldPull(outside)
 await db.exec('reset role')
 await db.exec(await readFile(new URL('../../supabase/easy_v5_lite_pair_account.sql',import.meta.url),'utf8'))
 await db.exec(await readFile(new URL('../../supabase/easy_v5_lite_pair_ready.sql',import.meta.url),'utf8'))
 await as(A);await assert.rejects(info);await assert.rejects(pull)
 await db.exec('reset role')
 await db.query('insert into easy_private.lite_v5_pair_spaces(pair_id,legacy_room_key) values($1,$2)',[P,room])
 await db.query('insert into easy_private.lite_v5_pair_members(pair_id,user_id,profile_id) values($1,$2,$3),($1,$4,$5)',[P,A,'A',B,'B'])
 await as(A);const before=await info()
 assert.equal(before.pair_id,P);assert.deepEqual(before.profile_ids,['A','B']);assert.equal(before.consented,false);assert.equal(JSON.stringify(before).includes(room),false)
 await assert.rejects(pull);await assert.rejects(()=>join(['A','C']))
 assert.equal((await info()).consented,false)
 await join(['B','A']);assert.deepEqual(await pull(),original);await assert.rejects(()=>pull(C));await assert.rejects(()=>push([set('bad','A')],C))
 await assert.rejects(()=>db.query('select public.easy_v5_pair_ready($1,0)',[P]))
 assert.equal((await db.query('select public.easy_v5_pair_ready($1,$2) ready',[P,original.at(-1).rev])).rows[0].ready,true)
 await push([set('new-A','A')])
 await assert.rejects(()=>push([prof('C','同名')]))
 await assert.rejects(()=>push([set('bad','C')]))
 await as(B);await assert.rejects(pull);await join(['A','B']);const bRows=await pull();assert.equal(bRows.length,5)
 assert.equal((await db.query('select public.easy_v5_pair_ready($1,$2) ready',[P,bRows.at(-1).rev])).rows[0].ready,true)
 for(const [id,role,session,anon] of [[C,'authenticated'],[A,'anon'],[A,'authenticated','invalid'],[A,'authenticated',sessions[A],true]]){
   await as(id,role,session,anon);await assert.rejects(info);await assert.rejects(pull);await assert.rejects(()=>push([set('bad','A')]))
 }
 await as(A);await assert.rejects(()=>db.query('select * from easy_private.lite_v5_pair_spaces'));await assert.rejects(()=>db.query('select * from easy_private.easy_lite_pull_v5_impl($1,0)',[room]))
 // Both members acknowledged in the synthetic DB. The administrator performs
 // a distinct, explicit cutover only after the real-device checks.
 await db.exec('reset role');await db.query('update easy_private.lite_v5_pair_spaces set legacy_closed=true where pair_id=$1',[P])
 for(const role of ['anon','authenticated','service_role']){await as(C,role);await assert.rejects(()=>oldPull(room));await assert.rejects(()=>oldPush(room,[set('bad','B')]))}
 await as(null,'anon');assert.deepEqual(await oldPull(outside),other)
 await as(null,'service_role');assert.deepEqual(await oldPull(outside),other)
 await as(A);assert.equal((await pull()).length,5)
 await as(B);assert.deepEqual(await push([set('new-B','B')]),{applied:1,kept:0})
 await as(A);assert.equal((await pull()).length,6)
 console.log('PASS account-only dual-member access, wrong IDs and outsider denied, preserved rows, private cutover and unrelated room intact')
}finally{await db.close()}
