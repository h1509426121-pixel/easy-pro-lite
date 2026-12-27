import { isFriendTrialIsolation } from './friendTrialConfig.js'

// Product flags are independent of isolated trial transport. Explicit trial
// isolation remains dominant even if a release flag is accidentally supplied;
// this preserves the original Stage1-only trial and prevents live traffic.
export function resolveFriendProductFeatures(env={}) {
  const isolated=isFriendTrialIsolation(env)
  if(isolated) return {stage1:true,stage2:env.VITE_EASY_FRIEND_TRIAL_STAGE2==='true'}
  const released=env.VITE_EASY_FRIEND_RELEASE==='true'
  return {stage1:released,stage2:released}
}
export const FRIEND_PRODUCT_STAGE1_ENABLED=resolveFriendProductFeatures(import.meta.env).stage1

// Keep the existing Stage2 alias to avoid changing downstream component APIs.
export function resolveFriendTrialStage2(env={}) {
  return resolveFriendProductFeatures(env).stage2
}
export const FRIEND_TRIAL_STAGE2_ENABLED=resolveFriendTrialStage2(import.meta.env)
