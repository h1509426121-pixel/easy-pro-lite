// Real local Postgres-compatible PGlite execution with synthetic roles/accounts.
// No production access, real sessions/JWT issuance or PostgREST is simulated.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const {PGlite}=await import(process.env.PGLITE_PACKAGE||'@electric-sql/pglite')
const db=new PGlite()
const A='11111111-1111-4111-8111-111111111111', B='22222222-2222-4222-8222-222222222222', C='33333333-3333-4333-8333-333333333333'
const step=async(label,fn)=>{await fn();console.log('PASS',label)}
const as=async(user,role='authenticated',session='valid',anonymous=false)=>{
 await db.exec('reset role; set role '+role)
 await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.session',$2,false),set_config('request.jwt.claims',$3,false)",[user||'',session,JSON.stringify({is_anonymous:anonymous})])
}
const rpc=async(name)=>(await db.query('select public.easy_v3_lite_set_name($1) result',[name])).rows[0].result
const inspect=async()=>{await db.exec('reset role');return (await db.query('select user_id,display_name,role,active,legacy_profile_id from easy_private.accounts order by user_id')).rows}
try{
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create schema auth; create schema easy_private;
 revoke all on schema easy_private from public,anon,authenticated,service_role;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
 create table easy_private.accounts(user_id uuid primary key,display_name text not null,role text not null default 'member',active bool not null default true,must_change_password bool not null default false,legacy_profile_id text);
 create table easy_private.account_items(owner_id uuid,payload jsonb);
 create function easy_private.caller_ready() returns boolean language sql stable security definer set search_path='' as $$
  select current_setting('request.jwt.claim.session',true)='valid' and exists(select 1 from easy_private.accounts a where a.user_id=auth.uid() and a.active and not a.must_change_password)
 $$;
 revoke all on all tables in schema easy_private from public,anon,authenticated,service_role;
 revoke all on all functions in schema easy_private from public,anon,authenticated,service_role;
 `)
 await db.query("insert into easy_private.accounts(user_id,display_name,role,legacy_profile_id) values($1,'甲','owner','legacyA'),($2,'乙','member','legacyB'),($3,'测试','member',null)",[A,B,C])
 await db.query("insert into easy_private.account_items(owner_id,payload) values($1,'{\"name\":\"旧 Pro 档案\"}')",[A])
 await db.exec(await readFile(new URL('../../supabase/easy_v3_lite_name.sql',import.meta.url),'utf8'))
 await step('only active authenticated owner can change own display label; no old Pro document writes',async()=>{
  await as(A);assert.deepEqual(await rpc('  悠悠🏋️  '),{owner_id:A,display_name:'悠悠🏋️'})
  assert.deepEqual(await rpc('　悠悠🏋️　'),{owner_id:A,display_name:'悠悠🏋️'})
  const rows=await inspect()
  assert.deepEqual(rows.map(x=>x.display_name),['悠悠🏋️','乙','测试'])
  assert.deepEqual(rows.map(x=>[x.role,x.legacy_profile_id]),[['owner','legacyA'],['member','legacyB'],['member',null]])
  assert.equal((await db.query('select payload from easy_private.account_items')).rows[0].payload.name,'旧 Pro 档案')
 })
 await step('anonymous, service role, expired session, anonymous authenticated, absent/suspended account denied',async()=>{
  for(const [uid,role,session,anonymous] of [[A,'anon'],[A,'service_role'],[A,'authenticated','expired'],[A,'authenticated','valid',true],['44444444-4444-4444-8444-444444444444','authenticated']]){
   await as(uid,role,session,anonymous);await assert.rejects(()=>rpc('攻击'))
  }
  await db.exec('reset role')
  await db.query('update easy_private.accounts set active=false where user_id=$1',[C])
  await as(C);await assert.rejects(()=>rpc('暂停账号'))
  await db.exec('reset role')
  await db.query('update easy_private.accounts set active=true,must_change_password=true where user_id=$1',[C])
  await as(C);await assert.rejects(()=>rpc('待激活'))
 })
 await step('input limits/control, whitespace, invisible formatting; no duplicate-name identity equivalence',async()=>{
  await as(B)
  for(const invalid of [null,' ','　','x\n','x\u200b','\u202e恶意','a'.repeat(41),'🏋'.repeat(41)])await assert.rejects(()=>rpc(invalid))
  assert.deepEqual(await rpc('悠悠🏋️'),{owner_id:B,display_name:'悠悠🏋️'})
  await assert.rejects(()=>db.query("update easy_private.accounts set active=false where user_id=$1",[A]))
  assert.equal((await inspect())[0].active,true)
 })
 console.log('3 synthetic SQL test groups passed')
}finally{await db.close()}
