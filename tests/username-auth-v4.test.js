import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { normalizeAccountName } from '../src/core/accountName.js'
import { createUsernameAuthHandler, deriveUsernameEmail, validUsernamePassword } from '../supabase/functions/easy-username-auth/username-auth.mjs'
import { createAccountPartnerV2, ACCOUNT_PARTNER_SESSION_KEY } from '../src/core/accountPartnerV2.js'
const A='11111111-1111-4111-8111-111111111111'
const B='22222222-2222-4222-8222-222222222222'
const op='33333333-3333-4333-8333-333333333333'
const secret='a'.repeat(32)
const duplicate=Object.assign(Error('already registered'),{code:'email_exists'})
const handler=overrides=>{
  const calls={deriveEmail:vi.fn(async name=>deriveUsernameEmail(secret,name)),allowRegistration:vi.fn(async()=>true),createUser:vi.fn(async()=>A),verifyPassword:vi.fn(async()=>A),finalize:vi.fn(async()=>({user_id:A,created:true})),...overrides}
  return {calls,run:createUsernameAuthHandler(calls)}
}
const response=(data,status=200)=>({ok:status>=200&&status<300,status,text:async()=>JSON.stringify(data)})
function transport(override=()=>null, usernameEnabled=true){
  const m=new Map(),storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)},calls=[]
  const fetchImpl=vi.fn(async(url,o)=>{
    const u=new URL(url),body=o.body?JSON.parse(o.body):null,path=u.pathname.split('/').at(-1)
    calls.push({path,body,token:o.headers.Authorization})
    const custom=override(path,body);if(custom)return custom
    if(path==='easy-username-auth')return response(body.action==='resolve'?{email:'abc@username.easypro.local'}:{ok:true,status:200})
    if(path==='easy-phone-auth')return response({email:'numerical@example.invalid'})
    if(path==='token')return response({access_token:'access',refresh_token:'refresh',expires_in:3600,user:{id:A}})
    if(path==='user')return response({id:A})
    if(path==='easy_v2_me')return response({user_id:A,name:'初始昵称',must_change_password:false,account_name:'小王abc'})
    throw Error('unexpected route '+path)
  })
  return {client:createAccountPartnerV2({enabled:true,usernameEnabled,storage,fetchImpl}),storage,calls}
}
describe('named V4 account normalization',()=>{
  it('client/server exact shared rule; normalized alias collisions intentionally same namespace',async()=>{
    expect(normalizeAccountName(' 小王ＡＢＣ ')).toBe('小王abc')
    expect(normalizeAccountName('小王abc')).toBe('小王abc')
    expect(await deriveUsernameEmail(secret,'小王ＡＢＣ')).toBe(await deriveUsernameEmail(secret,'小王abc'))
    expect(await deriveUsernameEmail(secret,'小王abc')).not.toBe(await deriveUsernameEmail(secret,'小王abcd'))
    expect(await deriveUsernameEmail(secret,'小王abc')).toMatch(/^[0-9a-f]{64}@username\.easypro\.local$/)
    expect(readFileSync(new URL('../src/core/accountName.js',import.meta.url),'utf8')).toBe(readFileSync(new URL('../supabase/functions/easy-username-auth/accountName.js',import.meta.url),'utf8'))
  })
  it('rejects empty/numeric/legacy email, hidden controls/confusables and oversized names',()=>{
    for(const x of ['','1','1'.repeat(11),'a','小王\n','\u202e小王','a@b.c','αa','小 王','小'.repeat(21),123,null]) expect(normalizeAccountName(x)).toBeNull()
    expect(normalizeAccountName('Ａ-王_2')).toBe('a-王_2')
    expect(validUsernamePassword('abcdefgh')).toBe(true)
    expect(validUsernamePassword('短'.repeat(25))).toBe(false)
    expect(validUsernamePassword('1234567')).toBe(false)
  })
  it('resolve is not existence lookup; new registration never trusts role/owner from body',async()=>{
    const {run,calls}=handler()
    expect(await run({action:'resolve',username:'小王abc'})).toMatchObject({ok:true,status:200,email:expect.any(String)})
    expect(calls.createUser).not.toHaveBeenCalled();expect(calls.finalize).not.toHaveBeenCalled()
    expect(await run({action:'register',username:' 小王ＡＢＣ ',password:'12345678',role:'owner',user_id:B})).toEqual({ok:true,status:200})
    expect(calls.createUser).toHaveBeenCalledWith({email:expect.any(String),username:'小王abc',password:'12345678'})
    expect(calls.finalize).toHaveBeenCalledWith({id:A,email:expect.any(String),username:'小王abc'})
  })
  it('duplicate never resets password; only correct password can repair partial registration, finalized duplicate is taken',async()=>{
    let f=handler({createUser:vi.fn(async()=>{throw duplicate}),verifyPassword:vi.fn(async()=>{throw Error('wrong password')})})
    expect(await f.run({action:'register',username:'小王abc',password:'badwrong'})).toMatchObject({status:409,code:'ACCOUNT_NAME_TAKEN'})
    expect(f.calls.finalize).not.toHaveBeenCalled()
    f=handler({createUser:vi.fn(async()=>{throw duplicate})})
    expect(await f.run({action:'register',username:'小王abc',password:'12345678'})).toMatchObject({status:200})
    expect(f.calls.verifyPassword).toHaveBeenCalledTimes(1)
    f=handler({createUser:vi.fn(async()=>{throw duplicate}),finalize:vi.fn(async()=>({user_id:A,created:false}))})
    expect(await f.run({action:'register',username:'小王abc',password:'12345678'})).toMatchObject({status:409,code:'ACCOUNT_NAME_TAKEN'})
    f=handler({allowRegistration:vi.fn(async()=>false)})
    expect(await f.run({action:'register',username:'小王abc',password:'12345678'})).toMatchObject({status:429})
    expect(f.calls.createUser).not.toHaveBeenCalled()
  })
})
describe('named account transport with stable verified UID',()=>{
  it('explicit register then password grant; login/restoration return canonical server identity, no password stored',async()=>{
    const f=transport()
    expect(await f.client.register('小王ＡＢＣ','12345678')).toMatchObject({user_id:A,account_name:'小王abc'})
    expect(f.calls.map(c=>c.path)).toEqual(['easy-username-auth','easy-username-auth','token','user','easy_v2_me'])
    expect(f.calls[0].body).toEqual({action:'register',username:'小王abc',password:'12345678'})
    expect(f.storage.getItem(ACCOUNT_PARTNER_SESSION_KEY)).not.toContain('12345678')
    expect(await f.client.restore()).toMatchObject({account_name:'小王abc'})
    f.calls.length=0
    await f.client.login('小王ＡＢＣ','12345678')
    expect(f.calls.map(c=>c.path)).toEqual(['easy-username-auth','token','user','easy_v2_me'])
  })
  it('wrong password login never calls register and mismatched returned label never persists',async()=>{
    let f=transport((path)=>path==='token'?response({error_code:'invalid_credentials'},400):null)
    await expect(f.client.login('小王abc','badwrong')).rejects.toMatchObject({code:'INVALID_CREDENTIALS'})
    expect(f.calls[0].body.action).toBe('resolve');expect(f.calls).toHaveLength(2)
    expect(f.storage.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
    f=transport(path=>path==='easy_v2_me'?response({user_id:A,name:'小王abc',must_change_password:false,account_name:'someone'}):null)
    await expect(f.client.login('小王abc','12345678')).rejects.toMatchObject({code:'IDENTITY_MISMATCH'})
    expect(f.storage.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
  })
  it('username path disabled by default binds neither aliases nor registrations; old phone login still uses original endpoint',async()=>{
    const f=transport(path=>path==='easy_v2_me'?response({user_id:A,name:'旧账号',must_change_password:false}):null,false)
    await expect(f.client.register('小王abc','12345678')).rejects.toMatchObject({code:'INVALID_INPUT'})
    expect(f.calls).toHaveLength(0)
    await f.client.login('111 1111-1111','12345678')
    expect(f.calls[0].path).toBe('easy-phone-auth')
    const me=await f.client.restore()
    expect(me).not.toHaveProperty('account_name')
  })
  it('V4 enabled still resolves an existing numeric account without username registration',async()=>{
    const f=transport(path=>path==='easy_v2_me'?response({user_id:A,name:'旧账号',must_change_password:false}):null,true)
    await f.client.login('111 1111-1111','12345678')
    expect(f.calls[0]).toMatchObject({path:'easy-phone-auth',body:{action:'resolve',phone:'11111111111'}})
    expect(f.calls.some(call=>call.path==='easy-username-auth')).toBe(false)
    expect(await f.client.restore()).not.toHaveProperty('account_name')
  })
  it('sync validates owner, revisions and duplicate batch rows; immutable snapshot sent through authenticated RPC',async()=>{
    const row={kind:'profile',id:A,revision:'1',value:{id:A},deleted:false}
    const f=transport((path)=>path==='easy_v4_lite_sync_pull'?response({owner_id:A,profile_id:A,revision:'1',next:'1',rows:[row],legacy_backup:false}):path==='easy_v4_lite_sync_push'?response({owner_id:A,profile_id:A,operation_id:op,status:'applied',rows:[row]}):null)
    await f.client.login('小王abc','12345678')
    expect(await f.client.getAccountSyncPage('0',null,A)).toMatchObject({owner_id:A,rows:[row]})
    const change={kind:'profile',id:A,expected:'0',value:{id:A},deleted:false}
    await expect(f.client.pushAccountSyncBatch(op,[change,change],A)).rejects.toMatchObject({code:'INVALID_INPUT'})
    expect(await f.client.pushAccountSyncBatch(op,[change],A)).toMatchObject({operation_id:op,status:'applied'})
    expect(f.calls.at(-1).body).toEqual({p_operation_id:op,p_changes:[change]})
    await expect(f.client.getAccountSyncPage('0',null,B)).rejects.toMatchObject({code:'SESSION_CHANGED'})
  })
})

describe('single-use friend-verified password recovery',()=>{
  const token='r4.'+'a'.repeat(64), password='a-new-secret'
  it('validates token and password; no registration path; consumes auth claim then changes and finishes exact owner',async()=>{
    const claimReset=vi.fn(async()=>({user_id:A,reset_id:B})),changePassword=vi.fn(async()=>true),finishReset=vi.fn(async()=>true)
    const f=handler({claimReset,changePassword,finishReset})
    expect(await f.run({action:'reset',username:'小王abc',token:'wrong',password})).toMatchObject({code:'INVALID_RESET_CODE'})
    expect(claimReset).not.toHaveBeenCalled()
    expect(await f.run({action:'reset',username:'小王abc',token,password})).toMatchObject({status:200})
    expect(changePassword).toHaveBeenCalledWith(A,password)
    expect(finishReset).toHaveBeenCalledWith(A,B)
    expect(f.calls.createUser).not.toHaveBeenCalled()
    expect(f.calls.finalize).not.toHaveBeenCalled()
  })
  it('failure after claim never releases account suspension, invalid/used token cannot change password',async()=>{
    let f=handler({claimReset:vi.fn(async()=>null),changePassword:vi.fn(async()=>true),finishReset:vi.fn(async()=>true)})
    expect(await f.run({action:'reset',username:'小王abc',token,password})).toMatchObject({code:'INVALID_RESET_CODE'})
    expect(f.calls.changePassword).not.toHaveBeenCalled()
    f=handler({claimReset:vi.fn(async()=>({user_id:A,reset_id:B})),changePassword:vi.fn(async()=>false),finishReset:vi.fn(async()=>true)})
    expect(await f.run({action:'reset',username:'小王abc',token,password})).toMatchObject({code:'RESET_PENDING'})
    expect(f.calls.finishReset).not.toHaveBeenCalled()
  })
  it('reset client sends only token and new password, never saves credentials or logs in silently',async()=>{
    const f=transport(path=>path==='easy-username-auth'?response({ok:true,status:200}):null)
    expect(await f.client.resetPassword('小王ＡＢＣ',token,password)).toBe(true)
    expect(f.calls.map(c=>c.path)).toEqual(['easy-username-auth'])
    expect(f.calls[0].body).toEqual({action:'reset',username:'小王abc',token,password})
    expect(f.client.localIdentity()).toBeNull()
    expect(f.storage.getItem(ACCOUNT_PARTNER_SESSION_KEY)).toBeNull()
  })
})

describe('stored login identity survives secret rotation',()=>{
 it('existing canonical account resolves exact internal address, no new HMAC or account',async()=>{
  const existing='1'.repeat(64)+'@username.easypro.local'
  const f=handler({lookupEmail:vi.fn(async()=>existing),deriveEmail:vi.fn(async()=>{throw Error('rotated key')})})
  expect(await f.run({action:'resolve',username:'小王abc'})).toEqual({ok:true,status:200,email:existing})
  expect(f.calls.deriveEmail).not.toHaveBeenCalled()
  expect(await f.run({action:'register',username:'小王abc',password:'12345678'})).toMatchObject({status:409,code:'ACCOUNT_NAME_TAKEN'})
  expect(f.calls.createUser).not.toHaveBeenCalled()
 })
 it('unknown registration still uses current derived namespace; failed lookup never creates',async()=>{
  let f=handler({lookupEmail:vi.fn(async()=>null)})
  expect(await f.run({action:'register',username:'小王abc',password:'12345678'})).toMatchObject({status:200})
  f=handler({lookupEmail:vi.fn(async()=>{throw Error('db unavailable')})})
  expect(await f.run({action:'register',username:'小王abc',password:'12345678'})).toMatchObject({status:503})
  expect(f.calls.createUser).not.toHaveBeenCalled()
 })
})
