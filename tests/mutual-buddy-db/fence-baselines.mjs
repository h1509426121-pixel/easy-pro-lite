// Test the release guard against exactly the two source bodies reviewed:
// local fixture and production with its one standalone lock-order comment.
// No production connections, auth records or credentials.
import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url),'utf8')
const fixture = await read('./fixtures/rehearse-staged-sql.mjs')
const mutual = await read('../../scripts/sql/easy_v2_mutual_buddy.sql')
const fence = await read('../../scripts/sql/easy_v2_mutual_legacy_fence.sql')
const A='11111111-1111-4111-8111-111111111111', B='22222222-2222-4222-8222-222222222222', C='33333333-3333-4333-8333-333333333333'
const substitutions = {
  A,B,C,
  'EMAIL[A]':'a@rehearsal.invalid','EMAIL[B]':'b@rehearsal.invalid','EMAIL[C]':'c@rehearsal.invalid',
  'SID[A]':'a0000000-0000-4000-8000-000000000001','SID[B]':'b0000000-0000-4000-8000-000000000002','SID[C]':'c0000000-0000-4000-8000-000000000003'
}
const match=fixture.match(/const BOOT = `([\s\S]*?)\n`\n/)
assert(match)
const boot=match[1].replace(/\$\{([^}]+)\}/g,(_,name)=>{assert(substitutions[name]);return substitutions[name]})
const lock='  perform 1 from easy_private.accounts where user_id in (actor,subject) order by user_id for update;'
const comment='  -- Lock in canonical order so acceptance cannot race account suspension.'
const readState = async db => (await db.query(`select
  p.prosrc as body, p.proowner::text as owner, p.prosecdef, p.proconfig, p.proacl::text,
  pg_catalog.to_regclass('easy_mutual_private.legacy_token_fences')::text as fence
  from pg_catalog.pg_proc p where p.oid='public.easy_v2_partner_accept(text)'::regprocedure`)).rows[0]
const setBody=(db,body)=>db.exec(`create or replace function public.easy_v2_partner_accept(p_token text) returns void
language plpgsql security definer set search_path='' as \$testbody\$${body}\$testbody\$;`)
const withDb=async fn=>{
 const db=new PGlite()
 try {
  await db.exec(boot)
  await db.exec(await read('./fixtures/easy_v2_partner_link.sql'))
  await db.exec(mutual)
  await fn(db)
 } finally {await db.close()}
}
let n=0
const pass = label => { n++; console.log('PASS',label) }

await withDb(async db=>{
 const base=await readState(db)
 const reject=async(label,mutate,error='LEGACY_ACCEPT_BASELINE_MISMATCH_REVIEW_REQUIRED')=>{
  await db.exec('begin')
  try {
   await mutate()
   await assert.rejects(()=>db.exec(fence),e=>e.message.includes(error))
  } finally {await db.exec('rollback')}
  assert.deepEqual(await readState(db),base)
  pass(label)
 }
 await reject('SEC03 changed active-account check fails closed',()=>setBody(db,base.body.replace('not easy_private.is_active(subject)','false')))
 await reject('SEC04 missing newline after verified line comment cannot swallow canonical lock',()=>setBody(db,base.body.replace(lock,comment+' '+lock.trim())))
 await reject('SEC05 different trusted owner is rejected',()=>db.exec('create role untrusted_owner; alter function public.easy_v2_partner_accept(text) owner to untrusted_owner;'))
 await reject('SEC06 non-definer is rejected',()=>db.exec('alter function public.easy_v2_partner_accept(text) security invoker'))
 await reject('SEC07 non-empty search_path is rejected',()=>db.exec('alter function public.easy_v2_partner_accept(text) set search_path to public'))
 await reject('SEC08 strict flag drift is rejected',()=>db.exec('alter function public.easy_v2_partner_accept(text) strict'))
 await reject('SEC09 parallel-safe flag drift is rejected',()=>db.exec('alter function public.easy_v2_partner_accept(text) parallel safe'))
 await reject('SEC10 extra user trigger is rejected before fence creation',()=>db.exec(`create function easy_private.test_touch() returns trigger language plpgsql as \$touch\$ begin return NEW; end \$touch\$;
 create trigger test_touch before update on easy_private.partner_invites for each row execute function easy_private.test_touch();`),'LEGACY_INVITE_TRIGGERS_REVIEW_REQUIRED')
 await db.exec(fence)
 const migrated=await readState(db)
 assert.match(migrated.body,/Lock in canonical order/)
 assert.equal(migrated.fence,'easy_mutual_private.legacy_token_fences')
 assert.equal(migrated.owner,base.owner);assert.equal(migrated.proacl,base.proacl);assert.deepEqual(migrated.proconfig,base.proconfig)
 pass('SEC01 exact uncommented fixture accepted and metadata/ACL preserved')
})
await withDb(async db=>{
 const source=await readState(db)
 assert(source.body.includes(lock))
 await setBody(db,source.body.replace(lock,comment+'\n'+lock))
 const production=await readState(db)
 assert.equal(production.body,source.body.replace(lock,comment+'\n'+lock))
 await db.exec(fence)
 const migrated=await readState(db)
 assert.equal(migrated.fence,'easy_mutual_private.legacy_token_fences')
 assert.equal(migrated.owner,production.owner);assert.equal(migrated.proacl,production.proacl);assert.deepEqual(migrated.proconfig,production.proconfig)
 assert(migrated.body.includes(comment+'\n'+lock))
 pass('SEC02 exact production-comment body accepted; explanatory comment preserved')
})
assert.equal(n,10)
console.log('All 10 baseline guards passed (local PGlite, synthetic fixture only).')
