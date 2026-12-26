// PGlite synthetic authority/ACL fixture; no hosted credentials or data.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const {PGlite}=await import(process.env.PGLITE_PACKAGE||'../lite-v2-db/node_modules/@electric-sql/pglite/dist/index.js')
const db=new PGlite()
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',C='33333333-3333-4333-8333-333333333333',D='44444444-4444-4444-8444-444444444444'
const email=n=>String(n).repeat(64)+'@username.easypro.local'
const as=async(role,user='',valid='true')=>{await db.exec('reset role;set role '+role);await db.query("select set_config('app.uid',$1,false),set_config('app.session',$2,false)",[user,valid])}
const finalize=async(id,e,name)=>(await db.query('select public.easy_v4_username_signup_finalize($1,$2,$3) result',[id,e,name])).rows[0].result
const me=async()=>(await db.query('select public.easy_v2_me() result')).rows[0].result
const allow=async()=>(await db.query('select public.easy_v4_username_allow_registration() result')).rows[0].result
try{
 await db.exec(`
 create role anon;create role authenticated;create role service_role;create schema auth;create schema easy_private;
 create table auth.users(id uuid primary key,email text unique,email_confirmed_at timestamptz,is_anonymous bool default false,raw_user_meta_data jsonb,raw_app_meta_data jsonb);
 create table easy_private.accounts(user_id uuid primary key references auth.users(id),display_name text not null,legacy_profile_id text unique,role text not null default 'member',active bool not null default true,must_change_password bool not null default true,activation_expires_at timestamptz);
 create table easy_private.account_items(owner_id uuid references easy_private.accounts(user_id),kind text,item_id text,payload jsonb,deleted bool,seq bigint,updated_at timestamptz,primary key(owner_id,kind,item_id));
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
 create function easy_private.current_session() returns bool language sql stable security definer set search_path='' as $$select current_setting('app.session',true)='true'$$;
 create function public.easy_v2_me() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('user_id',a.user_id,'name',a.display_name,'role',a.role,'legacy_profile_id',a.legacy_profile_id,'must_change_password',a.must_change_password,'activation_expired',a.must_change_password and a.activation_expires_at<=now()) from easy_private.accounts a where a.user_id=auth.uid() and a.active and easy_private.current_session()$$;
 revoke all on function public.easy_v2_me() from public,anon,service_role;grant execute on function public.easy_v2_me() to authenticated;
 revoke all on schema auth,easy_private from public,anon,authenticated,service_role;
 `)
 await db.query("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values($1,'legacy@example.invalid',now(),'{}','{}'),($2,$5,now(),'{}',$6),($3,$7,now(),$8,'{}'),($4,$9,now(),'{}',$6)",[A,B,C,D,email(2),JSON.stringify({easy_username_v4:'小王abc'}),email(3),JSON.stringify({easy_username_v4:'小王abc'}),email(4)])
 await db.query("insert into easy_private.accounts(user_id,display_name,role,legacy_profile_id,must_change_password) values($1,'何','owner','legacy-profile',false)",[A])
 await db.query("insert into easy_private.account_items values($1,'profile','legacy-profile','{\"name\":\"何\"}',false,1,now())",[A])
 await as('authenticated',A);const before=await me()
 await db.exec('reset role')
 await db.exec(await readFile(new URL('../../supabase/easy_v4_lite_username.sql',import.meta.url),'utf8'))
 await db.exec(await readFile(new URL('../../supabase/easy_v4_lite_username_lookup.sql',import.meta.url),'utf8'))
 await as('authenticated',A);assert.deepEqual(await me(),before);assert(!Object.hasOwn(await me(),'account_name'))
 for(const role of ['anon','authenticated']){
  await as(role,A);await assert.rejects(()=>finalize(B,email(2),'小王abc'));await assert.rejects(()=>allow());await assert.rejects(()=>db.query("select public.easy_v4_username_lookup('小王abc')"))
 }
 await as('service_role');assert.equal(await allow(),true)
 await assert.rejects(()=>finalize(C,email(3),'小王abc')) // user_metadata forged
 await assert.rejects(()=>finalize(A,'legacy@example.invalid','何何')) // no old adoption
 await assert.rejects(()=>finalize(B,email(2),'小王ＡＢＣ')) // noncanonical
 assert.deepEqual(await finalize(B,email(2),'小王abc'),{user_id:B,created:true})
 assert.deepEqual(await finalize(B,email(2),'小王abc'),{user_id:B,created:false})
 await assert.rejects(()=>finalize(D,email(4),'小王abc')) // duplicate unique name must rollback account
 await as('authenticated',B);assert.equal((await me()).account_name,'小王abc');assert.equal((await me()).role,'member')
 await assert.rejects(()=>db.query('select * from easy_private.lite_username_accounts'))
 await as('authenticated',B,'false');assert.equal(await me(),null)
 await db.exec('reset role')
 const rows=(await db.query('select user_id,display_name,role,legacy_profile_id from easy_private.accounts order by user_id')).rows
 assert.deepEqual(rows,[{user_id:A,display_name:'何',role:'owner',legacy_profile_id:'legacy-profile'},{user_id:B,display_name:'小王abc',role:'member',legacy_profile_id:null}])
 await db.query("update easy_private.accounts set display_name='改名' where user_id=$1",[B])
 await as('authenticated',B);assert.equal((await me()).account_name,'小王abc');assert.equal((await me()).name,'改名')
 await as('service_role');assert.equal((await db.query("select public.easy_v4_username_lookup('小王abc') result")).rows[0].result,email(2));assert.equal((await db.query("select public.easy_v4_username_lookup('unknown') result")).rows[0].result,null);for(let i=1;i<30;i++)assert.equal(await allow(),true);assert.equal(await allow(),false)
 await assert.rejects(()=>db.query('select * from easy_private.lite_username_accounts'))
 console.log('PASS username migration: legacy exact, service-only finalize, trusted metadata, duplicate rollback, immutable username, role isolation and throttling')
} finally{await db.close()}
