// Glue for the redesigned Lite buddy UI. No automatic account/room migration;
// authenticated scope is separate, and a revoked/stale operation never updates UI.
import { verifiedAccountIdentity,createAccountScopedStorage,persistLegacyBinding,planOwnedDocument,initVerifiedAccountDocument,recoverVerifiedAccountSnapshot,restoreAccountBackup } from './accountScope.js'
import { GUEST_ORIGIN_KEY, planNeverSharedGuestAdoption, adoptNeverSharedGuestDocument } from './guestAdoption.js'
import { createPrivateBackup, PRIVATE_BACKUP_KEY, PRIVATE_BACKUP_PREFERENCE_KEY, validatePrivateSnapshot } from './privateBackupV3.js'
import { STORE_KEY,BACKUP_KEY } from './store.js'
import { initializeAccountSyncBootstrap,fetchAccountSyncBootstrap,installAccountSyncBootstrap,installTrialGuestBootstrap,trialDocumentDigest } from './accountAutoSync.js'
import { isTrialGuest,trialAdoption,setTrialAdoption,TRIAL_GUEST_KEY,trialRegistrationIntent,recordTrialRegistrationIntent,trialArchive,recordTrialArchive,hasTrialGuestContent } from './trialGuest.js'
import {mergeVerifiedGuestDocuments} from './stage2GuestMerge.js'
import { normalizeAccountName } from './accountName.js'
import { newAccountDocumentV4 } from './accountEntryV4.js'

const GUEST_ADOPTION_FENCE='easy-pro-lite-v3-guest-adopted-owner'
const NO_SCOPE='请先登录并确认自己的训练档案。'
const PRIVATE_ONLY='先关闭旧共享或个人口令同步；原有训练记录会保留。'
const STALE='训练搭子或登录状态刚刚变化，请重试。'
export function createFormalBuddyController({enabled=false,api,storage,getLegacyCloud,friendTrial=false,friendTrialStage2=false}={}){
  let identity=null,scope=null,epoch=0,refreshId=0,bootstrapFlight=null
  let state={enabled,account:null,bindingRequired:false,scope:null,partners:[],links:[],error:'',trialMergeReview:false}
  const listeners=new Set()
  const publish=patch=>{state={...state,...patch};for(const listener of listeners)listener()}
  const checkEnabled=()=>{if(!enabled)throw new Error('训练搭子暂未开放。')}
  const checkPrivate=()=>{
    checkEnabled()
    try {if(getLegacyCloud()?.roomKey!=='')throw new Error(PRIVATE_ONLY)}
    catch(error){scope?.freeze();throw error}
  }
  const reset=()=>{epoch++;refreshId++;scope?.freeze();scope=null;identity=null;publish({account:null,bindingRequired:false,scope:null,partners:[],links:[],error:'',trialMergeReview:false})}
  const assertScope=()=>{checkPrivate();if(!identity||!scope||!scope.active||state.bindingRequired||state.scope!==scope||state.account?.userId!==identity.ownerId)throw new Error(NO_SCOPE);return {epoch,identity,scope}}
  const same=c=>{if(epoch!==c.epoch||identity!==c.identity||scope!==c.scope||!c.scope.active)throw new Error(STALE)}
  const lookup=(rows,id)=>rows.find(row=>row.id===id)
  const attach=async(me,started)=>{
    if(epoch!==started)throw new Error(STALE)
    checkPrivate()
    const verified=verifiedAccountIdentity(me,me?.user_id) // adapter has already matched authenticated /user
    identity=verified
    scope=createAccountScopedStorage({identity,storage,getIdentity:()=>api.localIdentity?.()===identity?.ownerId?identity:null,getLegacyCloud})
    let hasExisting
    try{const raw=scope.getItem(STORE_KEY);hasExisting=raw!==null; if(hasExisting){const doc=JSON.parse(raw);if(doc.profiles?.length!==1||doc.profiles[0].id!==scope.profileId)throw new Error('本机账户档案无法核对，请保留原件。')}}catch(e){reset();throw e}
    const account={userId:identity.ownerId,legacyProfileId:identity.legacyProfileId||identity.ownerId,displayName:String(me.display_name??me.name??''),...(typeof me.account_name==='string'&&me.account_name?{accountName:me.account_name,loginName:me.account_name}:{})}
    const pending=friendTrial&&trialAdoption(storage)?.ownerId===identity.ownerId&&trialAdoption(storage)?.phase!=='complete'
    const review=friendTrialStage2&&friendTrial&&Boolean(account.accountName)&&scope.profileId===scope.ownerId&&hasTrialGuestContent(storage)&&!trialArchive(storage)&&!trialAdoption(storage)
    if(friendTrial&&isTrialGuest(storage)&&account.accountName&&hasExisting&&!pending&&!review)recordTrialArchive(storage,account)
    publish({account,bindingRequired:pending||review||!hasExisting,trialMergeReview:review,scope:hasExisting&&!pending&&!review?scope:null,backupExists:!hasExisting&&scope.readRecoveryOriginal(BACKUP_KEY)!==null,partners:[],links:[]})
    return account
  }
  const mutate=async(action)=>{const c=assertScope();const r=await action(c.identity.ownerId);same(c);return r}
  const refresh=async()=>{
    const c=assertScope(),request=++refreshId
    const [partners,mutual,legacy]=await Promise.all([api.listPartners(c.identity.ownerId),api.listMutual(c.identity.ownerId),api.listLinks(c.identity.ownerId)])
    same(c)
    if(refreshId===request)publish({partners,links:[...mutual.map(x=>({...x,mutual:true})),...legacy.map(x=>({...x,mutual:false}))],error:''})
    return state
  }
  const requireInvitation=r=>{if(r?.status==='not_found')throw new Error('没有找到这个账号，请核对。');if(r?.status==='rate_limited')throw new Error('邀请太频繁，请稍后重试。');if(!['pending','already_mutual'].includes(r?.status))throw new Error('未能确认邀请状态。');return r}
  return Object.freeze({
    snapshot:()=>state, subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn)},
    async login(account,password){checkPrivate();reset();const started=epoch;const me=await api.login(account,password);return attach(me,started)},
    async register(account,password){checkPrivate();if(typeof api.register!=='function')throw new Error('暂不能注册，请使用已有账号。');reset();const started=epoch;const me=await api.register(account,password);return attach(me,started)},
    async registerTrial(account,password){
      if(!friendTrial||!isTrialGuest(storage)||trialAdoption(storage)||trialArchive(storage))throw Error('本机记录需要先核对。')
      const name=normalizeAccountName(account)
      if(!name)throw Error('请输入有效的账号名。')
      recordTrialRegistrationIntent(storage,name)
      checkPrivate();reset();const started=epoch
      const me=await api.register(name,password)
      if(epoch!==started)throw Error(STALE)
      const verified=verifiedAccountIdentity(me,me?.user_id)
      if(!me.account_name||verified.legacyProfileId&&verified.ownerId!==verified.legacyProfileId)throw Error('新账号身份无法确认。')
      setTrialAdoption(storage,{ownerId:verified.ownerId,profileId:storage.getItem(TRIAL_GUEST_KEY),phase:friendTrialStage2&&hasTrialGuestContent(storage)?'review':'registered',accountName:me.account_name,blank:newAccountDocumentV4(verified.ownerId,me.account_name)})
      return attach(me,started)
    },
    async continueTrialSignup({confirm=false}={}){
      checkPrivate()
      if(confirm!==true||!friendTrial||!isTrialGuest(storage)||trialAdoption(storage)||trialArchive(storage)||!identity||!scope?.active||!state.bindingRequired||
         trialRegistrationIntent(storage)?.accountName!==state.account?.accountName||scope.ownerId!==scope.profileId)throw Error('请先登录并核对本机记录。')
      const c={epoch,identity,scope},b=await fetchAccountSyncBootstrap({scope:c.scope,api})
      same(c)
      if(b.document!==null||b.revision!=='0')throw Error('账号已有记录，不能自动合并。本机训练仍保留。')
      if(c.scope.getItem(STORE_KEY)!==null||c.scope.getItem(BACKUP_KEY)!==null)throw Error('本机已有个人档案，请先核对。')
      setTrialAdoption(storage,{ownerId:c.scope.ownerId,profileId:storage.getItem(TRIAL_GUEST_KEY),phase:'registered',accountName:state.account.accountName,blank:newAccountDocumentV4(c.scope.ownerId,state.account.accountName)})
      publish({bindingRequired:true,scope:null})
    },
    async chooseTrialMerge({bring}={}){
      checkPrivate()
      if(!friendTrialStage2||!friendTrial||typeof bring!=='boolean'||!isTrialGuest(storage)||!identity||!scope?.active||!state.bindingRequired||!state.account?.accountName||scope.profileId!==scope.ownerId)throw Error(NO_SCOPE)
      const prior=trialAdoption(storage),c={epoch,identity,scope}
      if(prior?(prior.ownerId!==scope.ownerId||prior.phase!=='review'):!state.trialMergeReview)throw Error('合并选择已变化，请重试。')
      if(bootstrapFlight?.scope===scope)return bootstrapFlight.promise
      if(bring){
        // New registration retains its original verified blank-baseline adoption.
        // Existing login agrees to an additive merge, never an overwrite.
        setTrialAdoption(storage,prior?{...prior,phase:'registered'}:{ownerId:scope.ownerId,profileId:storage.getItem(TRIAL_GUEST_KEY),phase:'merging',mode:'merge',accountName:state.account.accountName,blank:newAccountDocumentV4(scope.ownerId,state.account.accountName)})
        publish({trialMergeReview:false,bindingRequired:true,scope:null});return
      }
      // Persist the negative choice before even initializing/restoring the
      // account. A crash must resume the decline, never turn it into a merge.
      const decline={...(prior||{ownerId:scope.ownerId,profileId:storage.getItem(TRIAL_GUEST_KEY),accountName:state.account.accountName,blank:newAccountDocumentV4(scope.ownerId,state.account.accountName)}),phase:'declining',mode:'decline'}
      setTrialAdoption(storage,decline)
      publish({trialMergeReview:false,bindingRequired:true,scope:null})
      const flight={scope,promise:null}
      flight.promise=(async()=>{
        if(c.scope.getItem(STORE_KEY)===null){
          if(c.scope.getItem(BACKUP_KEY)!==null)throw Error('个人账号存在恢复原件，请先核对。')
          await initializeAccountSyncBootstrap({scope:c.scope,api,document:newAccountDocumentV4(c.scope.ownerId,state.account.accountName)})
        }
        same(c)
        recordTrialArchive(storage,state.account)
        setTrialAdoption(storage,{...decline,phase:'complete',outcome:'declined'})
        publish({bindingRequired:false,trialMergeReview:false,scope:c.scope,backupExists:false})
      })().finally(()=>{if(bootstrapFlight===flight)bootstrapFlight=null})
      bootstrapFlight=flight;return flight.promise
    },
    async declineFailedTrialMerge(){
      checkPrivate()
      const j=trialAdoption(storage)
      if(!friendTrialStage2||j?.mode!=='merge'||j.phase!=='merging'||!identity||!scope?.active||!state.bindingRequired||j.ownerId!==scope.ownerId)throw Error(NO_SCOPE)
      if(bootstrapFlight?.scope===scope)throw Error('正在核对记录，请稍候。')
      const c={epoch,identity,scope}
      const raw=c.scope.getItem(STORE_KEY)
      if(raw===null)throw Error('账号记录尚未确认，请先重试。')
      const digest=await trialDocumentDigest(JSON.parse(raw))
      same(c)
      if(j.digest===digest||j.targetDigest&&j.targetDigest!==digest||c.scope.getItem(STORE_KEY)!==raw)throw Error('账号记录刚刚变化，请先核对，不能直接跳过。')
      recordTrialArchive(storage,state.account)
      setTrialAdoption(storage,{...j,phase:'complete',outcome:'declined'})
      publish({bindingRequired:false,trialMergeReview:false,scope:c.scope,backupExists:false})
    },
    async adoptTrial(){
      checkPrivate()
      if(!friendTrial||!isTrialGuest(storage)||!identity||!scope?.active||!state.bindingRequired||!state.account?.accountName)throw Error(NO_SCOPE)
      const c={epoch,identity,scope}
      if(bootstrapFlight?.scope===scope)return bootstrapFlight.promise
      const j=trialAdoption(storage)
      if(!j||j.ownerId!==scope.ownerId||j.phase==='complete'||j.phase==='review')throw Error('不能自动归入已有账号。')
      const flight={scope,promise:null}
      flight.promise=(async()=>{
        if(j.mode==='decline'){
          if(c.scope.getItem(STORE_KEY)===null){
            if(c.scope.getItem(BACKUP_KEY)!==null)throw Error('个人账号存在恢复原件，请先核对。')
            await initializeAccountSyncBootstrap({scope:c.scope,api,document:j.blank})
          }
          same(c);recordTrialArchive(storage,state.account)
          setTrialAdoption(storage,{...j,phase:'complete',outcome:'declined'})
          publish({bindingRequired:false,trialMergeReview:false,scope:c.scope,backupExists:false})
          return
        }
        if(j.mode==='merge'){
          const expectedGuestRaw=storage.getItem(STORE_KEY),expectedOriginRaw=storage.getItem(GUEST_ORIGIN_KEY)
          const {document:projected}=planNeverSharedGuestAdoption({scope:c.scope,storage,expectedGuestRaw,expectedOriginRaw,consent:true,mergePreview:true})
          const sourceDigest=await trialDocumentDigest(expectedGuestRaw)
          if(j.sourceDigest&&j.sourceDigest!==sourceDigest)throw Error('本机训练已变化，请先核对。')
          if(c.scope.getItem(STORE_KEY)===null){
            if(c.scope.getItem(BACKUP_KEY)!==null)throw Error('账号恢复原件需先核对。')
            await initializeAccountSyncBootstrap({scope:c.scope,api,document:j.blank})
          }
          same(c)
          const raw=c.scope.getItem(STORE_KEY),target=JSON.parse(raw),targetDigest=await trialDocumentDigest(target)
          if(j.digest===targetDigest){
            if(j.sourceDigest!==sourceDigest)throw Error('本机训练已变化，请先核对。')
          }else{
            if(j.targetDigest&&j.targetDigest!==targetDigest)throw Error('账号记录已变化，请先核对。')
            const merged=mergeVerifiedGuestDocuments({target,guest:projected,scope:c.scope})
            const digest=await trialDocumentDigest(merged)
            same(c)
            if(c.scope.getItem(STORE_KEY)!==raw||storage.getItem(STORE_KEY)!==expectedGuestRaw)throw Error('记录已变化，请重试。')
            setTrialAdoption(storage,{...j,phase:'merging',targetDigest,digest,sourceDigest})
            const mergedRaw=JSON.stringify(merged)
            c.scope.setItem(STORE_KEY,mergedRaw)
            if(c.scope.getItem(STORE_KEY)!==mergedRaw)throw Error('合并未完成，请重试。')
          }
          same(c)
          setTrialAdoption(storage,{...trialAdoption(storage),phase:'complete',outcome:'merged'})
          publish({bindingRequired:false,trialMergeReview:false,scope:c.scope,backupExists:false})
          return
        }
        const existing=c.scope.getItem(STORE_KEY)
        if(existing!==null){
          if(!j.digest||await trialDocumentDigest(JSON.parse(existing))!==j.digest||!j.sourceDigest||await trialDocumentDigest(storage.getItem(STORE_KEY))!==j.sourceDigest)throw Error('个人记录已变化，请先核对。')
        }else{
          const expectedGuestRaw=storage.getItem(STORE_KEY),expectedOriginRaw=storage.getItem(GUEST_ORIGIN_KEY)
          const {document}=planNeverSharedGuestAdoption({scope:c.scope,storage,expectedGuestRaw,expectedOriginRaw,consent:true,freshAccount:true})
          document._tombstones={};delete document._syncPending;delete document._syncVersions
          document.profiles[0].name=state.account.accountName
          const digest=await trialDocumentDigest(document),sourceDigest=await trialDocumentDigest(expectedGuestRaw)
          same(c)
          if(storage.getItem(STORE_KEY)!==expectedGuestRaw)throw Error('本机训练已变化，请重试。')
          setTrialAdoption(storage,{...j,phase:'copying',digest,sourceDigest})
          await installTrialGuestBootstrap({scope:c.scope,api,blank:j.blank,document})
        }
        same(c);setTrialAdoption(storage,{...trialAdoption(storage),phase:'complete'})
        publish({bindingRequired:false,scope:c.scope,backupExists:false})
      })().finally(()=>{if(bootstrapFlight===flight)bootstrapFlight=null})
      bootstrapFlight=flight;return flight.promise
    },
    async restore(){checkPrivate();reset();const started=epoch;const me=await api.restore();if(me)return attach(me,started);return null},
    bind({confirm,copyExactClaim,expectedLegacyRaw,generic=false}={}){
      checkPrivate()
      if(!identity||!scope||!scope.active||!state.bindingRequired||confirm!==true||typeof copyExactClaim!=='boolean')throw new Error(NO_SCOPE)
      if(storage.getItem(STORE_KEY)!==expectedLegacyRaw)throw new Error('旧训练记录已变化，请重新确认。')
      if(scope.getItem(STORE_KEY)!==null||scope.getItem(BACKUP_KEY)!==null)throw new Error('已有账户原件，请先查看恢复选项。')
      if(copyExactClaim){
        const old=JSON.parse(expectedLegacyRaw)
        const {binding}=persistLegacyBinding({storage,identity,document:old,reviewedDocument:old,profileId:scope.profileId,consent:true,oldCloud:getLegacyCloud()})
        const {document}=planOwnedDocument({identity,document:old,binding})
        scope.setItem(STORE_KEY,JSON.stringify(document))
      }else initVerifiedAccountDocument(scope,state.account.displayName,{generic})
      if(scope.getItem(STORE_KEY)===null)throw new Error('个人档案未能完全保存。')
      publish({bindingRequired:false,scope});return scope
    },
    async adoptGuest({expectedGuestRaw,expectedOriginRaw,consent}={}){
      if(consent!==true||!identity||!scope||!scope.active||!state.bindingRequired||typeof api.getPrivateBackup!=='function')throw new Error(NO_SCOPE)
      const c={epoch,identity,scope},remote=await createPrivateBackup({scope,api}).preview()
      same(c)
      if(remote.revision!=='0'||remote.document!==null)throw new Error('云端已存在备份，请先恢复或核对，不会覆盖。')
      const args={scope,storage,expectedGuestRaw,expectedOriginRaw,consent:true,emptyLiteBackupVerified:true}
      const planned=planNeverSharedGuestAdoption(args)
      const marker=JSON.parse(expectedOriginRaw)
      const fence=JSON.stringify({ownerId:identity.ownerId,profileId:marker.profileId})
      const prior=storage.getItem(GUEST_ADOPTION_FENCE)
      if(prior!==null&&prior!==fence)throw new Error('本机档案已绑定或待核对另一账号，不会重复认领。')
      // Durable fence before copy. A crash may retry same account only; no
      // subsequent account can claim this source via the convenience flow.
      storage.setItem(GUEST_ADOPTION_FENCE,fence)
      if(storage.getItem(GUEST_ADOPTION_FENCE)!==fence)throw new Error('未能安全确认档案绑定。')
      same(c)
      adoptNeverSharedGuestDocument(args)
      // Preserve old source/archive. Retire convenience marker; the durable
      // fence still prevents reuse if removal fails.
      try { storage.removeItem(GUEST_ORIGIN_KEY) } catch {}
      publish({bindingRequired:false,scope,backupExists:false})
      // Name updates are user-authorized here, but a network failure must never
      // roll back the successfully copied local document. No remote backup yet.
      try{if(typeof api.setLiteName==='function'){const result=await api.setLiteName(planned.sourceName,identity.ownerId);same(c);publish({account:{...state.account,displayName:result.display_name}})}}catch{}
      return scope
    },
    async bootstrapUsername({preserveLegacy=false}={}){
      checkPrivate()
      if(!identity||!scope||!scope.active||!state.bindingRequired||!state.account?.accountName||
          scope.profileId!==identity.ownerId||(!preserveLegacy&&storage.getItem(STORE_KEY)!==null)||
          scope.getItem(STORE_KEY)!==null||scope.getItem(BACKUP_KEY)!==null)throw Error('原记录保留，请先核对账号档案。')
      const c={epoch,identity,scope}
      if(bootstrapFlight?.scope===scope)return bootstrapFlight.promise
      const proposed=newAccountDocumentV4(identity.ownerId,state.account.accountName)
      const flight={scope,promise:null}
      flight.promise=(async()=>{
        // First verify the authoritative row head, create only on revision zero
        // and adopt a concurrent winner. Never infer ownership from typed name.
        const result=await initializeAccountSyncBootstrap({scope:c.scope,api,document:proposed})
        same(c)
        if(!c.scope.getItem(STORE_KEY))throw Error('云端档案未能恢复，请重试。')
        publish({bindingRequired:false,scope:c.scope,backupExists:false})
        return result
      })().finally(()=>{if(bootstrapFlight===flight)bootstrapFlight=null})
      bootstrapFlight=flight
      return flight.promise
    },
    async restoreExistingUsername(){
      checkPrivate()
      if(!identity||!scope||!scope.active||!state.bindingRequired||!state.account?.accountName||
          scope.profileId!==identity.ownerId||scope.getItem(STORE_KEY)!==null||scope.getItem(BACKUP_KEY)!==null)throw Error('账号原件需先核对。')
      const c={epoch,identity,scope}
      const result=await fetchAccountSyncBootstrap({scope:c.scope,api})
      same(c)
      if(!result.document)throw Error('该账号还没有可恢复的训练记录，本机原记录未改变。')
      installAccountSyncBootstrap({scope:c.scope,bootstrap:result})
      same(c);if(friendTrial&&isTrialGuest(storage))recordTrialArchive(storage,state.account)
      publish({bindingRequired:false,scope:c.scope,backupExists:false})
      return result
    },
    async previewCloudBackup(){
      if(!identity||!scope||!scope.active||!state.bindingRequired||typeof api.getPrivateBackup!=='function')throw new Error(NO_SCOPE)
      const c={epoch,identity,scope}
      const preview=await createPrivateBackup({scope,api}).preview()
      same(c);return preview
    },
    async restoreCloudBackup(preview,consent){
      if(consent!==true||!identity||!scope||!scope.active||!state.bindingRequired||!preview?.document)throw new Error(NO_SCOPE)
      if(scope.getItem(STORE_KEY)!==null||scope.getItem(BACKUP_KEY)!==null)throw new Error('本机已有档案或快照，不会覆盖。')
      const c={epoch,identity,scope},current=await createPrivateBackup({scope,api}).preview()
      same(c)
      if(!current.document||current.revision!==preview.revision||current.owner_id!==identity.ownerId)throw new Error('云端备份刚刚变化，请重新核对。')
      if(scope.getItem(STORE_KEY)!==null||scope.getItem(BACKUP_KEY)!==null||scope.getItem(PRIVATE_BACKUP_KEY)!==null)throw new Error('本机数据已变化，不会覆盖。')
      if(scope.getItem(PRIVATE_BACKUP_PREFERENCE_KEY)==='true')scope.setItem(PRIVATE_BACKUP_PREFERENCE_KEY,'false')
      scope.setItem(STORE_KEY,JSON.stringify(validatePrivateSnapshot(current.document,scope.profileId,scope.ownerId)))
      // A missing journal is safe: subsequent backup compares the actual cloud
      // content before writing. Do not undo an already-restored archive.
      try{scope.setItem(PRIVATE_BACKUP_KEY,JSON.stringify({owner_id:identity.ownerId,revision:current.revision,pending:null}))}catch{}
      publish({bindingRequired:false,scope,backupExists:false});return scope
    },
    backupOriginal(){if(!identity||!scope||!scope.active||!state.bindingRequired)throw new Error(NO_SCOPE);return scope.readRecoveryOriginal(BACKUP_KEY)},
    recoverSnapshot(expectedBackupRaw,consent){if(!identity||!scope||!scope.active||!state.bindingRequired)throw new Error(NO_SCOPE);if(scope.getItem(PRIVATE_BACKUP_PREFERENCE_KEY)==='true')scope.setItem(PRIVATE_BACKUP_PREFERENCE_KEY,'false');recoverVerifiedAccountSnapshot(scope,{consent,expectedBackupRaw});publish({bindingRequired:false,scope,backupExists:false});return scope},
    restoreBackup(text,consent){if(!identity||!scope||!scope.active||!state.bindingRequired)throw new Error(NO_SCOPE);if(scope.getItem(PRIVATE_BACKUP_PREFERENCE_KEY)==='true')scope.setItem(PRIVATE_BACKUP_PREFERENCE_KEY,'false');restoreAccountBackup({scope,text,consent,expectedRaw:scope.getItem(STORE_KEY)});publish({bindingRequired:false,scope,backupExists:false});return scope},
    refresh,
    async renameAccount(name){
      if(typeof api.setLiteName!=='function')throw new Error('账号昵称暂不可修改。')
      const result=await mutate(owner=>api.setLiteName(name,owner))
      publish({account:{...state.account,displayName:result.display_name}})
      return result
    },
    async invite(account){const r=requireInvitation(await mutate(owner=>api.requestMutual(account,owner)));await refresh();return r},
    async upgrade(partner){if(!lookup(state.partners,partner?.id))throw new Error(STALE);const r=requireInvitation(await mutate(owner=>api.upgradeMutual(partner.id,owner)));await refresh();return r},
    async respond(link,accept){const known=lookup(state.links,link?.id);if(!known||known.incoming!==true||known.mutual!==link.mutual)throw new Error(STALE);const r=await mutate(owner=>known.mutual?api.respondMutual(known.id,accept,owner):api.respondLink(known.id,accept,owner));if(r.status!==(accept?'accepted':'declined'))throw new Error('邀请已失效，请重新发起。');await refresh();return r},
    async cancel(link){const known=lookup(state.links,link?.id);if(!known||known.incoming!==false||known.mutual!==link.mutual)throw new Error(STALE);const r=await mutate(owner=>known.mutual?api.cancelMutual(known.id,owner):api.cancelLink(known.id,owner));await refresh();return r},
    async closeBuddy(partner){if(!lookup(state.partners,partner?.id))throw new Error(STALE);const r=await mutate(owner=>api.unlinkMutual(partner.id,owner));await refresh();return r},
    async logout(){checkEnabled();reset();return api.logout()},
    stop(){reset()},
  })
}
