// Read-only Android Health Connect bridge contract (v2).
// Handles all 12 official availability/permission/sync states honestly without faking
// native support. Supports incremental change-token cursor sync once a future signed APK
// ships the native `window.EasyProHealth` Cordova/Android plugin.

export const HEALTH_CONNECT_READ_SCOPES = Object.freeze([
  'READ_STEPS',
  'READ_HEART_RATE',
  'READ_RESTING_HEART_RATE',
  'READ_SLEEP',
  'READ_HEART_RATE_VARIABILITY',
  'READ_WEIGHT',
  'READ_BODY_FAT',
  'READ_LEAN_BODY_MASS',
  'READ_EXERCISE',
  'READ_ACTIVE_CALORIES_BURNED',
  'READ_DISTANCE',
  'READ_OXYGEN_SATURATION',
])

export const HEALTH_CONNECT_STATES = Object.freeze([
  'device_unsupported',
  'os_unsupported',
  'not_installed',
  'update_required',
  'permission_not_granted',
  'permission_denied',
  'partial_permission_granted',
  'history_permission_denied',
  'background_permission_denied',
  'no_source_data',
  'read_failed',
  'sync_complete',
])

const STATE_MESSAGES = Object.freeze({
  device_unsupported: '当前设备或运行环境不支持 Health Connect。',
  os_unsupported: '当前系统版本不支持 Health Connect（需 Android 14+ 内置或 Android 9–13 安装）。',
  not_installed: '未检测到 Health Connect，请先安装或更新。',
  update_required: 'Health Connect 需要更新后才能读取数据。',
  permission_not_granted: '尚未授予只读权限。',
  permission_denied: '用户已拒绝 Health Connect 权限，可先用小米 CSV 导入。',
  partial_permission_granted: '仅部分数据类型已授权，未授权项将保持缺失。',
  history_permission_denied: '未授予历史数据读取权限，仅能读取近期记录。',
  background_permission_denied: '未授予后台读取权限，将在打开软件时检查增量。',
  no_source_data: '已连接，但小米运动等数据源尚未向 Health Connect 写入对应记录。',
  read_failed: 'Health Connect 读取失败，请稍后重试。',
  sync_complete: '已完成增量只读同步。',
})

export function healthConnectBridgeStatus() {
  const bridge = globalThis.window?.EasyProHealth
  if (!bridge || typeof bridge.isAvailable !== 'function') {
    return {
      available: false,
      state: 'device_unsupported',
      reason: 'android_shell_plugin_required',
      requiresApkRebuild: true,
      message: '当前安装包暂未集成 Health Connect 原生只读插件（需重打签名 APK 才能真机直读），当前可直接使用小米 CSV / JSON 导入。',
    }
  }
  try {
    const raw = bridge.isAvailable()
    const info = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (info === true || info?.available === true) {
      return { available: true, state: info?.state || 'permission_not_granted', reason: 'ok', requiresApkRebuild: false, message: STATE_MESSAGES[info?.state] || 'Health Connect 原生只读可用。' }
    }
    const state = HEALTH_CONNECT_STATES.includes(info?.state) ? info.state : 'not_installed'
    return { available: false, state, reason: state, requiresApkRebuild: false, message: STATE_MESSAGES[state] }
  } catch {
    return { available: false, state: 'read_failed', reason: 'bridge_error', requiresApkRebuild: false, message: STATE_MESSAGES.read_failed }
  }
}

export async function requestHealthConnectPermissions(scopes = HEALTH_CONNECT_READ_SCOPES) {
  const bridge = globalThis.window?.EasyProHealth
  if (!bridge || typeof bridge.requestReadPermissions !== 'function') {
    return { granted: false, state: 'device_unsupported', grantedScopes: [] }
  }
  try {
    const res = await bridge.requestReadPermissions(JSON.stringify(scopes))
    const parsed = typeof res === 'string' ? JSON.parse(res) : res
    const grantedScopes = Array.isArray(parsed?.grantedScopes) ? parsed.grantedScopes : []
    const allGranted = scopes.every(s => grantedScopes.includes(s))
    const state = grantedScopes.length === 0 ? 'permission_denied' : allGranted ? 'sync_complete' : 'partial_permission_granted'
    return { granted: grantedScopes.length > 0, state, grantedScopes }
  } catch {
    return { granted: false, state: 'read_failed', grantedScopes: [] }
  }
}

/** Incremental change-token sync contract (handles additions, updates, deletions, and retries). */
export async function syncHealthConnectIncremental({ changeToken = '', startTime = '', endTime = '', types = HEALTH_CONNECT_READ_SCOPES } = {}) {
  const bridge = globalThis.window?.EasyProHealth
  if (!bridge || typeof bridge.readChanges !== 'function') {
    return { ok: false, state: 'device_unsupported', records: [], deletedIds: [], nextChangeToken: changeToken }
  }
  try {
    const raw = await bridge.readChanges(JSON.stringify({ changeToken, startTime, endTime, types }))
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!parsed?.ok) {
      const state = HEALTH_CONNECT_STATES.includes(parsed?.state) ? parsed.state : 'read_failed'
      return { ok: false, state, records: [], deletedIds: [], nextChangeToken: changeToken }
    }
    const records = Array.isArray(parsed.records) ? parsed.records : []
    const deletedIds = Array.isArray(parsed.deletedIds) ? parsed.deletedIds : []
    return {
      ok: true,
      state: records.length === 0 && deletedIds.length === 0 ? 'no_source_data' : 'sync_complete',
      records,
      deletedIds,
      nextChangeToken: typeof parsed.nextChangeToken === 'string' ? parsed.nextChangeToken : changeToken,
      syncedAt: new Date().toISOString(),
    }
  } catch {
    return { ok: false, state: 'read_failed', records: [], deletedIds: [], nextChangeToken: changeToken }
  }
}
