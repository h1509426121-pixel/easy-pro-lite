// 本机持久化：写入即落盘 + 回读校验；解析失败时保留损坏内容并回退到上一次可用快照。

import { validateDocument } from './schema.js'

export const STORE_KEY = 'easy-pro-store-v1'
export const BACKUP_KEY = `${STORE_KEY}.bak`
export const CORRUPT_KEY = `${STORE_KEY}.corrupt`
export const DEVICE_KEY = 'easy-pro-device-v1'

export const DEFAULT_DEVICE = Object.freeze({
  theme: 'system',
  defaultProfileId: '',
  lastProfileId: '',
  mapMode: 'portrait',
  subs: {},
})

/** 返回 { document, warning }；document 为 null 表示本机还没有任何数据。 */
export function loadDocument(storage) {
  const raw = storage.getItem(STORE_KEY)
  if (raw === null) return { document: null, warning: '' }
  try {
    const parsed = JSON.parse(raw)
    const error = validateDocument(parsed)
    if (error) throw new Error(error)
    return { document: parsed, warning: '' }
  } catch {
    try {
      storage.setItem(CORRUPT_KEY, raw)
    } catch {
      /* 存储已满时只保留原键 */
    }
    const backup = storage.getItem(BACKUP_KEY)
    if (backup) {
      try {
        const parsed = JSON.parse(backup)
        if (!validateDocument(parsed)) {
          return { document: parsed, warning: '本机数据无法读取，已回退到上一次可用快照，请核对记录。' }
        }
      } catch {
        /* 快照也不可用 */
      }
    }
    return { document: null, warning: '本机数据无法读取，原内容已另存为 easy-pro-store-v1.corrupt。' }
  }
}

export function saveDocument(storage, document) {
  const raw = JSON.stringify(document)
  storage.setItem(STORE_KEY, raw)
  if (storage.getItem(STORE_KEY) !== raw) throw new Error('写入校验失败，请检查本机存储空间')
}

export function snapshotDocument(storage) {
  const raw = storage.getItem(STORE_KEY)
  if (raw !== null) storage.setItem(BACKUP_KEY, raw)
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
