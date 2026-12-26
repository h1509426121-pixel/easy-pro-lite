// Glue for the redesigned Lite buddy UI. No automatic account/room migration;
// authenticated scope is separate, and a revoked/stale operation never updates UI.
import { verifiedAccountIdentity,createAccountScopedStorage,persistLegacyBinding,planOwnedDocument,initVerifiedAccountDocument,recoverVerifiedAccountSnapshot,restoreAccountBackup } from './accountScope.js'
import { STORE_KEY,BACKUP_KEY } from './store.js'

const NO_SCOPE='请先登录并确认自己的训练档案。'
const PRIVATE_ONLY='先关闭旧共享或个人口令同步；原有训练记录会保留。'
const STALE='训练搭子或登录状态刚刚变化，请重试。'
export function createFormalBuddyController({enabled=false,api,storage,getLegacyCloud}={}){
  let identity=null,scope=null,epoch=0,refreshId=0
  let state={enabled,account:null,bindingRequired:false,scope:null,partners:[],links:[],error:''}
  const listeners=new Set()
  const publish=patch=>{state={...state,...patch};for(const listener of listeners)listener()}
  const checkEnabled=()=>{if(!enabled)throw new Error('训练搭子暂未开放。')}
  const checkPrivate=()=>{
    checkEnabled()
    try {if(getLegacyCloud()?.roomKey!=='')throw new Error(PRIVATE_ONLY)}
    catch(error){scope?.freeze();throw error}
  }
  const reset=()=>{epoch++;refreshId++;scope?.freeze();scope=null;identity=null;publish({account:null,bindingRequired:false,scope:null,partners:[],links:[],error:''})}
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
    const account={userId:identity.ownerId,legacyProfileId:identity.legacyProfileId||identity.ownerId,displayName:String(me.display_name??me.name??'')}
    publish({account,bindingRequired:!hasExisting,scope:hasExisting?scope:null,backupExists:!hasExisting&&scope.readRecoveryOriginal(BACKUP_KEY)!==null,partners:[],links:[]})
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
    async restore(){checkPrivate();reset();const started=epoch;const me=await api.restore();if(me)return attach(me,started);return null},
    bind({confirm,copyExactClaim,expectedLegacyRaw}={}){
      checkPrivate()
      if(!identity||!scope||!scope.active||!state.bindingRequired||confirm!==true||typeof copyExactClaim!=='boolean')throw new Error(NO_SCOPE)
      if(storage.getItem(STORE_KEY)!==expectedLegacyRaw)throw new Error('旧训练记录已变化，请重新确认。')
      if(scope.getItem(STORE_KEY)!==null||scope.getItem(BACKUP_KEY)!==null)throw new Error('已有账户原件，请先查看恢复选项。')
      if(copyExactClaim){
        const old=JSON.parse(expectedLegacyRaw)
        const {binding}=persistLegacyBinding({storage,identity,document:old,reviewedDocument:old,profileId:scope.profileId,consent:true,oldCloud:getLegacyCloud()})
        const {document}=planOwnedDocument({identity,document:old,binding})
        scope.setItem(STORE_KEY,JSON.stringify(document))
      }else initVerifiedAccountDocument(scope,state.account.displayName)
      if(scope.getItem(STORE_KEY)===null)throw new Error('个人档案未能完全保存。')
      publish({bindingRequired:false,scope});return scope
    },
    backupOriginal(){if(!identity||!scope||!scope.active||!state.bindingRequired)throw new Error(NO_SCOPE);return scope.readRecoveryOriginal(BACKUP_KEY)},
    recoverSnapshot(expectedBackupRaw,consent){if(!identity||!scope||!scope.active||!state.bindingRequired)throw new Error(NO_SCOPE);recoverVerifiedAccountSnapshot(scope,{consent,expectedBackupRaw});publish({bindingRequired:false,scope,backupExists:false});return scope},
    restoreBackup(text,consent){if(!identity||!scope||!scope.active||!state.bindingRequired)throw new Error(NO_SCOPE);restoreAccountBackup({scope,text,consent,expectedRaw:scope.getItem(STORE_KEY)});publish({bindingRequired:false,scope,backupExists:false});return scope},
    refresh,
    async invite(account){const r=requireInvitation(await mutate(owner=>api.requestMutual(account,owner)));await refresh();return r},
    async upgrade(partner){if(!lookup(state.partners,partner?.id))throw new Error(STALE);const r=requireInvitation(await mutate(owner=>api.upgradeMutual(partner.id,owner)));await refresh();return r},
    async respond(link,accept){const known=lookup(state.links,link?.id);if(!known||known.incoming!==true||known.mutual!==link.mutual)throw new Error(STALE);const r=await mutate(owner=>known.mutual?api.respondMutual(known.id,accept,owner):api.respondLink(known.id,accept,owner));if(r.status!==(accept?'accepted':'declined'))throw new Error('邀请已失效，请重新发起。');await refresh();return r},
    async cancel(link){const known=lookup(state.links,link?.id);if(!known||known.incoming!==false||known.mutual!==link.mutual)throw new Error(STALE);const r=await mutate(owner=>known.mutual?api.cancelMutual(known.id,owner):api.cancelLink(known.id,owner));await refresh();return r},
    async closeBuddy(partner){if(!lookup(state.partners,partner?.id))throw new Error(STALE);const r=await mutate(owner=>api.unlinkMutual(partner.id,owner));await refresh();return r},
    async logout(){checkEnabled();reset();return api.logout()},
    stop(){reset()},
  })
}
