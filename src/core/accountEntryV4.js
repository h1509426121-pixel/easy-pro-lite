// A local routing hint is never proof of authentication. It only prevents a
// failed sign-up or logout from reopening a new installation as a guest.
import {STORE_KEY,BACKUP_KEY,CORRUPT_KEY} from './store.js'
import {CLOUD_KEY} from './cloudSync.js'
import {emptyDocument,importBackup} from './schema.js'
import {normalizeAccountName} from './accountName.js'
export const ACCOUNT_ENTRY_V4_KEY='easy-pro-v4-account-entry'
export const ACCOUNT_LAST_NAME_V4_KEY='easy-pro-v4-last-verified-name'
const marker='account-v4'
const localOriginal=storage=>[STORE_KEY,BACKUP_KEY,CORRUPT_KEY,CLOUD_KEY].some(k=>storage.getItem(k)!==null)
export function accountEntryV4(storage,fresh,enabled) {
  if(localOriginal(storage))return false
  // Keep the protected entry route even if the new feature is temporarily
  // disabled, so an OTA rollback cannot silently open the legacy data path.
  return storage.getItem(ACCOUNT_ENTRY_V4_KEY)===marker || (enabled===true&&fresh===true)
}
export function markAccountEntryV4(storage) {
  if(localOriginal(storage))throw Error('本机已有训练档案，不会覆盖原记录。')
  storage.setItem(ACCOUNT_ENTRY_V4_KEY,marker)
  if(storage.getItem(ACCOUNT_ENTRY_V4_KEY)!==marker)throw Error('无法保存账号准备状态，请重试。')
}
export function rememberAccountNameV4(storage,account){
  const name=account?.accountName
  if(storage.getItem(ACCOUNT_ENTRY_V4_KEY)!==marker||typeof name!=='string'||normalizeAccountName(name)!==name)return false
  // A display/autofill convenience only; never auth or cloud authority.
  try{storage.setItem(ACCOUNT_LAST_NAME_V4_KEY,name);return storage.getItem(ACCOUNT_LAST_NAME_V4_KEY)===name}catch{return false}
}
export function lastAccountNameV4(storage){
  const raw=storage.getItem(ACCOUNT_LAST_NAME_V4_KEY)
  return typeof raw==='string'&&normalizeAccountName(raw)===raw?raw:undefined
}
export function newAccountDocumentV4(ownerId, name) {
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(ownerId)||typeof name!=='string'||!name.trim()||Array.from(name).length>24)throw Error('账号身份无法核对。')
  const d=emptyDocument()
  d.profiles=[{id:ownerId,name,gymMode:'generic',planSetupEligible:true}]
  return importBackup(JSON.stringify(d))
}
