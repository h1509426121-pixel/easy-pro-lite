// Isolated password-recovery authority/transaction tests with synthetic accounts.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const {PGlite}=await import(process.env.PGLITE_PACKAGE||'../lite-v2-db/node_modules/@electric-sql/pglite/dist/index.js')
const db=new PGlite()
const A='11111111-1111-4111-8111-111111111111', B='22222222-2222-4222-8222-222222222222', OLD='33333333-3333-4333-8333-333333333333'
const SA='44444444-4444-4444-8444-444444444444', SB='55555555-5555-4555-8555-555555555555', WRONG='66666666-6666-4666-8666-666666666666'
const as=async role=>db.exec('reset role;set role '+role)
const issue=async(name,retry=false)=>(await db.query('select public.easy_v4_username_issue_reset($1,$2) result',[name,retry])).rows[0].result
const claim=async (token,name='小王')=>(await db.query('select public.easy_v4_username_claim_reset($1,$2) result',[name,token])).rows[0].result
const finish=async(id,rid)=>(await db.query('select public.easy_v4_username_finish_reset($1,$2) result',[id,rid])).rows[0].result
try{
 await db.exec(`
 create role anon;create role authenticated;create role service_role;create schema auth;create schema easy_private;
 create table easy_private.accounts(user_id uuid primary key,active bool not null,must_change_password bool not null);
 create table easy_private.lite_username_accounts(user_id uuid primary key references easy_private.accounts(user_id),account_name text not null unique);
 create table auth.sessions(id uuid primary key,user_id uuid not null);
 create table auth.refresh_tokens(id bigint primary key,user_id varchar,session_id uuid references auth.sessions(id) on delete cascade);
 revoke all on schema auth,easy_private from public,anon,authenticated,service_role;
 `)
 await db.query('insert into easy_private.accounts values($1,true,false),($2,true,false),($3,true,false)',[A,B,OLD])
 await db.query("insert into easy_private.lite_username_accounts values($1,'小王'),($2,'小李')",[A,B])
 await db.query('insert into auth.sessions values($1,$2),($3,$4)',[SA,A,SB,B])
 await db.query('insert into auth.refresh_tokens values(1,$1,$2),(2,$1,null),(3,$3,$4)',[A,SA,B,SB])
 await db.exec(await readFile(new URL('../../supabase/easy_v4_lite_username_reset.sql',import.meta.url),'utf8'))
 for(const role of ['anon','authenticated']){
  await as(role);await assert.rejects(()=>issue('小王'));await assert.rejects(()=>claim('r4.'+'a'.repeat(64)));await assert.rejects(()=>finish(A,WRONG))
 }
 await as('service_role');await assert.rejects(()=>issue('旧账号'))
 const a=await issue('小王'),a2=await issue('小王')
 assert.match(a.token,/^r4\.[0-9a-f]{64}$/)
 assert.notEqual(a.token,a2.token)
 assert.equal(await claim(a.token),null)
 assert.equal(await claim('r4.'+'b'.repeat(64)),null)
 await db.exec('reset role')
 const row=(await db.query('select token_hash,state from easy_private.lite_username_resets where user_id=$1',[A])).rows[0]
 assert.equal(row.state,'issued');assert.equal(row.token_hash.length,32)
 await as('service_role')
 assert.equal(await claim(a2.token,'小李'),null)
 const c=await claim(a2.token);assert.equal(c.user_id,A);assert.equal(await claim(a2.token),null)
 assert.equal(await finish(A,WRONG),false)
 await assert.rejects(()=>issue('小王',true)) // no reissue/unsafe release in flight
 await db.exec('reset role')
 let rows=(await db.query('select user_id,active from easy_private.accounts order by user_id')).rows
 assert.deepEqual(rows,[{user_id:A,active:false},{user_id:B,active:true},{user_id:OLD,active:true}])
 assert.equal((await db.query('select count(*)::int c from auth.sessions where user_id=$1',[A])).rows[0].c,1)
 await as('service_role');assert.equal(await finish(A,c.reset_id),true);assert.equal(await finish(A,c.reset_id),false)
 await db.exec('reset role')
 assert.equal((await db.query('select count(*)::int c from auth.sessions where user_id=$1',[A])).rows[0].c,0)
 assert.equal((await db.query('select count(*)::int c from auth.refresh_tokens where user_id=$1',[A])).rows[0].c,0)
 assert.equal((await db.query('select count(*)::int c from auth.sessions where user_id=$1',[B])).rows[0].c,1)
 assert.equal((await db.query('select active from easy_private.accounts where user_id=$1',[A])).rows[0].active,true)
 // Expiry and interrupted recovery remain fail-closed; a reviewed delayed
 // reissue can be deliberately authorized without resurrecting old sessions.
 await as('service_role');const b=await issue('小李');await db.exec('reset role')
 await db.query("update easy_private.lite_username_resets set expires_at=now()-interval '1 minute' where user_id=$1",[B])
 await as('service_role');assert.equal(await claim(b.token,'小李'),null)
 let b2=await issue('小李');let bc=await claim(b2.token,'小李')
 await db.exec('reset role')
 await db.query("update easy_private.lite_username_resets set claimed_at=now()-interval '21 minutes' where user_id=$1",[B])
 await as('service_role');await assert.rejects(()=>issue('小李',false))
 let b3=await issue('小李',true);assert.equal(await finish(B,bc.reset_id),false);const bc3=await claim(b3.token,'小李');assert.equal(bc3.user_id,B);assert.equal(await finish(B,bc3.reset_id),true)
 console.log('PASS reset migration: authority, one use, expiry, inactive fail-closed, old session/refresh revoke, owner isolation, explicit delayed recovery')
}finally{await db.close()}
