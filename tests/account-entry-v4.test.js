import {describe,it,expect} from 'vitest'
import {accountEntryV4, markAccountEntryV4, newAccountDocumentV4, ACCOUNT_ENTRY_V4_KEY} from '../src/core/accountEntryV4.js'
import {STORE_KEY,BACKUP_KEY} from '../src/core/store.js'
import {CLOUD_KEY} from '../src/core/cloudSync.js'
const uid='11111111-1111-4111-8111-111111111111'
const store=()=>{const map=new Map();return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}}
describe('recoverable account first launch',()=>{
 it('empty installation and explicit nonsecret account-entry marker, no guest writes',()=>{
  const s=store();expect(accountEntryV4(s,true,true)).toBe(true);expect(accountEntryV4(s,false,true)).toBe(false)
  markAccountEntryV4(s,'小王');expect(accountEntryV4(s,false,true)).toBe(true);expect(s.getItem(STORE_KEY)).toBe(null);expect(s.getItem(ACCOUNT_ENTRY_V4_KEY)).not.toContain('小王')
 })
 it('never route legacy or archived shared data through a new-account marker',()=>{
  for(const key of [STORE_KEY,BACKUP_KEY,CLOUD_KEY]){
   const s=store();s.setItem(key,'existing');expect(()=>markAccountEntryV4(s)).toThrow();expect(accountEntryV4(s,false,true)).toBe(false)
  }
 })
 it('first authoritative new account is generic, empty, same owner and deterministic plan ID',()=>{
  const d=newAccountDocumentV4(uid,'小王');expect(d.profiles).toEqual([{id:uid,name:'小王',gymMode:'generic',planSetupEligible:true}]);expect(d.sets).toEqual([]);expect(d.plans).toHaveLength(1);expect(d.plans[0]).toMatchObject({id:'scheme:default:'+uid,source:'blank',active:true,profileId:uid})
 })
})
