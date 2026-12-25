import { sameEntry } from './entryDraft.js'

// correctionBackups 是已有的本机导出字段；不属于云同步类型或现有训练记录。
export const ORPHAN_RECOVERY_TYPE = 'syncOrphanRecovery'
export const orphanRecoveries = document => (document.correctionBackups ?? []).filter(entry => entry.entryType === ORPHAN_RECOVERY_TYPE)
export const orphanRecoveryCount = document => orphanRecoveries(document).length

export function orphanRecoveryMessage(document) {
  const count = orphanRecoveryCount(document)
  return count ? `有 ${count} 条同步冲突原件已保留，未混入其他训练人。请导出完整备份，核对后再恢复。` : ''
}

export function preserveOrphan(document, kind, row, version, ownerDeletedAt, childDeletedAt) {
  const item = {entryType: ORPHAN_RECOVERY_TYPE, kind, itemId: row.id, profileId: row.profileId, version, ownerDeletedAt, ...(childDeletedAt !== undefined ? {childDeletedAt} : {}), record: row}
  // 同一原始版本和内容反复拉取不增加条目；如同时间有不同内容，保留两份，不猜哪份正确。
  if (orphanRecoveries(document).some(saved => sameEntry(saved, item))) return document
  return {...document, correctionBackups:[...(document.correctionBackups ?? []),item]}
}
