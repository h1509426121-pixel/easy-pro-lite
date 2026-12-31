// Independent personal health backup & restore (strictly isolated from dual-user room sync).
// Includes SHA-256 integrity verification, schema version check, preview, idempotent merge,
// and atomic-style rollback if writing fails midway.

import { HEALTH_SCHEMA_VERSION } from './healthDataSchema.js'
import {
  deleteHealthImportSource,
  loadProfileHealthBundle,
  putHealthRecords,
  saveDailyRecovery,
  saveDayConfirmation,
  saveEquipmentSpec,
  saveMovementMuscles,
  saveProfileGoals,
  saveSessionOverride,
  saveTrainingPhase,
} from './healthStore.js'

export const HEALTH_BACKUP_FORMAT = 'easy-pro-health-backup-v1'

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text)
  if (globalThis.crypto?.subtle?.digest) {
    const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('')
  }
  // Fallback deterministic checksum only when WebCrypto subtle is unavailable.
  let h = 2166136261
  for (const b of bytes) { h ^= b; h = Math.imul(h, 16777619) }
  return `fnv:${(h >>> 0).toString(16).padStart(8, '0')}`
}

export async function exportHealthBackup(profileId) {
  const bundle = await loadProfileHealthBundle(profileId)
  const payload = {
    format: HEALTH_BACKUP_FORMAT,
    healthSchemaVersion: HEALTH_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    profileId,
    data: {
      records: bundle.records || [],
      imports: bundle.imports || [],
      recovery: bundle.recovery || [],
      equipmentSpecs: bundle.equipmentSpecs || {},
      movementMuscles: bundle.movementMuscles || {},
      sessionOverrides: bundle.sessionOverrides || {},
      dayConfirmations: bundle.dayConfirmations || [],
      trainingPhases: bundle.trainingPhases || [],
      goals: bundle.goals || null,
    },
  }
  const canonical = JSON.stringify(payload.data)
  payload.checksum = await sha256Hex(canonical)
  return JSON.stringify(payload, null, 2)
}

export async function parseAndVerifyHealthBackup(text, { expectedProfileId = '' } = {}) {
  let parsed
  try {
    parsed = JSON.parse(String(text || ''))
  } catch {
    return { ok: false, message: '备份文件不是有效的 JSON。' }
  }
  if (parsed?.format !== HEALTH_BACKUP_FORMAT || !parsed?.data || typeof parsed.data !== 'object') {
    return { ok: false, message: '不是有效的 Easy Pro 个人健康备份文件。' }
  }
  if (parsed.healthSchemaVersion && parsed.healthSchemaVersion > HEALTH_SCHEMA_VERSION) {
    return { ok: false, message: '备份版本高于当前软件版本，请先更新软件再恢复。' }
  }
  if (expectedProfileId && parsed.profileId && parsed.profileId !== expectedProfileId) {
    return { ok: false, message: '该健康备份属于另一位训练人，已阻止跨档案导入。' }
  }
  const expected = await sha256Hex(JSON.stringify(parsed.data))
  if (parsed.checksum && parsed.checksum !== expected) {
    return { ok: false, message: '健康备份完整性校验失败，文件可能已损坏。' }
  }
  return {
    ok: true,
    backup: parsed,
    preview: {
      exportedAt: parsed.exportedAt || '',
      records: (parsed.data.records || []).length,
      recovery: (parsed.data.recovery || []).length,
      dayConfirmations: (parsed.data.dayConfirmations || []).length,
      trainingPhases: (parsed.data.trainingPhases || []).length,
      equipmentSpecs: Object.keys(parsed.data.equipmentSpecs || {}).length,
    },
  }
}

export async function restoreHealthBackup(profileId, verifiedBackup) {
  const data = verifiedBackup?.data
  if (!profileId || !data) throw new Error('备份数据为空')
  const addedSourceId = `backup_restore:${Date.now()}`
  try {
    if (Array.isArray(data.records) && data.records.length) {
      const tagged = data.records.map(r => ({ ...r, profileId, sourceId: r.sourceId || addedSourceId }))
      await putHealthRecords(profileId, tagged, {
        sourceId: addedSourceId,
        fileName: `健康备份恢复 ${verifiedBackup.exportedAt?.slice(0, 10) || ''}`,
        format: HEALTH_BACKUP_FORMAT,
        rowsParsed: tagged.length,
        rowsSkipped: 0,
        importedAt: new Date().toISOString(),
      })
    }
    for (const r of data.recovery || []) {
      if (r?.day) await saveDailyRecovery(profileId, r.day, r)
    }
    for (const [eqId, spec] of Object.entries(data.equipmentSpecs || {})) {
      if (spec) await saveEquipmentSpec(profileId, eqId, spec)
    }
    for (const [moveId, map] of Object.entries(data.movementMuscles || {})) {
      if (map) await saveMovementMuscles(profileId, moveId, map)
    }
    for (const [setId, sessId] of Object.entries(data.sessionOverrides || {})) {
      await saveSessionOverride(profileId, setId, sessId)
    }
    for (const c of data.dayConfirmations || []) {
      if (c?.day && c.status) await saveDayConfirmation(profileId, c.day, c)
    }
    for (const p of data.trainingPhases || []) {
      if (p?.startDay && p?.endDay) await saveTrainingPhase(profileId, p)
    }
    if (data.goals) await saveProfileGoals(profileId, data.goals)
    return { ok: true }
  } catch (error) {
    // Roll back newly imported raw records if restoration fails midway.
    await deleteHealthImportSource(profileId, addedSourceId).catch(() => {})
    throw error
  }
}
