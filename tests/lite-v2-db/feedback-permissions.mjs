// Synthetic PostgreSQL fixture only; no live app records or remote requests.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'

const db = new PGlite()
const fixture = (id) => `10000000-0000-4000-8000-${String(id).padStart(12,'0')}`
const VERSION = '1.0.53'
const WEEK = '2026-12-21'
async function role(name) { await db.exec('reset role; set role '+name) }
const feedback = (id, version=VERSION, category='issue', message='按钮没有反应') => db.query(
  'insert into public.easy_lite_feedback(report_id,app_version,category,message) values($1,$2,$3,$4)',
  [fixture(id),version,category,message])
const usage = (id, metrics={set_open:2,set_save_ok:1,set_seconds:20,set_timed_ok:1}, week=WEEK, version=VERSION) => db.query(
  'insert into public.easy_lite_usage_reports(report_id,app_version,week_start,metrics) values($1,$2,$3,$4::jsonb)',
  [fixture(id),version,week,JSON.stringify(metrics)])
const denied = fn => assert.rejects(fn,e=>e.code==='42501')
const invalid = fn => assert.rejects(fn,e=>['23502','23514','22007','22008','22P02'].includes(e.code))
try {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    -- Mirror permissive default grants, then prove migration revokes them.
    alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
    create table public.training_fixture(id integer primary key,note text);
    insert into public.training_fixture values(1,'untouched');`)
  const migration = await readFile(new URL('../../supabase/easy_lite_feedback_v1.sql',import.meta.url),'utf8')
  await db.exec(migration)
  for (const [r,id] of [['anon',1],['authenticated',2]]) {
    await role(r)
    await feedback(id)
    await usage(id)
    for(const table of ['easy_lite_feedback','easy_lite_usage_reports']) {
      await denied(()=>db.query('select * from public.'+table))
      await denied(()=>db.query('update public.'+table+' set app_version=$1',[VERSION]))
      await denied(()=>db.query('delete from public.'+table))
      await denied(()=>db.query('truncate public.'+table))
    }
    await denied(()=>db.query('insert into public.easy_lite_feedback(report_id,app_version,category,message,received_day) values($1,$2,$3,$4,$5)',[fixture(3),VERSION,'issue','x',WEEK]))
    await denied(()=>db.query(`insert into public.easy_lite_feedback(report_id,app_version,category,message)
      values($1,$2,$3,$4) returning report_id`,[fixture(3),VERSION,'issue','x']))
    await denied(()=>db.query(`insert into public.easy_lite_usage_reports(report_id,app_version,week_start,metrics)
      values($1,$2,$3,'{"set_open":1}') returning report_id`,[fixture(3),VERSION,WEEK]))
    await assert.rejects(()=>feedback(id),e=>e.code==='23505')
    await assert.rejects(()=>usage(id),e=>e.code==='23505')
  }
  console.log('PASS anon and authenticated write-only; no read/update/delete/truncate/RETURNING; duplicate 23505')
  await role('anon')
  for (const [i,args] of [
    [10,['1.0.53-debug','issue','x']],[11,[VERSION,'whatever','x']],[12,[VERSION,'issue','']],
    [13,[VERSION,'issue','   \n\t']],[14,[VERSION,'issue','x'.repeat(1001)]],[15,[null,'issue','x']]
  ]) await invalid(()=>feedback(i,...args))
  const badMetrics=[
    null,[],{}, {set_open:0}, {profile_id:'x'}, {set_open:-1},{set_open:1.5},{set_open:604801},
    {set_open:'1'},{set_open:null},{set_open:true},{set_open:{weight:20}},
    {set_open:1,weight:20},{set_open:604800,set_seconds:604800}
  ]
  for (let i=0;i<badMetrics.length;i++) await invalid(()=>usage(30+i,badMetrics[i]))
  for(const date of ['2026-12-22','infinity','1900-01-01','2100-01-05']) await invalid(()=>usage(80,{set_open:1},date))
  await invalid(()=>usage(81,{set_open:1},WEEK,'1.0.53'.repeat(11)))
  await usage(90,{training_open:1,map_open:1,data_open:1,plan_open:1,set_open:1,set_save_ok:1,set_save_fail:0,set_save_cancel:0,set_clicks:1,set_seconds:1,storage_error:0,sync_error:0})
  console.log('PASS server strict payload rejection + all allowed metrics; nonempty positive aggregate, Monday-only bounded date')
  await db.exec('reset role')
  assert.equal((await db.query('select count(*)::integer as n from public.easy_lite_feedback')).rows[0].n,2)
  assert.equal((await db.query('select count(*)::integer as n from public.easy_lite_usage_reports')).rows[0].n,3)
  const counts=await db.query('select relation, submissions from easy_lite_diagnostics_private.daily_intake order by relation')
  assert.deepEqual(counts.rows,[{relation:'easy_lite_feedback',submissions:2},{relation:'easy_lite_usage_reports',submissions:3}])
  await db.query("update easy_lite_diagnostics_private.daily_intake set submissions=499 where relation='easy_lite_feedback'")
  await role('anon')
  await feedback(99)
  await assert.rejects(()=>feedback(100),e=>e.code==='54000')
  await usage(100,{set_open:1})
  await db.exec('reset role')
  assert.equal((await db.query('select count(*)::integer as n from public.easy_lite_feedback')).rows[0].n,3)
  assert.equal((await db.query("select submissions from easy_lite_diagnostics_private.daily_intake where relation='easy_lite_feedback'")).rows[0].submissions,500)
  assert.deepEqual((await db.query('select * from public.training_fixture')).rows,[{id:1,note:'untouched'}])
  console.log('PASS admin reads accepted rows; failed/duplicate writes do not consume quota; independent daily quota; existing training table unchanged')
} finally {await db.close()}
