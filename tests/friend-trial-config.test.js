import {describe,it,expect} from 'vitest'
import {resolveFriendTrialConfig, FRIEND_TRIAL_ALLOWED_ORIGIN, FRIEND_TRIAL_CSP} from '../src/core/friendTrialConfig.js'
const trial=(url,key)=>resolveFriendTrialConfig({VITE_EASY_FRIEND_TRIAL_STAGE1:'true',VITE_EASY_TRIAL_SUPABASE_URL:url,VITE_EASY_TRIAL_SUPABASE_KEY:key})
describe('isolated friend trial',()=>{
 it('accepts only the designated staging origin and publishable key',()=>{
  expect(trial(FRIEND_TRIAL_ALLOWED_ORIGIN,'sb_publishable_abc')).toEqual({enabled:true,origin:FRIEND_TRIAL_ALLOWED_ORIGIN,key:'sb_publishable_abc'})
  for(const url of ['https://imamiqvdqyhhxbzabnao.supabase.co', FRIEND_TRIAL_ALLOWED_ORIGIN+'/rest/v1', FRIEND_TRIAL_ALLOWED_ORIGIN+'.evil.test', '', undefined])
   expect(trial(url,'sb_publishable_abc')).toEqual({enabled:true,origin:'',key:''})
 })
 it('fails closed on absent or privileged client credentials',()=>{
  for(const key of ['',undefined,'sb_secret_xyz','not-a-public-key','sb_publishable_abc\n','sb_publishable_fHXqlbBUM2WFbl2mHdja6w_AqmoT0bW'])
   expect(trial(FRIEND_TRIAL_ALLOWED_ORIGIN,key)).toEqual({enabled:true,origin:'',key:''})
 })
 it('leaves ordinary builds and fences the built trial from live hosts',()=>{
  expect(resolveFriendTrialConfig({})).toEqual({enabled:false,origin:'',key:''})
  expect(FRIEND_TRIAL_CSP).toContain('connect-src '+FRIEND_TRIAL_ALLOWED_ORIGIN+';')
  expect(FRIEND_TRIAL_CSP).not.toContain('github.io')
  expect(FRIEND_TRIAL_CSP).not.toContain('imamiqvdqyhhxbzabnao')
 })
})
