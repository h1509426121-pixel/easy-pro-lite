import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const {PGlite}=await import(process.env.PGLITE_PACKAGE||'@electric-sql/pglite')
const db=new PGlite()
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',C='33333333-3333-4333-8333-333333333333'
const EMAIL={[A]:'a@stage.invalid',[B]:'b@stage.invalid',[C]:'c@stage.invalid'}
const SID={[A]:'a0000000-0000-4000-8000-000000000001',[B]:'b0000000-0000-4000-8000-000000000002',[C]:'c0000000-0000-4000-8000-000000000003'}
const read=path=>readFile(new URL(path,import.meta.url),'utf8')
const as=async(uid,role='authenticated')=>{await db.exec('reset role;set role '+role);await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[uid||'',JSON.stringify({session_id:SID[uid]||'',is_anonymous:false})])}
const rpc=async(name,args=[])=>{const q=args.map((_,i)=>'$'+(i+1)).join(',');return(await db.query('select public.easy_stage2_buddy_'+name+'('+q+') r',args)).rows[0].r}
const push=async(uid,n,c)=>{await as(uid);return(await db.query('select public.easy_v4_lite_sync_push($1,$2::jsonb) r',['00000000-0000-4000-8000-'+String(n).padStart(12,'0'),JSON.stringify(c)])).rows[0].r}
const change=(kind,id,value,expected='0')=>({kind,id,value,expected,deleted:false})
const step=async(label,fn)=>{await fn();console.log('PASS',label)}
try{
 const rehearsal=await read('../mutual-buddy-db/fixtures/rehearse-staged-sql.mjs'),match=rehearsal.match(/const BOOT = `([\s\S]*?)\n`\n/)
 const values={A,B,C,'EMAIL[A]':EMAIL[A],'EMAIL[B]':EMAIL[B],'EMAIL[C]':EMAIL[C],'SID[A]':SID[A],'SID[B]':SID[B],'SID[C]':SID[C]}
 await db.exec(match[1].replace(/\$\{([^}]+)\}/g,(_,n)=>values[n]))
 await db.exec("delete from easy_private.partner_grants;alter table auth.users add column is_anonymous boolean not null default false;create table easy_private.lite_username_accounts(user_id uuid primary key,account_name text);insert into easy_private.lite_username_accounts select user_id,display_name from easy_private.accounts;")
 for(const path of ['../..//scripts/sql/easy_v2_mutual_buddy.sql','../../supabase/easy_v2_lite_partner.sql','../../supabase/easy_v3_lite_backup.sql','../../supabase/easy_v4_lite_account_sync.sql','../../scripts/sql/easy_stage2_buddy.sql'])await db.exec(await read(path))
 let time=(await db.query("select (now() at time zone 'Asia/Shanghai')::date::text today,((now() at time zone 'Asia/Shanghai')::date-1)::text yesterday,extract(isodow from (now() at time zone 'Asia/Shanghai')::date)::int weekday")).rows[0]
 const movementId='preset:bench-press',payload={day:time.today,movementId,movementName:'卧推',equipmentId:'',mode:'total',weight:20,reps:8,perSide:false,note:'author note'}
 const first=uid=>[change('profile',uid,{id:uid,name:'同名',gymMode:'generic'}),change('scheme','scheme:default:'+uid,{id:'scheme:default:'+uid,profileId:uid,entryType:'planScheme',source:'blank',active:true,name:'自由训练',days:{[time.weekday]:{isFreeDay:false,moves:[{id:movementId,name:'卧推',target:'3组'}]}}})]
 for(const uid of [A,B,C])assert.equal((await push(uid,1,first(uid))).status,'applied')
 await push(B,2,[change('set','previous',{...payload,id:'previous',profileId:B,day:time.yesterday,weight:40,note:'private past note',createdAt:time.yesterday+'T00:00:00.000Z'}),change('set','owner-today',{...payload,id:'owner-today',profileId:B,note:'secret owner set'})])
 let code,entry,rev
 await step('anon, service role, stranger and direct private table fenced',async()=>{
  await as(A,'anon');await assert.rejects(()=>rpc('capability'));await as(A,'service_role');await assert.rejects(()=>rpc('capability'))
  await as(A);assert.equal((await rpc('capability')).version,1);await assert.rejects(()=>db.query('select * from easy_stage2_private.codes'));await assert.rejects(()=>rpc('today',[B]));await assert.rejects(()=>rpc('submit',[B,'new',JSON.stringify(payload)]))
 })
 await step('one-use code, no self claim, cancel invalidates, mutual consent',async()=>{
  await as(B);code=(await rpc('code')).code;assert.equal((await rpc('claim',[code])).status,'not_found')
  await rpc('cancel_code');await as(A);assert.equal((await rpc('claim',[code])).status,'not_found')
  await as(B);code=(await rpc('code')).code;await as(A);assert.equal((await rpc('claim',[code])).status,'accepted')
  await as(C);assert.equal((await rpc('claim',[code])).status,'not_found');await assert.rejects(()=>rpc('today',[B]))
 })
 await step('narrow today projection and no owner or private history rows',async()=>{
  await as(A);const p=await rpc('today',[B]);assert.equal(p.day,time.today);assert.equal(p.plan[0].previous.weight,40);assert.deepEqual(p.mine,[])
  assert(!JSON.stringify(p).includes('private past note'));assert(!JSON.stringify(p).includes('secret owner set'));assert(!JSON.stringify(p).includes('owner-today'))
 })
 await step('canonical record belongs to B, duplicate replay and modified bytes fenced',async()=>{
  await as(A);await assert.rejects(()=>rpc('submit',[B,'unknown-move',JSON.stringify({...payload,movementId:'custom:missing',movementName:'orphan'})]));const ack=await rpc('submit',[B,'stable-1',JSON.stringify(payload)]);entry=ack.entry_id;assert.equal(ack.duplicate,false)
  assert.equal((await rpc('submit',[B,'stable-1',JSON.stringify(payload)])).duplicate,true)
  await assert.rejects(()=>rpc('submit',[B,'stable-1',JSON.stringify({...payload,weight:21})]))
  const p=await rpc('today',[B]);assert.equal(p.mine.length,1);assert.equal(p.mine[0].id,entry);rev=p.mine[0].revision
  await as(B);const owner=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r;assert.equal(owner.rows.find(x=>x.id===entry).value.profileId,B)
  await as(A);const self=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r;assert(!self.rows.some(x=>x.id===entry))
 })
 await step('edit only authored current revision; owner change ends helper edit rights',async()=>{
  await as(A);await assert.rejects(()=>rpc('edit',[B,'owner-today','4','bad',10,6]))
  const next=await rpc('edit',[B,entry,rev,'stable-edit',22,9]);assert.equal(next.duplicate,false)
  assert.equal((await rpc('edit',[B,entry,rev,'stable-edit',22,9])).duplicate,true)
  await assert.rejects(()=>rpc('edit',[B,entry,rev,'stale-edit',30,8]))
  await as(B);const p=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r;const row=p.rows.find(x=>x.id===entry)
  assert.equal(row.value.weight,22);assert.equal(row.value.note,payload.note);assert.equal((await push(B,3,[change('set',entry,{...row.value,weight:25},row.revision)])).status,'applied')
  await as(A);assert.deepEqual((await rpc('today',[B])).mine,[]);await assert.rejects(()=>rpc('edit',[B,entry,next.revision,'after-owner',26,9]))
 })
 await step('revoke denies future read/write and preserves original owner row',async()=>{
  await as(B);await db.query('select public.easy_v2_mutual_unlink($1)',[A])
  await as(A);await assert.rejects(()=>rpc('today',[B]));await assert.rejects(()=>rpc('submit',[B,'after-revoke',JSON.stringify(payload)]))
  await as(B);const p=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r;assert.equal(p.rows.find(x=>x.id===entry).value.weight,25)
 })
 console.log('STAGE2 SQL LOCAL 6/6 PASS')
}finally{await db.close()}
