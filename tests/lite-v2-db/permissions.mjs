// Synthetic V2 contract fixture + real PostgreSQL-compatible PGlite SQL.
// No network, production accounts, JWT issuance, REST, or multi-session claims.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
const db=new PGlite()
const A='10000000-0000-4000-8000-000000000001'
const B='20000000-0000-4000-8000-000000000002'
const C='30000000-0000-4000-8000-000000000003'
const D='40000000-0000-4000-8000-000000000004'
const projectData = [
 ['total',15.25,9,false],['plates',5.5,8,true],['dumbbell',7.25,null,false],['assisted',25,6,false],
 ['bar',null,0,false],['body',null,60,false],['body',null,100,false],
]
const base={day:'2026-12-25',movementId:'preset:bench-press',movementName:'测试卧推',equipmentId:'equipment:fixture',mode:'total',weight:17.25,reps:9,perSide:false,note:'测试组'}
const step = async(label,fn)=>{await fn(); console.log('PASS',label)}
async function as(user,role='authenticated',session='valid'){
 await db.exec('reset role; set role '+role)
 await db.query("select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.session',$2,false)",[user||'',session])
}
async function rpc(name,...args){
 return (await db.query('select public.easy_v2_lite_partner_'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as result',args)).rows[0].result
}
const denied = fn => assert.rejects(fn)
try {
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create schema auth; create schema easy_private;
 revoke all on schema easy_private from public, anon, authenticated;
 create function auth.uid() returns uuid language sql stable set search_path='' as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
 $$;
 grant usage on schema auth to authenticated, anon;
 grant execute on function auth.uid() to authenticated, anon;
 create table easy_private.accounts(user_id uuid primary key, active boolean not null default true, must_change_password boolean not null default false);
 create table easy_private.partner_grants(subject_id uuid not null references easy_private.accounts(user_id),
  recorder_id uuid not null references easy_private.accounts(user_id), primary key(subject_id,recorder_id), check(subject_id<>recorder_id));
 create table easy_private.partner_records(owner_id uuid, record_id text, payload jsonb);
 create function easy_private.is_active(p_user uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from easy_private.accounts a where a.user_id=p_user and a.active and not a.must_change_password)
 $$;
 create function easy_private.caller_ready() returns boolean language sql stable security definer set search_path='' as $$
  select current_setting('request.jwt.claim.session',true)='valid' and easy_private.is_active(auth.uid())
 $$;
 create function easy_private.can_record(p_subject uuid,p_recorder uuid) returns boolean language sql stable security definer set search_path='' as $$
  select easy_private.is_active(p_subject) and easy_private.is_active(p_recorder)
    and (p_subject=p_recorder or exists(select 1 from easy_private.partner_grants g where g.subject_id=p_subject and g.recorder_id=p_recorder))
 $$;
 revoke all on all tables in schema easy_private from public,anon,authenticated,service_role;
 revoke all on all functions in schema easy_private from public,anon,authenticated,service_role;
 -- Existing V2 single-direction revoke locks the subject account row.
 create function public.easy_v2_partner_set(p_partner uuid,p_allow boolean) returns void
 language plpgsql security definer set search_path='' as $$
 begin
  if not easy_private.caller_ready() or p_allow is not false then raise exception 'forbidden';end if;
  perform 1 from easy_private.accounts where user_id=auth.uid() for update;
  delete from easy_private.partner_grants where subject_id=auth.uid() and recorder_id=p_partner;
 end $$;
 revoke all on function public.easy_v2_partner_set(uuid,boolean) from public,anon; grant execute on function public.easy_v2_partner_set(uuid,boolean) to authenticated;
 `)
 for(const id of [A,B,C,D])await db.query('insert into easy_private.accounts(user_id) values($1)',[id])
 await db.query("insert into easy_private.partner_records(owner_id,record_id,payload) values($1,'unchanged','{\"a\":1}')",[A])
 const previous=(await db.query("select pg_get_functiondef('public.easy_v2_partner_set(uuid,boolean)'::regprocedure) as body")).rows[0].body
 const previousPrivilege=(await db.query("select has_schema_privilege('authenticated','easy_private','usage') as allowed")).rows[0].allowed
 let migration
 try{migration=await readFile(new URL('../../supabase/easy_v2_lite_partner.sql',import.meta.url),'utf8')}catch(e){if(e.code!=='ENOENT')throw e}
 if(migration)await db.exec(migration)
 await step('auth + directed grant required, reverse or outsider not equivalent',async()=>{
  await as(B);await denied(()=>rpc('submit',A,'no-grant',base))
  await as(null,'anon');await denied(()=>rpc('pull','0',20))
  await as(A,'authenticated','expired');await denied(()=>rpc('pull','0',20))
  await as(A);await denied(()=>rpc('submit',A,'self',base))
  await db.exec('reset role')
  await db.query('insert into easy_private.partner_grants(subject_id,recorder_id) values($1,$2),($1,$3),($4,$2)',[A,B,C,D])
  // Result is directed: B can record A, A cannot record B.
  await as(A);await denied(()=>rpc('submit',B,'reverse',base))
  await as(D);await denied(()=>rpc('submit',A,'outsider',base))
 })
 let ids=[]
 await step('all native metric modes, custom/opaque IDs, Unicode and null/zero preserved exactly',async()=>{
  await as(B)
  for(let i=0;i<projectData.length;i++){
   const [mode,weight,reps,perSide]=projectData[i]
   const payload={...base,movementId:'custom:动作:'+i,equipmentId:i%2?'':'equipment:非数字',mode,weight,reps,perSide}
   const first=await rpc('submit',A,'record:'+i,payload)
   assert.equal(first.owner_id,A);assert.match(first.entry_id,/^lite-partner:[0-9a-f-]{36}$/);assert.equal(first.duplicate,false)
   const duplicate=await rpc('submit',A,'record:'+i,payload)
   assert.deepEqual(duplicate,{...first,duplicate:true})
   await denied(()=>rpc('submit',A,'record:'+i,{...payload,note:'changed'}))
   ids.push({id:first.entry_id,payload})
  }
  // Identical numbers are not an idempotency key: intentionally recording the
  // same action twice must produce two distinct receipt IDs for the same helper.
  const sameA=await rpc('submit',A,'same-numbers:1',base)
  const sameB=await rpc('submit',A,'same-numbers:2',base)
  assert.notEqual(sameA.entry_id,sameB.entry_id)
  assert.deepEqual(await rpc('submit',A,'same-numbers:1',base),{...sameA,duplicate:true})
  ids.push({id:sameA.entry_id,payload:base},{id:sameB.entry_id,payload:base})
  // Independent helpers can use an identical local client ID for this owner.
  await as(C); const other=await rpc('submit',A,'record:0',base)
  assert.notEqual(other.entry_id,ids[0].id);ids.push({id:other.entry_id,payload:base})
 })
 await step('malformed fields and body/identity/health metadata never enter inbox',async()=>{
  await as(B)
  const bad=[{...base,profileId:'forged'},{...base,owner_id:A},{...base,recorded_by:C},{...base,created_by:C},{...base,healthDays:{}},{...base,set:{weight:70}},{...base,id:'forged'},
   {...base,day:'2026-02-30'},{...base,day:'0000-12-25'},{...base,mode:'x'},{...base,weight:-1},{...base,reps:-1},
   {...base,reps:1.25},{...base,reps:9007199254740992},{...base,weight:null,reps:null},{...base,mode:'body',weight:1},
   {...base,movementId:' '},{...base,movementName:1},{...base,perSide:1},{...base,note:'a'.repeat(1001)},
   {...base,weight:'1'},{...base,weight:null,reps:'3'},Object.fromEntries(Object.entries(base).filter(([k])=>k!=='note'))]
  for(let i=0;i<bad.length;i++) await denied(()=>rpc('submit',A,'invalid:'+i,bad[i]))
 })
 await step('owner-bound exact native inbox, canonical string page cursors, no helper history read',async()=>{
  await as(B); const another=await rpc('submit',D,'record:0',base);assert.equal(another.owner_id,D)
  for(const uid of [B,C]){await as(uid);assert.deepEqual(await rpc('pull','0',20),{owner_id:uid,records:[],server_cursor:'0'})}
  await as(D);assert.equal((await rpc('pull','0',20)).records.length,1)
  await as(A);const first=await rpc('pull','0',2);assert.equal(first.owner_id,A)
  assert.equal(first.records.length,2);assert.equal(first.server_cursor,first.records.at(-1).cursor)
  const next=await rpc('pull',first.server_cursor,30);const all=[...first.records,...next.records]
  assert.deepEqual(all.map(r=>r.entry_id),ids.map(x=>x.id))
  for(let i=0;i<all.length;i++){
   const r=all[i];assert.match(r.cursor,/^[1-9][0-9]*$/)
   assert.equal(r.payload.id,r.entry_id);assert.equal(r.payload.createdAt,r.received_at);assert.equal(r.payload.updatedAt,r.received_at)
   assert.equal(r.created_by,i===all.length-1?C:B)
   assert.match(r.received_at,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
   const {id,createdAt,updatedAt,...native}=r.payload;assert.deepEqual(native,ids[i].payload)
  }
  assert.deepEqual(await rpc('pull',next.server_cursor,20),{owner_id:A,records:[],server_cursor:next.server_cursor})
  for(const invalid of ['00','-1','1.0','9223372036854775808'])await denied(()=>rpc('pull',invalid,20))
  await denied(()=>rpc('pull','0',201))
 })
 await step('existing V2 revoke blocks new submits and duplicate replay only for that direction; history remains',async()=>{
  await as(A);await db.query('select public.easy_v2_partner_set($1,false)',[B])
  await as(B);await denied(()=>rpc('submit',A,'after-revoke',base));await denied(()=>rpc('submit',A,'record:0',ids[0].payload))
  // Another grant and owner remain independent.
  await rpc('submit',D,'record:1',base)
  await as(C);await rpc('submit',A,'record:1',base)
  await as(A);assert.equal((await rpc('pull','0',100)).records.length,ids.length+1)
 })
 await step('large PostgreSQL bigint sequence remains exact text; no precision loss or cross-owner retrieval',async()=>{
  await db.exec('reset role')
  await db.query("select setval('easy_private.lite_partner_entries_seq',9007199254740993,true)")
  await as(C);const q=await rpc('submit',A,'large-cursor',base)
  await as(A);const r=await rpc('pull','9007199254740993',1)
  assert.equal(r.server_cursor,'9007199254740994');assert.equal(r.records[0].cursor,'9007199254740994');assert.equal(r.records[0].entry_id,q.entry_id)
  assert.deepEqual(await rpc('pull',r.server_cursor,1),{owner_id:A,records:[],server_cursor:r.server_cursor})
  await as(B);assert.deepEqual(await rpc('pull','9007199254740993',1),{owner_id:B,records:[],server_cursor:'9007199254740993'})
 })
 await step('authorized pair rate cap counts only new records; exact replay remains idempotent at the cap',async()=>{
  await db.exec('reset role')
  // Seed 498 synthetic records to reach 500 alongside D's first two records.
  await db.query("insert into easy_private.lite_partner_entries(owner_id,created_by,client_id,set_data) select $1,$2,'rate-seed:'||g, $3::jsonb from generate_series(1,498) g",[D,B,JSON.stringify(base)])
  await as(B);await denied(()=>rpc('submit',D,'over-cap',base))
  const replay=await rpc('submit',D,'record:0',base);assert.equal(replay.duplicate,true)
 })
 await step('inactive target/helper & expired session blocked; no schema grants or old rows/functions changed',async()=>{
  await db.exec('reset role')
  await db.query('update easy_private.accounts set active=false where user_id=$1',[D]);await as(B)
  await denied(()=>rpc('submit',D,'inactive-target',base))
  await db.exec('reset role'); await db.query('update easy_private.accounts set must_change_password=true where user_id=$1',[C])
  await as(C);await denied(()=>rpc('submit',A,'inactive-helper',base))
  await as(A,'authenticated','expired');await denied(()=>rpc('pull','0',100))
  await as(A)
  await denied(()=>db.query('select * from easy_private.lite_partner_entries'))
  await db.exec('reset role')
  assert.equal((await db.query("select has_schema_privilege('authenticated','easy_private','usage') as allowed")).rows[0].allowed,previousPrivilege)
  assert.equal((await db.query("select pg_get_functiondef('public.easy_v2_partner_set(uuid,boolean)'::regprocedure) as body")).rows[0].body,previous)
  assert.deepEqual((await db.query("select record_id,payload from easy_private.partner_records")).rows,[{record_id:'unchanged',payload:{a:1}}])
  assert.equal((await db.query("select relrowsecurity from pg_class where oid='easy_private.lite_partner_entries'::regclass")).rows[0].relrowsecurity,true)
  assert.equal((await db.query("select has_function_privilege('anon','public.easy_v2_lite_partner_submit(uuid,text,jsonb)','execute') as allowed")).rows[0].allowed,false)
 })
 console.log('PASS all V2 Lite-native SQL synthetic scenarios; actual REST/Auth/concurrency not executed')
} finally {await db.close()}
