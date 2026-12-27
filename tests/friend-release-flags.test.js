import {describe,it,expect} from 'vitest'
import {resolveFriendTrialConfig, FRIEND_TRIAL_ALLOWED_ORIGIN} from '../src/core/friendTrialConfig.js'
import {resolveFriendProductFeatures, resolveFriendTrialStage2} from '../src/core/friendTrialPhase.js'
import {persistFreshProfile, isFreshInstall} from '../src/core/freshOnboarding.js'
import {markTrialGuest, isTrialGuest, TRIAL_GUEST_KEY} from '../src/core/trialGuest.js'
import {STORE_KEY} from '../src/core/store.js'
import {CLOUD_KEY} from '../src/core/cloudSync.js'

const release={VITE_EASY_FRIEND_RELEASE:'true'}
const trial={VITE_EASY_FRIEND_TRIAL_STAGE1:'true',VITE_EASY_FRIEND_TRIAL_STAGE2:'true',VITE_EASY_TRIAL_SUPABASE_URL:FRIEND_TRIAL_ALLOWED_ORIGIN,VITE_EASY_TRIAL_SUPABASE_KEY:'sb_publishable_abc'}
const memory=()=>{const m=new Map();return {m,getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}}
const keys=s=>()=>[...s.m.keys()]
describe('formal friend feature flag is independent of trial transport',()=>{
 it('starts product features for official release without enabling isolated transport',()=>{
  expect(resolveFriendProductFeatures(release)).toEqual({stage1:true,stage2:true})
  expect(resolveFriendTrialStage2(release)).toBe(true)
  expect(resolveFriendTrialConfig({...release,VITE_EASY_TRIAL_SUPABASE_URL:FRIEND_TRIAL_ALLOWED_ORIGIN,VITE_EASY_TRIAL_SUPABASE_KEY:'sb_publishable_abc'})).toEqual({enabled:false,origin:'',key:''})
 })
 it('preserves old ordinary and isolated Stage1/2 behavior; trial isolation wins if flags overlap',()=>{
  expect(resolveFriendProductFeatures({})).toEqual({stage1:false,stage2:false})
  expect(resolveFriendProductFeatures({VITE_EASY_FRIEND_TRIAL_STAGE2:'true'})).toEqual({stage1:false,stage2:false})
  expect(resolveFriendProductFeatures({VITE_EASY_FRIEND_TRIAL_STAGE1:'true'})).toEqual({stage1:true,stage2:false})
  expect(resolveFriendProductFeatures(trial)).toEqual({stage1:true,stage2:true})
  expect(resolveFriendTrialConfig({...trial,...release})).toEqual({enabled:true,origin:FRIEND_TRIAL_ALLOWED_ORIGIN,key:'sb_publishable_abc'})
  expect(resolveFriendProductFeatures({...release,VITE_EASY_FRIEND_TRIAL_STAGE1:'true'})).toEqual({stage1:true,stage2:false})
 })
 it('existing documents bypass fresh onboarding, and never automatically classify as feature guests',()=>{
  const s=memory(),old=persistFreshProfile(s,'老训练人',keys(s))
  expect(isFreshInstall(s,keys(s))).toBe(false)
  expect(isTrialGuest(s)).toBe(false)
  old.sets.push({id:'old-record',profileId:old.profiles[0].id,day:'2026-12-27',weight:20,reps:10})
  s.setItem(STORE_KEY,JSON.stringify(old))
  expect(()=>markTrialGuest(s,old)).toThrow()
  expect(s.getItem(TRIAL_GUEST_KEY)).toBeNull()
  expect(s.getItem(STORE_KEY)).toBe(JSON.stringify(old))
 })
 it('does not mark old room even if the single profile and origin markers match',()=>{
  const s=memory(),old=persistFreshProfile(s,'老训练人',keys(s))
  const raw=JSON.stringify({roomKey:'legacy-room',cursor:123,stamps:{one:'t'}})
  s.setItem(CLOUD_KEY,raw)
  expect(()=>markTrialGuest(s,old)).toThrow()
  expect(s.getItem(TRIAL_GUEST_KEY)).toBeNull()
  expect(s.getItem(CLOUD_KEY)).toBe(raw)
 })
 it('fresh blank never-shared profile can still enter first-set guest flow',()=>{
  const s=memory()
  expect(isFreshInstall(s,keys(s))).toBe(true)
  const fresh=persistFreshProfile(s,'我',keys(s))
  markTrialGuest(s,fresh)
  expect(isTrialGuest(s)).toBe(true)
 })
})
