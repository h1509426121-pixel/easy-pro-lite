// Synthetic isolated Postgres-compatible test, never contacts a real service.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
const db=new PGlite()
const A='10000000-0000-4000-8000-000000000001',B='20000000-0000-4000-8000-000000000002',C='30000000-0000-4000-8000-000000000003'
const profileA='verified-legacy-profile-a'
const op=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const stamp='2026-12-26T00:00:00.000Z'
function document(profileId, note='训练记录') {
 return {_schemaVersion:1,profiles:[{id:profileId,name:'同名'}],
 movements:[{id:'custom:运动',name:'运动'}],sets:[{id:'set-1',profileId,day:'2026-12-26',movementId:'custom:运动',weight:3.25,reps:0,note,updatedAt:stamp}],
 activities:[{id:'a1',profileId,movementId:'custom:运动'}],sports:[{id:'sport-1',profileId,day:'2026-12-26',duration:22.25}],
 bodyStats:[{id:'body-1',profileId,day:'2026-12-26',weight:null}],plans:[{id:'scheme-1',profileId,entryType:'planScheme',days:{1:{moves:[{id:'custom:运动'}]}}}],
 correctionBackups:[{entryType:'syncOrphanRecovery',profileId,kind:'set',itemId:'lost',record:{id:'lost',profileId,weight:0}}],
 _tombstones:{old:{kind:'set',deleted:true,updatedAt:stamp}},_syncPending:{'set:set-1':true},_syncVersions:{['profile:'+profileId]:stamp}
 }
}
const dA=document(profileA),dB=document(B)
const step=async (name,run)=>{await run();console.log('PASS',name)}
async function as(uid,role='authenticated',session='valid',anonymous=false){
 await db.exec('reset role; set role '+role)
 await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.session',$2,false),set_config('request.jwt.claims',$3,false)",[uid||'',session,JSON.stringify({is_anonymous:anonymous})])
}
async function get(){return (await db.query('select public.easy_v3_lite_backup_get() r')).rows[0].r}
async function put(rev,id,doc){return (await db.query('select public.easy_v3_lite_backup_put($1,$2,$3::jsonb) r',[rev,id,JSON.stringify(doc)])).rows[0].r}
const denied=fn=>assert.rejects(fn)
try{
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create schema auth; create schema easy_private;
 create table auth.users(id uuid primary key,is_anonymous boolean not null default false);
 create function auth.uid() returns uuid language sql stable set search_path='' as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable set search_path='' as $$select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)$$;
 grant usage on schema auth to anon,authenticated,service_role;
 create table easy_private.accounts(user_id uuid primary key references auth.users(id), legacy_profile_id text unique, active boolean not null default true, must_change_password boolean not null default false);
 create function easy_private.caller_ready() returns boolean language sql stable security definer set search_path='' as $$select current_setting('request.jwt.claim.session',true)='valid' and exists(select 1 from easy_private.accounts where user_id=auth.uid() and active and not must_change_password)$$;
 revoke all on schema easy_private from public,anon,authenticated,service_role;
 revoke all on all tables in schema easy_private from public,anon,authenticated,service_role;
 revoke all on all functions in schema easy_private from public,anon,authenticated,service_role;
 create table easy_private.legacy_unchanged(payload text);
 insert into easy_private.legacy_unchanged values('unchanged');
 create function public.fixture_unchanged() returns text language sql as $$select 'unchanged'::text$$;`)
 for(const id of [A,B,C])await db.query('insert into auth.users(id) values($1)',[id])
 await db.query('insert into easy_private.accounts(user_id,legacy_profile_id) values($1,$2),($3,null),($4,null)',[A,profileA,B,C])
 const previous=(await db.query("select pg_get_functiondef('public.fixture_unchanged()'::regprocedure) d")).rows[0].d
 await db.exec(await readFile(new URL('../../supabase/easy_v3_lite_backup.sql',import.meta.url),'utf8'))
 await step('unauthorized, anonymous, inactive, expired, direct-table access denied',async()=>{
  await as(null,'anon');await denied(()=>get());await denied(()=>put('0',op(1),dA))
  await as(A,'service_role');await denied(()=>get())
  await as(A,'authenticated','expired');await denied(()=>get());await denied(()=>put('0',op(1),dA))
  await as(A,'authenticated','valid',true);await denied(()=>get())
  await db.exec('reset role');await db.query('update auth.users set is_anonymous=true where id=$1',[C])
  await as(C);await denied(()=>get());await denied(()=>put('0',op(1),document(C)))
  await db.exec('reset role');await db.query('update auth.users set is_anonymous=false where id=$1',[C])
  await db.query('update easy_private.accounts set active=false where user_id=$1',[C])
  await as(C);await denied(()=>get());await denied(()=>put('0',op(1),document(C)))
  await as(A);assert.deepEqual(await get(),{owner_id:A,revision:'0',document:null})
  await denied(()=>db.query('select * from easy_private.lite_backup_snapshots'))
  await denied(()=>db.query('select * from easy_private.lite_backup_receipts'))
 })
 await step('exact server-owned profile alias; same nickname cannot read or write another account',async()=>{
  await as(A);await denied(()=>put('0',op(1),document(A)));await denied(()=>put('0',op(1),dB))
  assert.deepEqual(await put('0',op(1),dA),{owner_id:A,revision:'1',status:'applied',operation_id:op(1)})
  assert.deepEqual(await get(),{owner_id:A,revision:'1',document:dA})
  await as(B);assert.deepEqual(await get(),{owner_id:B,revision:'0',document:null})
  await denied(()=>put('0',op(1),dA))
  assert.deepEqual(await put('0',op(1),dB),{owner_id:B,revision:'1',status:'applied',operation_id:op(1)})
 })
 await step('CAS exact receipts; conflicting old/future updates never overwrite or later apply',async()=>{
  await as(A); const next=document(profileA,'第二次')
  assert.deepEqual(await put('1',op(2),next),{owner_id:A,revision:'2',status:'applied',operation_id:op(2)})
  assert.deepEqual(await put('0',op(1),dA),{owner_id:A,revision:'1',status:'already',operation_id:op(1)})
  await denied(()=>put('0',op(1),next));await denied(()=>put('1',op(1),dA))
  const conflict=await put('1',op(3),dA);assert.deepEqual(conflict,{owner_id:A,revision:'2',status:'conflict',operation_id:op(3)})
  assert.equal((await put('3',op(4),dA)).status,'conflict')
  assert.equal((await put('2',op(5),next)).revision,'3')
  assert.equal((await put('3',op(4),dA)).status,'conflict')
  assert.equal((await put('1',op(3),dA)).revision,'3')
  assert.deepEqual((await get()).document,next)
  await as(B);assert.deepEqual((await get()).document,dB)
 })
 await step('schema/recursive owner/credential validation; hostile requests preserve latest snapshot',async()=>{
  await as(A);const before=await get()
  const bad=[
   {...dA,_schemaVersion:2},{...dA,unknown:true},{...dA,profiles:[...dA.profiles,{id:B,name:'同名'}]},
   {...dA,activities:[{id:'a1',profileId:B}]},{...dA,sets:[{...dA.sets[0],profileId:B}]},
   {...dA,sets:[{...dA.sets[0],day:'2026-02-30'}]},{...dA,sets:[{...dA.sets[0],nested:{profile_id:B}}]},
   {...dA,correctionBackups:[{record:{profileId:B}}]},
   {...dA,correctionBackups:[{record:{refresh_token:'not-valid'}}]},
   {...dA,_tombstones:{x:{deleted:false,kind:'set'}}},{...dA,_syncPending:{'wrong:foo':true}},
   {...dA,plans:[{...dA.plans[0],days:{1:{moves:[{id:''}]}}}]},
   {...dA,sets:[{...dA.sets[0],note:'x'.repeat(2*1024*1024)}]},
  ]
  for(let i=0;i<bad.length;i++)await denied(()=>put('3',op(100+i),bad[i]))
  for(const rev of ['00','-1','1.0','9223372036854775808'])await denied(()=>put(rev,op(99),dA))
  await denied(()=>put('3',null,dA))
  assert.deepEqual(await get(),before)
 })
 await step('server profile mapping change refuses old snapshot disclosure and update',async()=>{
  await db.exec('reset role');await db.query('update easy_private.accounts set legacy_profile_id=$1 where user_id=$2',['different-profile',A])
  await as(A);await denied(()=>get());await denied(()=>put('3',op(90),document('different-profile')))
  await db.exec('reset role');await db.query('update easy_private.accounts set legacy_profile_id=$1 where user_id=$2',[profileA,A])
  await as(A);assert.equal((await get()).revision,'3')
 })
 await step('deletion survives stale-device save; 64-bit revision serialized as decimal text',async()=>{
  await as(A);const before=await get();const removed={...before.document,sets:[],_syncPending:{'set:set-1':true},
   _tombstones:{...before.document._tombstones,'set-1':{kind:'set',deleted:true,updatedAt:stamp}}}
  assert.equal((await put(before.revision,op(98),removed)).status,'applied')
  assert.equal((await put(before.revision,op(97),before.document)).status,'conflict')
  assert.deepEqual((await get()).document,removed)
  await db.exec('reset role');await db.query("update easy_private.lite_backup_snapshots set revision=9007199254740993 where owner_id=$1",[A])
  await as(A);assert.equal((await get()).revision,'9007199254740993')
  assert.equal((await put('9007199254740993',op(96),removed)).revision,'9007199254740994')
 })
 await step('private RLS, limited functions privileges, existing objects and data unchanged',async()=>{
  await db.exec('reset role')
  for(const table of ['lite_backup_snapshots','lite_backup_receipts']){
   const row=(await db.query('select relrowsecurity from pg_class where oid=$1::regclass',['easy_private.'+table])).rows[0]
   assert.equal(row.relrowsecurity,true)
   for(const role of ['anon','authenticated','service_role'])assert.equal((await db.query("select has_table_privilege($1,$2,'select') allowed",[role,'easy_private.'+table])).rows[0].allowed,false)
  }
  for(const func of ['public.easy_v3_lite_backup_get()','public.easy_v3_lite_backup_put(text,uuid,jsonb)']){
   for(const role of ['anon','authenticated','service_role'])assert.equal((await db.query("select has_function_privilege($1,$2,'execute') allowed",[role,func])).rows[0].allowed,role==='authenticated')
  }
  assert.equal((await db.query("select pg_get_functiondef('public.fixture_unchanged()'::regprocedure) d")).rows[0].d,previous)
  assert.equal((await db.query('select * from easy_private.legacy_unchanged')).rows[0].payload,'unchanged')
 })
 console.log('PASS isolated private whole-document CAS tests (synthetic Auth; actual hosted REST and multi-session concurrency not established)')
}finally{await db.close()}
