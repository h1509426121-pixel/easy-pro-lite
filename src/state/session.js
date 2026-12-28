// 状态层的纯逻辑：启动读盘、落盘提交、当前训练人解析，以及档案 / 周计划方案的小工具。React 层只负责把它们接到界面。

import { isoNow } from '../core/date.js'
import { activateScheme, addScheme, deleteScheme, isScheme } from '../core/plans.js'
import { defaultTemplateKeyForName, importBackup, makeProfile, newDeviceDocument, normalizeSchemes, withProfile } from '../core/schema.js'
import { BACKUP_KEY, STORE_KEY, loadDevice, loadDocument, saveDevice, saveDocument, snapshotDocument } from '../core/store.js'

/** 本机默认进入人 > 上次停留的人 > 第一个档案。 */
export function resolveProfileId(document, device) {
  const exists = (id) => Boolean(id) && document.profiles.some((profile) => profile.id === id)
  if (exists(device.defaultProfileId)) return device.defaultProfileId
  if (exists(device.lastProfileId)) return device.lastProfileId
  return document.profiles[0]?.id || ''
}

/** 启动：读设备设置与文档；首次无数据建空白档案「我」；损坏回退后立即把可用文档写回，再留一份快照。 */
export function openSession(storage) {
  const device = loadDevice(storage)
  const { document: stored, warning: readWarning, skipMaintenance, recoveryRaw } = loadDocument(storage)
  let warning = readWarning
  const raw = stored || newDeviceDocument()
  // 读盘即规范化：重复 / 多套生效的方案在这里自愈，并把结果落盘。
  const document = normalizeSchemes(raw)
  if (!skipMaintenance) {
    try {
      if (!stored || warning || JSON.stringify(document) !== JSON.stringify(raw)) saveDocument(storage, document)
      snapshotDocument(storage)
    } catch {
      warning += '本次启动未能完成本机保存或快照，请先导出备份并检查存储空间。'
    }
  }
  return { document, device, profileId: resolveProfileId(document, device), warning, ...(typeof recoveryRaw === 'string' ? { recoveryRaw } : {}) }
}

export function commitDocument(storage, document) {
  return saveDocument(storage, document)
}

export function commitDevice(storage, device, patch) {
  const next = { ...device, ...patch }
  saveDevice(storage, next)
  return next
}

/** 导入全量备份并替换本机数据；没有任何档案的备份补一个空白档案，保证界面始终有当前训练人。 */
export function replaceDocument(storage, text, { allowSingleCopyOnFreshQuota = false } = {}) {
  let next = importBackup(text)
  if (!next.profiles.length) next = addProfile(next, '我').document
  const previous = [STORE_KEY, BACKUP_KEY].map(key => [key, storage.getItem(key)])
  try {
    const raw = saveDocument(storage, next)
    try {
      snapshotDocument(storage)
    } catch (error) {
      // A verified first-launch import from an external file can fit as one
      // copy even when a second, identical local snapshot exceeds the quota.
      // Do not use this exception for existing archives, generic write
      // failures, partial writes, or a failed primary. On reopen the usual
      // maintenance warning reports that no snapshot could be created.
      if (allowSingleCopyOnFreshQuota && previous.every(([, old]) => old === null)
          && error?.name === 'QuotaExceededError'
          && storage.getItem(STORE_KEY) === raw && storage.getItem(BACKUP_KEY) === null) return next
      throw error
    }
  } catch (error) {
    // localStorage 单次写是原子的，主键和快照合在一起不是；恢复已改动的键。
    let restored = true
    for (const [key, raw] of previous) {
      try {
        if (storage.getItem(key) === raw) continue
        if (raw === null) storage.removeItem(key)
        else storage.setItem(key, raw)
        if (storage.getItem(key) !== raw) restored = false
      } catch { restored = false }
    }
    if (!restored) throw new Error('导入中断，无法确认本机数据已完整还原；请保留原备份并检查存储空间。', { cause: error })
    throw error
  }
  return next
}

export function addProfile(document, name) {
  const profile = makeProfile(name)
  const { document: withPlan, scheme } = addScheme(withProfile(document, profile), profile.id, defaultTemplateKeyForName(profile.name))
  return { document: activateScheme(withPlan, scheme.id), profile }
}

/**
 * 新建时可在显示名后加序号，方便用户辨认。方案身份由 ID 决定，不以名称去重。
 */
export function uniqueSchemeName(schemes, name) {
  const base = (String(name ?? '').trim() || '周计划').slice(0,100)
  let next = base
  for (let n = 2; schemes.some((entry) => entry.name === next); n += 1) {
    const suffix=` ${n}`
    next=base.slice(0,100-suffix.length)+suffix
  }
  return next
}

/** 切换 / 删除方案会改动 active 标记但不改时间戳；这里统一拨到当前时间，让它能按条同步出去。 */
function touchSchemes(document, profileId) {
  const stamp = isoNow()
  return { ...document, plans: document.plans.map((entry) => (isScheme(entry) && entry.profileId === profileId ? { ...entry, updatedAt: stamp } : entry)) }
}

export function switchScheme(document, schemeId) {
  const target = document.plans.find((entry) => isScheme(entry) && entry.id === schemeId)
  if (!target) return document
  const next = activateScheme(document, schemeId)
  return next === document ? document : touchSchemes(next, target.profileId)
}

export function removeScheme(document, schemeId) {
  const target = document.plans.find((entry) => isScheme(entry) && entry.id === schemeId)
  return target ? touchSchemes(deleteScheme(document, schemeId), target.profileId) : document
}

/**
 * 存储写入失败时底层抛的是浏览器 DOMException（QuotaExceededError / SecurityError），
 * 把错误名直接摆给用户没人看得懂；这里统一换成一句人话，其余错误原样返回。
 */
export function storageErrorText(error) {
  const name = String(error?.name || '')
  const message = String(error?.message || '')
  if (/quota/i.test(name) || /quota/i.test(message)) return '本机存储空间不足，这次修改没有保存，请先导出备份再清理空间'
  if (/security|notallowed|denied/i.test(name) || /denied|disabled|insecure/i.test(message)) return '浏览器禁用了本机存储，这次修改没有保存，请在浏览器设置里允许本站点保存数据'
  return message || '本机存储写入失败，这次修改没有保存'
}

/** 记住某人某天某动作的替换器械（device.subs）。 */
export function rememberSubstitution(device, profileId, day, moveId, equipmentId) {
  const mine = device.subs?.[profileId] ?? {}
  return { ...device.subs, [profileId]: { ...mine, [day]: { ...(mine[day] ?? {}), [moveId]: equipmentId } } }
}

/** 记住某人某天跳过的计划动作（device.skipped）：只影响当天，不写进同步文档。 */
export function rememberSkip(device, profileId, day, moveId) {
  const mine = device.skipped?.[profileId] ?? {}
  return { ...device.skipped, [profileId]: { ...mine, [day]: { ...(mine[day] ?? {}), [moveId]: true } } }
}

/** 撤销某人某天某动作的跳过。 */
export function clearSkip(device, profileId, day, moveId) {
  const mine = { ...(device.skipped?.[profileId] ?? {}) }
  const forDay = { ...(mine[day] ?? {}) }
  delete forDay[moveId]
  mine[day] = forDay
  return { ...device.skipped, [profileId]: mine }
}

/** 记住某人某天临时套用周几的计划（device.dayOverrides）：调休顺延用，不写进同步文档。 */
export function rememberDayOverride(device, profileId, day, weekday) {
  const mine = device.dayOverrides?.[profileId] ?? {}
  return { ...device.dayOverrides, [profileId]: { ...mine, [day]: weekday } }
}

/** 撤销某人某天的调休覆盖，回到日历当天的原计划。 */
export function clearDayOverride(device, profileId, day) {
  const mine = { ...(device.dayOverrides?.[profileId] ?? {}) }
  delete mine[day]
  return { ...device.dayOverrides, [profileId]: mine }
}
