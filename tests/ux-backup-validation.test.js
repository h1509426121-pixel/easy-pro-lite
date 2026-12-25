import { describe, expect, it, vi } from 'vitest'
import { emptyDocument, parseBackup, validateDocument, exportBackup } from '../src/core/schema.js'
import { pull } from '../src/core/cloudSync.js'
import { legacyFixture } from './fixtures/legacy-schema-one.js'
const profile={id:'p',name:'测试'}, plan={id:'s',entryType:'planScheme',profileId:'p',days:{1:{moves:[]}}}
describe('validate incoming data before accepting it',()=>{
 it.each([null,{},[]])('rejects malformed nested plan movement %s',move=>{
  const row={...plan,days:{1:{moves:[move]}}}
  expect(validateDocument({plans:[row]})).not.toBe('')
  expect(()=>parseBackup(exportBackup({...emptyDocument(),profiles:[profile],plans:[row]}))).toThrow()
 })
 it.each([20261225,'2026-02-30','broken'])('rejects malformed present date %s before import',day=>{
  expect(validateDocument({sets:[{id:'s',profileId:'p',day}]})).not.toBe('')
  expect(validateDocument({bodyStats:[{id:'b',profileId:'p',day}]})).not.toBe('')
 })
 it('rejects absent owner and duplicate profile on requested whole backup restore but preserves historical fixture',()=>{
  const raw={...emptyDocument(),profiles:[profile],sets:[{id:'s',profileId:'missing',day:'2026-12-25'}]}
  expect(()=>parseBackup(exportBackup(raw))).toThrow(/训练人/)
  expect(()=>parseBackup(exportBackup({...raw,sets:[],profiles:[profile,profile]}))).toThrow(/训练人/)
  expect(parseBackup(exportBackup(legacyFixture()))).toStrictEqual(legacyFixture())
 })
 it('does not accept bad scheme or day in pull',async()=>{
  for(const [kind,payload] of [['scheme',{...plan,days:{1:{moves:[null]}}}],['body',{id:'b',profileId:'p',day:20261225}]]){
   const fetchImpl=vi.fn(async()=>({ok:true,json:async()=>[{rev:1,kind,item_id:payload.id,payload,deleted:false,updated_at:'2026-12-25T00:00:00Z'}]}))
   await expect(pull({endpoint:'https://test.invalid',anonKey:'fake',roomKey:'fake',fetchImpl})).rejects.toThrow(/进度未保存/)
  }
 })
})
