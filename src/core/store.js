// 本机持久化：写入即落盘 + 回读校验；解析失败时保留损坏内容并回退到上一次可用快照。

import { emptyDocument, TRAINING_ARRAYS, validCalendarDay, validateDocument } from './schema.js'

export const STORE_KEY = 'easy-pro-store-v1'
export const BACKUP_KEY = `${STORE_KEY}.bak`
export const CORRUPT_KEY = `${STORE_KEY}.corrupt`
export const DEVICE_KEY = 'easy-pro-device-v1'

export const DEFAULT_DEVICE = Object.freeze({
  theme: 'system',
  defaultProfileId: '',
  lastProfileId: '',
  subs: {},
})

function readCandidate(raw) {
  if (raw === null) return null
  try {
    const original = JSON.parse(raw)
    let value = original, isolatedDates = 0
    const error = validateDocument(value)
    // A legacy malformed date alone must not hide newer valid rows behind an
    // older backup. We keep the *entire* original byte-for-byte before writing
    // the usable remainder; the bad row is never rewritten or assigned a date.
    if (error === '备份记录日期不正确，请核对原件') {
      value = { ...original }
      for (const field of ['sets', 'sports', 'bodyStats']) {
        if (!Array.isArray(original[field])) continue
        value[field] = original[field].filter(row => row.day === undefined || validCalendarDay(row.day))
        isolatedDates += original[field].length - value[field].length
      }
    }
    if (validateDocument(value) || !TRAINING_ARRAYS.some(field => Array.isArray(value[field]))) return null
    const complete = TRAINING_ARRAYS.every(field => Array.isArray(value[field]))
    return { complete, isolatedDates, document: complete ? value : { ...emptyDocument(), ...value } }
  } catch { return null }
}

const recoveryKey = index => index === 0 ? CORRUPT_KEY : `${CORRUPT_KEY}.${index}`

function readRecoveryHistory(storage) {
  const originals = []
  // 首次仍使用原版隔离键。后续事故只追加新键，不改写任一历史原件；
  // 连续编号不需要另一份可能和原件写入失步的索引。
  for (let index = 0; ; index++) {
    const raw = storage.getItem(recoveryKey(index))
    if (raw === null) return originals
    originals.push(raw)
  }
}

/** 可逆导出历次事故的原文，包括本次因空间不足尚未能另存的原件。单份保持原格式。 */
export function recoveryExportText(storage, pendingRaw) {
  let originals = []
  try { originals = readRecoveryHistory(storage ?? globalThis.localStorage) } catch { /* 锁定时至少允许取回尚未另存的原件。 */ }
  if (typeof pendingRaw === 'string' && !originals.includes(pendingRaw)) originals.push(pendingRaw)
  if (!originals.length) return null
  return originals.length === 1 ? originals[0] : JSON.stringify({ format: 'easy-pro-recovery-history-v2', originals })
}

/** 在尝试替换原始数据之前，必须能逐字节回读其副本。 */
export function preserveRecoveryRaw(storage, raw) {
  try {
    const history = readRecoveryHistory(storage)
    if (history.includes(raw)) return
    const key = recoveryKey(history.length)
    try {
      storage.setItem(key, raw)
      if (storage.getItem(key) !== raw) throw new Error()
    } catch (error) {
      // 此键原本不存在。若设备出现截断，清掉失败写入，旧历史不动。
      // 清理若也失败，主档/快照仍不得轮换。
      try { if (storage.getItem(key) !== null) storage.removeItem(key) } catch { /* 不覆盖旧数据 */ }
      throw error
    }
  } catch {
    throw new Error('本机异常数据未能另存，已暂停保存、恢复和云同步。请释放设备空间，不要清除本站数据，然后重试。')
  }
}

/** 先选完整主键或快照，再退到可修复的旧版集合；任何回写都不得销毁唯一一份原始数据。 */
export function loadDocument(storage) {
  const raw = storage.getItem(STORE_KEY)
  const backupRaw = storage.getItem(BACKUP_KEY)
  if (raw === null && backupRaw === null) return { document: null, warning: '' }
  const primary = readCandidate(raw)
  const backup = readCandidate(backupRaw)
  const chosen = primary?.complete ? primary : backup?.complete ? backup : primary || backup

  // 主档回退，或启动将轮换掉错误/不完整快照时，都必须先保留将被销毁的原文。
  // 不隔离健康且完整的旧快照；其按正常流程轮换。被选中的可补齐旧格式也不会丢弃记录。
  const rejectedMain = raw !== null && (!primary || chosen !== primary || primary.isolatedDates > 0)
  const rejectedBackup = backupRaw !== null && (!backup || backup.isolatedDates > 0 || (!backup.complete && chosen !== backup))
  const bothRejected = rejectedMain && rejectedBackup && raw !== backupRaw
  const rejected = bothRejected
    ? JSON.stringify({ format: 'easy-pro-recovery-raw-v1', originals: { [STORE_KEY]: raw, [BACKUP_KEY]: backupRaw } })
    : rejectedMain ? raw : rejectedBackup ? backupRaw : null
  if (rejected !== null) {
    try {
      preserveRecoveryRaw(storage, rejected)
    } catch (error) {
      return { document: chosen?.document ?? null, warning: error.message, skipMaintenance: true, recoveryRaw: rejected }
    }
  }
  if (chosen?.isolatedDates) {
    return { document: chosen.document, warning: `已隔离 ${chosen.isolatedDates} 条日期异常记录，所有可读记录仍保留；完整原文可在备份与恢复中导出。` }
  }
  if (chosen === primary && primary?.complete) {
    return { document: primary.document, warning: rejectedBackup ? '本机快照异常，原文已另存，可在备份与恢复中导出。请核对现有记录。' : '' }
  }
  if (chosen) return {
    document: chosen.document,
    warning: chosen === backup ? '本机数据缺失或无法读取，已回退到上一次可用快照，请核对记录。' : '已补齐旧版本机数据的缺省集合，请核对记录。',
  }
  return { document: null, warning: bothRejected
    ? '本机数据和快照均无法读取。两份原始文本已一起另存，可在备份与恢复中导出，请勿清除本机数据。'
    : '本机数据无法读取，原内容已另存为恢复原件（corrupt），可在备份与恢复中导出。' }
}

export function saveDocument(storage, document) {
  const raw = JSON.stringify(document)
  storage.setItem(STORE_KEY, raw)
  if (storage.getItem(STORE_KEY) !== raw) throw new Error('写入校验失败，请检查本机存储空间')
  return raw
}

export function snapshotDocument(storage) {
  const raw = storage.getItem(STORE_KEY)
  if (raw !== null) {
    storage.setItem(BACKUP_KEY, raw)
    if (storage.getItem(BACKUP_KEY) !== raw) throw new Error('快照写入校验失败')
  }
}

export function loadDevice(storage) {
  try {
    const raw = storage.getItem(DEVICE_KEY)
    if (!raw) return { ...DEFAULT_DEVICE }
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ...DEFAULT_DEVICE }
    return { ...DEFAULT_DEVICE, ...parsed, subs: parsed.subs && typeof parsed.subs === 'object' ? parsed.subs : {} }
  } catch {
    return { ...DEFAULT_DEVICE }
  }
}

export function saveDevice(storage, device) {
  const raw = JSON.stringify(device)
  storage.setItem(DEVICE_KEY, raw)
  if (storage.getItem(DEVICE_KEY) !== raw) throw new Error('设置写入校验失败')
}
