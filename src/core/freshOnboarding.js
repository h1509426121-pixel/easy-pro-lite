import { normalizeLiteNickname } from './guestAdoption.js'
// Fresh-device onboarding must never classify an existing or damaged archive by nickname.
// The caller holds the existing single-writer gate, and exposes app storage key names
// as well as guarded reads, so even an orphan account-scoped archive bypasses onboarding.
import { STORE_KEY, BACKUP_KEY, CORRUPT_KEY, DEVICE_KEY, saveDocument } from './store.js'
import { CLOUD_KEY } from './cloudSync.js'
import { ACCOUNT_PARTNER_SESSION_KEY, ACCOUNT_PARTNER_LEASE_KEY } from './accountPartnerV2.js'
import { ACCOUNT_BINDINGS_KEY } from './accountScope.js'
import { newDeviceDocument, parseBackup, summarize } from './schema.js'
import { replaceDocument } from '../state/session.js'
import { TEMPLATES, cloneTemplateDays } from '../data/planTemplates.js'

export const GUEST_ORIGIN_KEY = 'easy-pro-lite-v3-guest-origin-v1'
const INSTALL_KEYS = [
  STORE_KEY, BACKUP_KEY, CORRUPT_KEY, DEVICE_KEY, CLOUD_KEY,
  ACCOUNT_PARTNER_SESSION_KEY, ACCOUNT_PARTNER_LEASE_KEY, ACCOUNT_BINDINGS_KEY, GUEST_ORIGIN_KEY,
]

export function isFreshInstall(storage, listKeys) {
  if (INSTALL_KEYS.some(key => storage.getItem(key) !== null)) return false
  // Numbered recovery files, dormant account archives, and future app-owned keys
  // are evidence of an existing installation. Do not inspect unrelated values.
  return !listKeys().some(key => typeof key === 'string' && key.startsWith('easy-pro-'))
}

export function nicknameError(nickname) {
  if(typeof nickname!=='string')return '请输入有效的昵称'
  if(!nickname.trim())return '请输入昵称'
  let name
  try{name=normalizeLiteNickname(nickname)}catch{return '请输入有效的昵称'}
  return Array.from(name).length>24?'昵称最多 24 个字符':''
}

export function persistFreshProfile(storage, nickname, listKeys) {
  const invalid = nicknameError(nickname)
  if (invalid) throw new Error(invalid)
  if (!isFreshInstall(storage, listKeys)) throw new Error('已发现原有训练数据，请重新打开软件，不会覆盖原档案。')
  const document = newDeviceDocument()
  // Use the same unique ID and default plan schema as the original first-run
  // document. Nickname is display-only, never a proof of remote ownership.
  document.profiles[0] = { ...document.profiles[0], name: nickname.trim(), gymMode: 'generic', planSetupEligible: true }
  // A friend may train anywhere; do not preload the existing gym's stations.
  document.plans[0] = { ...document.plans[0], source: 'blank', name: TEMPLATES.blank.name, days: cloneTemplateDays('blank') }
  const raw = JSON.stringify(document)
  try {
    saveDocument(storage, document)
  } catch (error) {
    // The only key written was absent before this operation. Roll back a
    // partial/failed first write only if its contents are identifiable as ours.
    // Never erase an unexpectedly changed or inaccessible original.
    try {
      const current = storage.getItem(STORE_KEY)
      if (current !== null && raw.startsWith(current) && storage.getItem(STORE_KEY) === current) {
        storage.removeItem(STORE_KEY)
        if (storage.getItem(STORE_KEY) !== null) throw new Error('rollback')
      } else if (current !== null) throw new Error('uncertain')
    } catch {
      throw new Error('本机保存异常，请重新打开并保留原件，不要清除软件数据。', { cause: error })
    }
    throw new Error('昵称未能保存，请检查本机存储空间后重试。', { cause: error })
  }
  // Local evidence for a later explicit, verified guest-to-account claim. It
  // cannot establish cloud identity. A missing marker is deliberately safer
  // than losing the successfully saved profile on a second write failure.
  const origin = JSON.stringify({ format: 'easy-pro-lite-v3-never-shared', profileId: document.profiles[0].id })
  try {
    if (storage.getItem(GUEST_ORIGIN_KEY) === null) {
      storage.setItem(GUEST_ORIGIN_KEY, origin)
      if (storage.getItem(GUEST_ORIGIN_KEY) !== origin) throw new Error('marker')
    }
  } catch {
    try {
      const current = storage.getItem(GUEST_ORIGIN_KEY)
      if (current !== null && origin.startsWith(current) && storage.getItem(GUEST_ORIGIN_KEY) === current) storage.removeItem(GUEST_ORIGIN_KEY)
    } catch { /* valid profile remains; invalid/missing marker must fail eligibility */ }
  }
  return document
}


// A returning user can restore a local JSON backup before naming a fresh
// profile, but account-bound backup envelopes always require verified identity.
export function previewFreshBackup(text) {
  if (typeof text !== 'string' || text.length > 20 * 1024 * 1024 || new TextEncoder().encode(text).length > 20 * 1024 * 1024) throw new Error('请选择不超过 20 MB 的训练备份。')
  let envelope
  try { envelope = JSON.parse(text) } catch { throw new Error('不是有效的 JSON 备份文件。') }
  if (envelope?.format === 'easy-pro-lite-account-backup-v2' || (envelope?.ownerId && envelope?.document)) {
    throw new Error('这是正式账号的个人备份。请先开启并核对原账号后恢复。')
  }
  const document = parseBackup(text)
  if (!document.profiles.length) throw new Error('备份没有训练人档案，请选择完整的训练备份。')
  return summarize(document)
}

export function restoreFreshBackup(storage, text, listKeys, confirmed) {
  if (confirmed !== true) throw new Error('请先核对并确认这份备份。')
  previewFreshBackup(text)
  if (!isFreshInstall(storage,listKeys)) throw new Error('本机已有训练数据，请重新打开软件后在设置中核对恢复，不会覆盖原档案。')
  // Existing transactional import is reused. Only first-launch restore may
  // retain a verified main document when its duplicate snapshot hits quota.
  // No account claim or never-shared marker is inferred from imported files.
  return replaceDocument(storage,text,{allowSingleCopyOnFreshQuota:true})
}
