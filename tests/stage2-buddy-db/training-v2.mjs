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

 // Use a full local baseline first; migration must not mutate its public function definitions or grants.
 await db.exec('reset role');
 const baseline=(await db.query("select oid::regprocedure::text name, pg_get_functiondef(oid) def, proacl from pg_proc where proname like 'easy_stage2_buddy_%' order by proname")).rows
 await db.exec(await read('../../scripts/sql/easy_stage2_buddy_training_v2.sql'))
 assert.deepEqual((await db.query("select oid::regprocedure::text name,pg_get_functiondef(oid) def,proacl from pg_proc where proname like 'easy_stage2_buddy_%' and proname not like '%_v2' and proname<>'easy_stage2_buddy_training_capability' order by proname")).rows,baseline)
 let slot=JSON.stringify(['scheme:default:'+B,time.weekday,movementId])
 let v2={...payload,planIntentVersion:1,planSlotId:slot,loadContext:'standard-free-weight'}
 await step('additive: exact legacy functions + grants unchanged; v2 capability and unauthorized fenced',async()=>{
  await as(A,'anon');await assert.rejects(()=>rpc('training_capability'));await as(A,'service_role');await assert.rejects(()=>rpc('training_capability'))
  await as(A);assert.equal((await rpc('training_capability')).version,2);assert.equal((await rpc('capability')).version,1)
  await assert.rejects(()=>rpc('today_v2',[B]));await assert.rejects(()=>rpc('submit_v2',[B,'unauthorized',JSON.stringify(v2)]))
  await as(B);const code=(await rpc('code')).code;await as(A);assert.equal((await rpc('claim',[code])).status,'accepted')
  await as(C);await assert.rejects(()=>rpc('today_v2',[B]))
 })
 await step('ignore unresolved, pending/estimated and unrelated load contexts; narrow exact prior carries reps+context',async()=>{
  await push(B,7,[change('set','safe',{...payload,id:'safe',profileId:B,day:time.yesterday,weight:30,reps:7,note:'',loadContext:'standard-free-weight',createdAt:time.yesterday+'T01:00:00.000Z'}),
    change('set','wrong-machine',{...payload,id:'wrong-machine',profileId:B,day:time.yesterday,weight:99,note:'待补',equipmentId:'eq-29',createdAt:time.yesterday+'T02:00:00.000Z'}),
    change('set','unconfirmed',{...payload,id:'unconfirmed',profileId:B,day:time.yesterday,weight:100,note:'待确认',loadContext:'standard-free-weight',createdAt:time.yesterday+'T03:00:00.000Z'})])
  await as(A);const projection=await rpc('today_v2',[B]);assert.equal(projection.plan[0].planSlotId,slot)
  assert.deepEqual(projection.plan[0].previous,{weight:30,reps:7,mode:'total',equipmentId:'',perSide:false,loadContext:'standard-free-weight'})
  assert(!JSON.stringify(projection).includes('secret owner set'));assert(!JSON.stringify(projection).includes('private past note'))
  await push(B,8,[change('set','second-context',{...payload,id:'second-context',profileId:B,day:time.yesterday,weight:15,equipmentId:'eq-28',createdAt:time.yesterday+'T04:00:00.000Z'})])
  await as(A);assert.equal((await rpc('today_v2',[B])).plan[0].previous,null)
 })
 let entry,rev
 await step('new canonical record holds explicit recipient slot/confirmed load; invalid owner/day/slot/context rejected',async()=>{
  await as(A)
  for(const patch of [{planSlotId:JSON.stringify(['scheme:default:'+A,time.weekday,movementId])},{planSlotId:JSON.stringify(['scheme:default:'+B,time.weekday%7+1,movementId])},{planSlotId:JSON.stringify(['scheme:default:'+B,time.weekday,'preset:plank'])},{day:time.yesterday},{planIntentVersion:2},{loadContext:'bad'},{mode:'dumbbell'},{equipmentId:'eq-29'},{profileId:A}])await assert.rejects(()=>rpc('submit_v2',[B,'bad-'+JSON.stringify(patch).length+'-'+Math.random().toString().slice(2),JSON.stringify({...v2,...patch})]))
  const ack=await rpc('submit_v2',[B,'extended-1',JSON.stringify(v2)]);assert.equal(ack.duplicate,false);entry=ack.entry_id
  assert.equal((await rpc('submit_v2',[B,'extended-1',JSON.stringify(v2)])).duplicate,true)
  await assert.rejects(()=>rpc('submit',[B,'old-whitelist',JSON.stringify(v2)]))
  await rpc('submit_v2',[B,'free-1',JSON.stringify({...v2,planSlotId:null})])
  const projection=await rpc('today_v2',[B]);assert.equal(projection.mine.length,2);rev=projection.mine.find(x=>x.id===entry).revision
  await as(B);const owned=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r
  const saved=owned.rows.find(x=>x.id===entry).value;assert.equal(saved.profileId,B);assert.equal(saved.planSlotId,slot);assert.equal(saved.planIntentVersion,1);assert.equal(saved.loadContext,'standard-free-weight')
  assert(owned.rows.some(x=>x.value?.planIntentVersion===1&&x.value.planSlotId===null))
 })
 await step('authorship+CAS edit preserves extended identity, old edit cannot strip fields, owner edit ends access',async()=>{
  await as(A);await assert.rejects(()=>rpc('edit_v2',[B,'owner-today','4','bad-edit',10,6]))
  const ack=await rpc('edit_v2',[B,entry,rev,'edit-ext',22,9]);assert.equal(ack.duplicate,false)
  assert.equal((await rpc('edit_v2',[B,entry,rev,'edit-ext',22,9])).duplicate,true)
  await assert.rejects(()=>rpc('edit_v2',[B,entry,rev,'stale-edit',30,8]));await assert.rejects(()=>rpc('edit',[B,entry,ack.revision,'old-edit',30,8]))
  await as(B);const owned=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r
  const row=owned.rows.find(x=>x.id===entry);assert.equal(row.value.planSlotId,slot);assert.equal(row.value.loadContext,'standard-free-weight');assert.equal(row.value.weight,22)
  await push(B,9,[change('set',entry,{...row.value,weight:25},row.revision)])
  await as(A);await assert.rejects(()=>rpc('edit_v2',[B,entry,ack.revision,'after-owner',26,9]))
 })
 await step('recipient synced day override and selected substitution constrain the current slot, skipped rows excluded',async()=>{
  await as(B);const pulled=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r
  const scheme=pulled.rows.find(x=>x.kind==='scheme'), profile=pulled.rows.find(x=>x.kind==='profile')
  const nextWeekday=time.weekday%7+1, schemeId=scheme.id, alternative='preset:barbell-row'
  const newSlot=JSON.stringify([schemeId,nextWeekday,movementId]),skippedSlot=JSON.stringify([schemeId,nextWeekday,'preset:plank'])
  const plannedDay={isFreeDay:false,moves:[{id:movementId,name:'卧推',target:'3组'},{id:'preset:plank',name:'平板支撑',target:'3组'}]}
  const state={day:time.today,choices:[{schemeId,overrideWeekday:nextWeekday,slots:[{planSlotId:newSlot,skipped:false,alternativeId:alternative},{planSlotId:skippedSlot,skipped:true,alternativeId:''}]}]}
  assert.equal((await push(B,11,[change('scheme',schemeId,{...scheme.value,days:{...scheme.value.days,[nextWeekday]:plannedDay}},scheme.revision),change('profile',B,{...profile.value,dayPlanState:state},profile.revision)])).status,'applied')
  await as(A);const p=await rpc('today_v2',[B]);assert.equal(p.plan.length,1);assert.equal(p.plan[0].movementId,alternative);assert.equal(p.plan[0].planSlotId,newSlot)
  await assert.rejects(()=>rpc('submit_v2',[B,'wrong-old-override',JSON.stringify(v2)]))
  await assert.rejects(()=>rpc('submit_v2',[B,'wrong-current-action',JSON.stringify({...v2,planSlotId:newSlot})]))
  assert.equal((await rpc('submit_v2',[B,'override-valid',JSON.stringify({...v2,movementId:alternative,movementName:'杠铃划船',planSlotId:newSlot})])).duplicate,false)
 })
 await step('plan change and revoke reject new operations without deleting old data',async()=>{
  await as(B);const data=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r
  const plan=data.rows.find(x=>x.kind==='scheme')
  await push(B,10,[change('scheme',plan.id,{...plan.value,days:{[time.weekday]:{isFreeDay:true,moves:[]}}},plan.revision)])
  await as(A);await assert.rejects(()=>rpc('submit_v2',[B,'stale-plan',JSON.stringify(v2)]))
  assert.equal((await rpc('submit_v2',[B,'extended-1',JSON.stringify(v2)])).duplicate,true)
  await as(B);await db.query('select public.easy_v2_mutual_unlink($1)',[A])
  await as(A);await assert.rejects(()=>rpc('today_v2',[B]));await assert.rejects(()=>rpc('submit_v2',[B,'after-revoke',JSON.stringify(v2)]))
  await as(B);const owned=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r;assert.equal(owned.rows.find(x=>x.id===entry).value.weight,25)
 })
 await step('catalog extension admits only declared new names and free weights with all ACLs and other functions unchanged',async()=>{
  await db.exec('reset role')
  const scope="n.nspname in ('easy_stage2_private','easy_private','public')"
  const records=async()=>(await db.query("select p.oid::regprocedure::text name,pg_get_functiondef(p.oid) def,proacl,prosecdef from pg_proc p join pg_namespace n on n.oid=p.pronamespace where "+scope+" and p.prokind='f' order by p.oid::regprocedure::text")).rows
  const before=await records()
  const movements=JSON.parse(await read('../../src/data/presets.json')).trainingPresets
  const extension=await read('../../scripts/sql/easy_stage2_training_catalog_extension.sql')
  await db.exec(extension)
  const after=await records()
  const allowed=['easy_stage2_private.checked_load_context(jsonb)','easy_stage2_private.public_movement_name(text)']
  assert.deepEqual(before.map(({def,...fields})=>fields),after.map(({def,...fields})=>fields))
  assert.deepEqual(before.filter(r=>!allowed.includes(r.name)),after.filter(r=>!allowed.includes(r.name)))
  for(const p of movements){
   assert.equal((await db.query("select easy_stage2_private.public_movement_name($1) v",[p.id])).rows[0].v,p.name)
   const ctx={movementId:p.id,mode:p.mode,equipmentId:'',loadContext:'standard-free-weight'}
   const expected=['barbell-decline-press','dumbbell-front-raise','barbell-close-grip-press','barbell-skull-crusher','sumo-deadlift','dumbbell-squat'].some(slug=>'preset:'+slug===p.id)?'standard-free-weight':null
   assert.equal((await db.query('select easy_stage2_private.checked_load_context($1::jsonb) v',[JSON.stringify(ctx)])).rows[0].v,expected)
  }
  assert.equal((await db.query("select easy_stage2_private.public_movement_name('preset:invented') v")).rows[0].v,null)
  // Re-link two synthetic users, then check all 12 exact IDs are recordable via the
  // actual V2 RPC, while the unauthorized third and unlisted IDs remain denied.
  await as(B);const code=(await rpc('code')).code;await as(A);assert.equal((await rpc('claim',[code])).status,'accepted')
  await as(C);await assert.rejects(()=>rpc('submit_v2',[B,'no-auth-new',JSON.stringify({...v2,movementId:movements[0].id,planSlotId:null})]))
  await as(A);await assert.rejects(()=>rpc('submit_v2',[B,'unknown-new',JSON.stringify({...v2,movementId:'preset:invented',loadContext:'machine:invalid',planSlotId:null})]))
  for(const [i,p] of movements.entries()){
   const standard=['barbell-decline-press','dumbbell-front-raise','barbell-close-grip-press','barbell-skull-crusher','sumo-deadlift','dumbbell-squat'].some(slug=>'preset:'+slug===p.id)
   const row={day:time.today,movementId:p.id,movementName:p.name,equipmentId:'',mode:p.mode,weight:p.mode==='body'?null:20,reps:8,perSide:Boolean(p.perSide),note:'',planIntentVersion:1,planSlotId:null,...(standard?{loadContext:'standard-free-weight'}:{})}
   const ack=await rpc('submit_v2',[B,'catalog-new-'+i,JSON.stringify(row)])
   assert.equal(ack.duplicate,false)
   assert.equal((await rpc('submit_v2',[B,'catalog-new-'+i,JSON.stringify(row)])).duplicate,true)
  }
  await as(B);const saved=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r
  for(const p of movements)assert(saved.rows.some(r=>r.value?.movementId===p.id&&r.value?.movementName===p.name))
 })
 await step('eq-35 and independent rope crunch: production-mirror migration, legacy history, actual V2 shared plan and submit, permissions',async()=>{
  await as(B)
  const owned=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r
  const scheme=owned.rows.find(x=>x.kind==='scheme'),profile=owned.rows.find(x=>x.kind==='profile')
  const profileValue={...profile.value};delete profileValue.dayPlanState
  const catalog=[
   {id:'equipment:eq-35',name:'器械夹胸',pointId:'eq-35',mode:'plates',perSide:false},
   {id:'preset:machine-chest-press',name:'坐姿器械推胸',pointId:'eq-35',mode:'plates',perSide:false},
   {id:'preset:cable-crunch',name:'跪姿绳索卷腹',pointId:'eq-03d',mode:'total',perSide:false},
   {id:'preset:rope-crunch',name:'绳索卷腹',pointId:'eq-03d',mode:'total',perSide:false},
  ]
  const createPayload=m=>({day:time.today,movementId:m.id,movementName:m.name,equipmentId:m.pointId,weight:20,reps:8,mode:m.mode,perSide:m.perSide,note:'',planIntentVersion:1,planSlotId:JSON.stringify([scheme.id,time.weekday,m.id])})
  const legacyRows=[catalog[0],catalog[2]].map((m,i)=>change('set','old-catalog-'+i,{...createPayload(m),id:'old-catalog-'+i,profileId:B,weight:33+i,day:time.yesterday,createdAt:time.yesterday+'T05:00:00.000Z'}))
  assert.equal((await push(B,12,[change('profile',B,profileValue,profile.revision),change('scheme',scheme.id,{...scheme.value,days:{[time.weekday]:{isFreeDay:false,moves:catalog.map(({id,name,pointId})=>({id,name,pointId,target:'3组'}))}}},scheme.revision),...legacyRows])).status,'applied')
  await as(A)
  const beforePlan=await rpc('today_v2',[B])
  assert.equal(beforePlan.plan.length,3);assert(!beforePlan.plan.some(m=>m.movementId==='preset:rope-crunch'))
  await assert.rejects(()=>rpc('submit_v2',[B,'old-catalog-rope',JSON.stringify(createPayload(catalog[3]))]),/INVALID_LITE_MOVEMENT/)
  await assert.rejects(()=>rpc('submit_v2',[B,'old-catalog-chest',JSON.stringify(createPayload(catalog[1]))]),/INVALID_LITE_EQUIPMENT/)

  await db.exec('reset role')
  const records=async()=>(await db.query("select p.oid::text oid,p.oid::regprocedure::text name,pg_get_functiondef(p.oid) def,p.proacl,p.prosecdef,p.provolatile,p.proconfig,p.proowner from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('easy_stage2_private','easy_private','public') and p.prokind='f' order by p.oid::regprocedure::text")).rows
  const before=await records()
  const migration=await read('../../scripts/sql/easy_stage2_catalog_eq35_rope_crunch.sql')
  await db.exec(migration)
  const after=await records()
  const changed=['easy_stage2_private.public_movement_name(text)','easy_stage2_private.station_supports(text,text)']
  assert.deepEqual(before.map(({def,...fields})=>fields),after.map(({def,...fields})=>fields))
  assert.deepEqual(before.filter(r=>!changed.includes(r.name)),after.filter(r=>!changed.includes(r.name)))
  for(const sig of changed)assert.notEqual(before.find(r=>r.name===sig).def,after.find(r=>r.name===sig).def)
  await db.exec(migration);assert.deepEqual(await records(),after)
  const scalar=async(sql,args=[])=>(await db.query(sql,args)).rows[0].v
  assert.equal(await scalar("select easy_stage2_private.training_key('equipment:eq-35') v"),'preset:pec-deck-fly')
  assert.equal(await scalar("select easy_stage2_private.public_movement_name('preset:rope-crunch') v"),'绳索卷腹')
  assert.equal(await scalar("select easy_stage2_private.public_movement_name('preset:cable-crunch') v"),'跪姿绳索卷腹')
  assert.equal(await scalar("select easy_stage2_private.public_movement_name('preset:invented') v"),null)
  assert.equal(await scalar("select easy_stage2_private.station_supports('eq-20','preset:rope-crunch') v"),false)
  assert.equal(await scalar("select easy_stage2_private.station_supports('eq-35','preset:barbell-incline-press') v"),false)
  for(const m of catalog)assert.equal(await scalar('select easy_stage2_private.station_supports($1,$2) v',[m.pointId,m.id]),true)

  await as(C)
  await assert.rejects(()=>rpc('today_v2',[B]))
  await assert.rejects(()=>rpc('submit_v2',[B,'catalog-bad-owner',JSON.stringify(createPayload(catalog[3]))]))
  await as(A)
  await assert.rejects(()=>db.query("select easy_stage2_private.public_movement_name('preset:rope-crunch')"))
  const projected=await rpc('today_v2',[B])
  assert.equal(projected.plan.length,4)
  for(const m of catalog)assert.equal(projected.plan.find(x=>x.movementId===m.id).name,m.name)
  assert.equal(projected.plan.find(x=>x.movementId===catalog[0].id).previous.weight,33)
  assert.equal(projected.plan.find(x=>x.movementId===catalog[2].id).previous.weight,34)
  // Neither new action inherits the old fly or kneeling crunch history.
  assert.equal(projected.plan.find(x=>x.movementId===catalog[1].id).previous,null)
  assert.equal(projected.plan.find(x=>x.movementId===catalog[3].id).previous,null)
  await assert.rejects(()=>rpc('submit_v2',[B,'catalog-wrong-slot',JSON.stringify({...createPayload(catalog[3]),planSlotId:createPayload(catalog[2]).planSlotId})]),/STAGE2_PLAN_CHANGED/)
  await assert.rejects(()=>rpc('submit_v2',[B,'catalog-other-machine',JSON.stringify({...createPayload(catalog[3]),equipmentId:'eq-20'})]),/INVALID_LITE_EQUIPMENT/)
  for(const [i,m] of catalog.entries()){
   const row=createPayload(m),clientId='catalog-eq35-rope-'+i
   const ack=await rpc('submit_v2',[B,clientId,JSON.stringify(row)])
   assert.equal(ack.duplicate,false)
   assert.equal((await rpc('submit_v2',[B,clientId,JSON.stringify(row)])).duplicate,true)
  }
  // Old V1 still accepts its original exact whitelist, and no migration rewrites rows.
  const {planIntentVersion,planSlotId,...oldV1}=createPayload(catalog[2])
  assert.equal((await rpc('submit',[B,'old-client-original-move',JSON.stringify(oldV1)])).duplicate,false)
  await as(B);const saved=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r
  for(const row of legacyRows)assert.deepEqual(saved.rows.find(r=>r.id===row.id).value,row.value)
  for(const m of catalog)assert(saved.rows.some(r=>r.value?.movementId===m.id&&r.value?.movementName===m.name&&r.value?.mode===m.mode&&r.value?.perSide===m.perSide&&r.value?.day===time.today))
 })
 await step('incline dumbbell curl: narrow catalogue extension and owner/ACL checks',async()=>{
  await db.exec('reset role')
  const funcs=async()=>(await db.query("select p.oid::text oid,p.oid::regprocedure::text name,pg_get_functiondef(p.oid) def,p.proacl,p.prosecdef,p.provolatile,p.proconfig,p.proowner from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('easy_stage2_private','easy_private','public') and p.prokind='f' order by p.oid::regprocedure::text")).rows
  const before=await funcs(),migration=await read('../../scripts/sql/easy_stage2_catalog_incline_curl.sql')
  await db.exec(migration);const after=await funcs()
  const changed=['easy_stage2_private.public_movement_name(text)','easy_stage2_private.station_supports(text,text)','easy_stage2_private.checked_load_context(jsonb)']
  assert.deepEqual(before.map(({def,...fields})=>fields),after.map(({def,...fields})=>fields))
  assert.deepEqual(before.filter(r=>!changed.includes(r.name)),after.filter(r=>!changed.includes(r.name)))
  for(const sig of changed)assert.notEqual(before.find(r=>r.name===sig).def,after.find(r=>r.name===sig).def)
  await db.exec(migration);assert.deepEqual(await funcs(),after)
  const id='preset:dumbbell-incline-curl',scalar=async(sql,args=[])=>(await db.query(sql,args)).rows[0].v
  assert.equal(await scalar('select easy_stage2_private.public_movement_name($1) v',[id]),'上斜哑铃弯举')
  for(const station of ['eq-31','eq-33c'])assert.equal(await scalar('select easy_stage2_private.station_supports($1,$2) v',[station,id]),true)
  assert.equal(await scalar('select easy_stage2_private.station_supports($1,$2) v',['eq-20',id]),false)
  assert.equal(await scalar('select easy_stage2_private.training_key($1) v',[id]),id)
  assert.equal(await scalar('select easy_stage2_private.checked_load_context($1::jsonb) v',[JSON.stringify({movementId:id,mode:'dumbbell',equipmentId:'',loadContext:'standard-free-weight'})]),'standard-free-weight')
  await as(B)
  const pull=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r
  const scheme=pull.rows.find(r=>r.kind==='scheme'&&r.value?.active)
  assert(scheme)
  assert.equal((await push(B,13,[change('scheme',scheme.id,{...scheme.value,days:{[time.weekday]:{isFreeDay:false,moves:[{id,name:'上斜哑铃弯举',pointId:'eq-33c',target:'3组'}]}}},scheme.revision)])).status,'applied')
  const payload={day:time.today,movementId:id,movementName:'上斜哑铃弯举',equipmentId:'eq-33c',weight:10,reps:10,mode:'dumbbell',perSide:false,note:'',planIntentVersion:1,planSlotId:JSON.stringify([scheme.id,time.weekday,id])}
  await as(C);await assert.rejects(()=>rpc('submit_v2',[B,'incline-unauthorized',JSON.stringify(payload)]))
  await as(A);await assert.rejects(()=>rpc('submit_v2',[B,'incline-wrong-station',JSON.stringify({...payload,equipmentId:'eq-20'})]),/INVALID_LITE_EQUIPMENT/)
  assert.equal((await rpc('submit_v2',[B,'incline-curl-synthetic',JSON.stringify(payload)])).duplicate,false)
  await as(B);const saved=(await db.query("select public.easy_v4_lite_sync_pull('0',null) r")).rows[0].r
  assert(saved.rows.some(r=>r.value?.movementId===id&&r.value?.equipmentId==='eq-33c'&&r.value?.mode==='dumbbell'&&r.value?.weight===10))
 })
 console.log('STAGE2 V2 SQL LOCAL 9/9 PASS')
}finally{await db.close()}
