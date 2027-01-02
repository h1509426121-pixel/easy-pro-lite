import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const {PGlite}=await import(process.env.PGLITE_PACKAGE||'@electric-sql/pglite')
const db=new PGlite(), A='10000000-0000-4000-8000-000000000001',B='20000000-0000-4000-8000-000000000002',day='2027-01-02'
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0')
const op=(n,patch={},waterDelta=0,extra={})=>({id:id(n),date:day,patch,waterDelta,updatedAt:100+n,...extra})
async function as(uid,role='authenticated',session='valid',anonymous=false){
 await db.exec('reset role; set role '+role)
 await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.session',$2,false),set_config('request.jwt.claims',$3,false)",[uid||'',session,JSON.stringify({is_anonymous:anonymous})])
}
const pull=async(after='0')=>(await db.query('select public.easy_lite_nutrition_pull($1) r',[after])).rows[0].r
const push=async(o)=>(await db.query('select public.easy_lite_nutrition_push($1::jsonb) r',[JSON.stringify(o)])).rows[0].r
const deny=fn=>assert.rejects(fn)
try{
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create schema auth; create schema easy_private;
 create table auth.users(id uuid primary key,is_anonymous boolean not null default false);
 create function auth.uid() returns uuid language sql stable set search_path='' as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable set search_path='' as $$select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)$$;
 grant usage on schema auth to anon,authenticated,service_role;
 create table easy_private.accounts(user_id uuid primary key references auth.users(id), legacy_profile_id text unique, active boolean not null default true, must_change_password boolean not null default false);
 create function easy_private.caller_ready() returns boolean language sql stable security definer set search_path='' as $$select current_setting('request.jwt.claim.session',true)='valid' and exists(select 1 from easy_private.accounts where user_id=auth.uid() and active and not must_change_password)$$;
 revoke all on schema easy_private from public,anon,authenticated,service_role;`)
 for(const uid of [A,B]){await db.query('insert into auth.users(id) values($1)',[uid]);await db.query('insert into easy_private.accounts(user_id) values($1)',[uid])}
 for(const file of ['easy_v3_lite_backup.sql','easy_lite_nutrition_v1.sql'])await db.exec(await readFile(new URL('../../supabase/'+file,import.meta.url),'utf8'))
 await as(null,'anon');await deny(()=>pull());await deny(()=>push(op(1,{'meals.breakfast':'standard'})))
 await as(A,'service_role');await deny(()=>pull())
 await as(A,'authenticated','expired');await deny(()=>pull())
 await as(A,'authenticated','valid',true);await deny(()=>pull())
 await as(A);await deny(()=>db.query('select * from easy_private.lite_nutrition_logs'))
 console.log('PASS no direct table, anon, expired, service role or anonymous access')
 const first=await push(op(1,{'meals.breakfast':'standard'},500));assert.equal(first.row.fields.waterMl,500)
 const second=await push(op(2,{'supplements.creatine':true},500));assert.deepEqual(second.row.fields,{'meals.breakfast':'standard','supplements.creatine':true,waterMl:1000})
 assert.equal((await push(op(1,{'meals.breakfast':'standard'},500))).row.fields.waterMl,1000)
 await deny(()=>push(op(1,{'meals.breakfast':'skipped'},500)))
 assert.equal((await pull('0')).next,'2')
 await as(B);assert.equal((await pull()).rows.length,0);assert.equal((await push(op(1,{'meals.breakfast':'skipped'}))).row.fields['meals.breakfast'],'skipped')
 await as(A);assert.equal((await pull()).rows[0].fields['meals.breakfast'],'standard')
 console.log('PASS separate fields, water idempotency, owner isolation')
 for(const bad of [op(3,{owner_id:B}),op(3,{'supplements.wheyScoops':3}),op(3,{},13),op(3,{},0,{date:'2027-02-30'}),op(3,{'meals.breakfast':'bad'}),op(3,{waterMl:500}),op(3,{'dayTypeManualOverride':true})])await deny(()=>push(bad))
 const restore=await push(op(4,{'meals.breakfast':'skipped'},500,{onlyIfMissing:true}));assert.equal(restore.row.fields['meals.breakfast'],'standard');assert.equal(restore.row.fields.waterMl,1000)
 assert.equal((await pull('2')).rows.length,0)
 const evidence={mealKey:'standard|balanced|chicken|0|0|0|0',wheyScoops:0,foodProteinG:100,wheyProteinG:24,calciumMg:800,sodiumMg:1200}
 assert.deepEqual((await push(op(5,{estimate:evidence}))).row.fields.estimate,evidence)
 for(const invalid of [{...evidence,owner_id:B},{...evidence,foodProteinG:-1},{...evidence,wheyProteinG:0},{...evidence,sodiumMg:50001},{...evidence,calciumMg:12.1}])await deny(()=>push(op(6,{estimate:invalid})))
 assert.equal((await push(op(7,{estimate:null}))).row.fields.estimate,null)
 console.log('PASS malformed input, safe restore and revision cursor, estimate payload validation')
 await db.exec('reset role')
 const policies=(await db.query("select tablename,permissive,qual,with_check from pg_policies where schemaname='easy_private' and tablename like 'lite_nutrition_%'")).rows
 assert.equal(policies.length,3);assert.ok(policies.every(p=>p.permissive==='RESTRICTIVE'&&p.qual.includes('auth.uid()')&&p.with_check.includes('auth.uid()')))
 const migrationPath=new URL('../../supabase/migrations/20270102113000_nutrition_phase1.sql',import.meta.url)
 assert.equal(await readFile(migrationPath,'utf8'),await readFile(new URL('../../supabase/easy_lite_nutrition_v1.sql',import.meta.url),'utf8'))
 const rollbackDir='../../supabase/migrations/rollback/20270102113000_nutrition_phase1_'
 await db.exec(await readFile(new URL(rollbackDir+'pause.sql',import.meta.url),'utf8'))
 await as(A);await deny(()=>pull());await db.exec('reset role')
 await deny(async()=>db.exec(await readFile(new URL(rollbackDir+'empty_only.sql',import.meta.url),'utf8')))
 await db.exec('rollback')
 assert.equal((await db.query('select count(*)::integer n from easy_private.lite_nutrition_logs')).rows[0].n,2)
 console.log('PASS restrictive UID policies, mirror exact, pause preserves data and empty rollback refuses data')
 // Only on this disposable synthetic PGlite fixture: prove the empty schema rollback.
 await db.exec('truncate easy_private.lite_nutrition_receipts,easy_private.lite_nutrition_logs,easy_private.lite_nutrition_heads')
 await db.exec(await readFile(new URL(rollbackDir+'empty_only.sql',import.meta.url),'utf8'))
 assert.equal((await db.query("select to_regclass('easy_private.lite_nutrition_logs') as x")).rows[0].x,null)
 assert.equal((await db.query('select count(*)::integer n from easy_private.accounts')).rows[0].n,2)
 console.log('PASS empty schema uninstall preserves existing accounts')
}finally{await db.close()}
