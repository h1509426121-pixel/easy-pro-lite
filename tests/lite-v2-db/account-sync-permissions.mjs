// In-memory isolated PostgreSQL-compatible test. No HTTP or production records.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const {PGlite}=await import(process.env.PGLITE_PACKAGE||'@electric-sql/pglite')
const db=new PGlite()
const A='10000000-0000-4000-8000-000000000001',B='20000000-0000-4000-8000-000000000002',C='30000000-0000-4000-8000-000000000003'
const op=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const change=(kind,id,value,expected='0',deleted=false)=>({kind,id,value,expected,deleted})
const first=owner=>[
 change('profile',owner,{id:owner,name:'同名',gymMode:'generic'}),
 change('scheme','scheme:default:'+owner,{id:'scheme:default:'+owner,profileId:owner,entryType:'planScheme',source:'blank',active:true,name:'自由训练',days:{}})
]
const row=(id,weight=1,owner=A)=>({id,profileId:owner,day:'2026-12-26',weight,reps:5})
const set=(id,weight=1,expected='0',owner=A)=>change('set',id,row(id,weight,owner),expected)
const deleted=id=>change('set',id,{kind:'set',deleted:true,updatedAt:'2026-12-26T00:00:00.000Z'},'3',true)
async function as(uid,role='authenticated',session='valid',anonymous=false){
 await db.exec('reset role; set role '+role)
 await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.session',$2,false),set_config('request.jwt.claims',$3,false)",[uid||'',session,JSON.stringify({is_anonymous:anonymous})])
}
const pull=async(after='0',head=null)=>(await db.query('select public.easy_v4_lite_sync_pull($1,$2) r',[after,head])).rows[0].r
const push=async(id,c)=>(await db.query('select public.easy_v4_lite_sync_push($1,$2::jsonb) r',[op(id),JSON.stringify(c)])).rows[0].r
const recovery=async()=>(await db.query("select public.easy_v4_lite_sync_recoverable('0') r")).rows[0].r
const deny=fn=>assert.rejects(fn)
const step=async(name,fn)=>{await fn();console.log('PASS',name)}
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
 revoke all on all functions in schema easy_private from public,anon,authenticated,service_role;`)
 for(const id of [A,B,C]){await db.query('insert into auth.users(id) values($1)',[id]);await db.query('insert into easy_private.accounts(user_id) values($1)',[id])}
 for(const file of ['easy_v3_lite_backup.sql','easy_v4_lite_account_sync.sql'])await db.exec(await readFile(new URL('../../supabase/'+file,import.meta.url),'utf8'))
 await step('permissions, session and direct tables are fenced',async()=>{
  await as(null,'anon');await deny(()=>pull());await deny(()=>push(1,first(A)));await deny(()=>recovery())
  await as(A,'service_role');await deny(()=>pull());await as(A,'authenticated','expired');await deny(()=>pull())
  await as(A,'authenticated','valid',true);await deny(()=>pull())
  await as(A);await deny(()=>db.query('select * from easy_private.lite_sync_rows'))
  await deny(()=>push(1,first(B)));assert.equal((await pull()).revision,'0')
 })
 await step('atomic first profile and blank plan; concurrent initializer conflict, isolated B',async()=>{
  await as(A);await deny(()=>push(1,[first(A)[0]]));assert.equal((await pull()).revision,'0')
  let ack=await push(2,first(A));assert.equal(ack.status,'applied');assert.equal(ack.rows.length,2)
  assert.equal((await push(3,first(A))).status,'conflict');assert.equal((await pull()).revision,'2')
  await as(B);assert.equal((await pull()).revision,'0');assert.equal((await push(2,first(B))).status,'applied')
  await deny(()=>push(6,[set('unauthorized')]));assert.equal((await pull()).rows.length,2)
 })
 await step('separate concurrent rows and exact historical ACK, stale edit conflict',async()=>{
  await as(A);assert.equal((await push(4,[set('r')])).rows[0].revision,'3')
  assert.equal((await push(5,[set('other')])).rows[0].revision,'4')
  const replay=await push(4,[set('r')]);assert.equal(replay.status,'already');assert.equal(replay.rows[0].revision,'3')
  await deny(()=>push(4,[set('r',2)]))
  assert.equal((await push(6,[set('r',8,'1')])).status,'conflict')
  assert.equal((await push(7,[set('r',2,'3')])).status,'applied')
  assert.equal((await push(6,[set('r',8,'1')])).status,'conflict')
  const p=await pull('2');assert.equal(p.revision,'5');assert.deepEqual(p.rows.map(r=>r.id),['other','r'])
  await deny(()=>pull('2','4'))
 })
 await step('deletion retained, stale edit cannot resurrect, explicit owner restoration',async()=>{
  await as(A);assert.equal((await push(8,[{...deleted('r'),expected:'5'}])).status,'applied')
  assert.equal((await push(9,[set('r',9,'5')])).status,'conflict')
  const p=await recovery();assert.equal(p.rows.length,1);assert.equal(p.rows[0].value.weight,2)
  await as(B);assert.equal((await recovery()).rows.length,0);await deny(()=>push(8,[set('r',2,'6')]))
  await as(A);assert.equal((await push(10,[set('r',2,'6')])).status,'applied')
  assert.equal((await recovery()).rows.length,0)
 })
 await step('nested credential/owner, invalid date and unverified deletion denied',async()=>{
  await as(A);const before=await pull()
  for(const c of [set('x',1,'0',B),change('set','x',{...row('x'),day:'2026-02-30'}),change('set','x',{...row('x'),nested:{profile_id:B}}),change('set','x',{...row('x'),refresh_token:'forbidden'}),{...deleted('unknown'),expected:'0'},change('profile',B,{id:B,name:'同名'})])await deny(()=>push(11,[c]))
  assert.deepEqual(await pull(),before)
 })
 await step('existing V3 snapshot is not overwritten by V4 initialization',async()=>{
  await as(C);const doc={_schemaVersion:1,profiles:[{id:C,name:'同名'}],movements:[],sets:[],activities:[],sports:[],bodyStats:[],plans:[],correctionBackups:[],_tombstones:{}}
  await db.query('select public.easy_v3_lite_backup_put($1,$2,$3::jsonb)',['0',op(12),JSON.stringify(doc)])
  assert.equal((await pull()).legacy_backup,true);await deny(()=>push(13,first(C)))
 })
 await step('new explicitly scoped training rows round-trip through unchanged V4 and V3 SQL; legacy rows remain intact',async()=>{
  await as(A)
  const before=(await pull()).rows.filter(r=>r.kind==='set')
  const intended={...row('audit2-assigned',0),movementId:'preset:bench-press',movementName:'平板杠铃卧推',equipmentId:'',mode:'total',perSide:false,note:'',planIntentVersion:1,planSlotId:JSON.stringify(['scheme:default:'+A,6,'preset:bench-press']),loadContext:'machine:测试器械'}
  const free={...intended,id:'audit2-free',planSlotId:null,weight:null}
  const ack=await push(14,[change('set',intended.id,intended),change('set',free.id,free)])
  assert.equal(ack.status,'applied')
  const rows=(await pull()).rows.filter(r=>r.kind==='set')
  assert.deepEqual(rows.find(r=>r.id===intended.id).value,intended)
  assert.deepEqual(rows.find(r=>r.id===free.id).value,free)
  assert.deepEqual(rows.filter(r=>!r.id.startsWith('audit2-')),before)
  const replay=await push(14,[change('set',intended.id,intended),change('set',free.id,free)])
  assert.equal(replay.status,'already')
  await as(B);assert.equal((await pull()).rows.some(r=>r.id.startsWith('audit2-')),false)
  await as(C)
  const snapshot={_schemaVersion:1,profiles:[{id:C,name:'同名'}],movements:[],sets:[{...intended,id:'audit2-backup',profileId:C,planSlotId:null}],activities:[],sports:[],bodyStats:[],plans:[],correctionBackups:[],_tombstones:{}}
  const result=(await db.query('select public.easy_v3_lite_backup_put($1,$2,$3::jsonb) r',['1',op(15),JSON.stringify(snapshot)])).rows[0].r
  assert.equal(result.status,'applied')
  const restored=(await db.query('select public.easy_v3_lite_backup_get() r')).rows[0].r
  assert.deepEqual(restored.document,snapshot)
 })
 await step('10k records fit in bounded row pages, no snapshot cap',async()=>{
  await as(B);let count=0
  for(let i=0;i<100;i++){
   const batch=Array.from({length:100},(_,j)=>set('set-'+(i*100+j),3,'0',B))
   const ack=await push(100+i,batch);assert.equal(ack.status,'applied');count+=ack.rows.length
  }
  let after='0',head=null,total=0
  do{const p=await pull(after,head);assert(p.rows.length<=100);head=p.revision;after=p.next;total+=p.rows.length}while(after!==head)
  assert.equal(count,10000);assert.equal(total,10002)
 })
 console.log('All V4 isolated permission/size/CAS checks passed.')
}finally{await db.close()}
