// Read-only Android Health Connect bridge adapter.
// The current APK shell ships with zero third-party native plugins; this module
// defines the exact bridge contract and fails honestly when native support is absent.
// Never simulates permissions, mock heart-rate streams, or fake sleep data.

export const HEALTH_CONNECT_READ_SCOPES = Object.freeze([
  'READ_SLEEP',
  'READ_HEART_RATE',
  'READ_RESTING_HEART_RATE',
  'READ_HEART_RATE_VARIABILITY',
  'READ_STEPS',
  'READ_DISTANCE',
  'READ_TOTAL_CALORIES_BURNED',
  'READ_ACTIVE_CALORIES_BURNED',
  'READ_EXERCISE',
  'READ_WEIGHT',
  'READ_BODY_FAT',
  'READ_LEAN_BODY_MASS',
  'READ_OXYGEN_SATURATION',
  'READ_RESPIRATORY_RATE',
  'READ_BLOOD_PRESSURE',
])

export function healthConnectBridgeStatus() {
  const bridge = globalThis.window?.EasyProHealth
  if (!bridge || typeof bridge.isAvailable !== 'function') {
    return {
      available: false,
      reason: 'android_shell_plugin_required',
      message: '当前安装包暂未集成 Health Connect 原生只读插件，可先用「导入小米/JSON 数据」完成个人历史导入。',
    }
  }
  try {
    const ok = Boolean(bridge.isAvailable())
    return ok
      ? { available: true, reason: 'ok', message: 'Health Connect 已就绪（仅只读）。' }
      : { available: false, reason: 'unavailable_on_device', message: '当前设备未安装或未启用 Health Connect。' }
  } catch {
    return { available: false, reason: 'bridge_error', message: 'Health Connect 检测失败。' }
  }
}

export async function requestHealthConnectPermissions(scopes = HEALTH_CONNECT_READ_SCOPES) {
  const bridge = globalThis.window?.EasyProHealth
  if (!bridge || typeof bridge.requestReadPermissions !== 'function') {
    return { granted: false, status: 'unavailable', grantedScopes: [] }
  }
  try {
    const res = await bridge.requestReadPermissions(JSON.stringify(scopes))
    const parsed = typeof res === 'string' ? JSON.parse(res) : res
    return {
      granted: Boolean(parsed?.granted),
      status: parsed?.granted ? 'granted' : 'denied',
      grantedScopes: Array.isArray(parsed?.grantedScopes) ? parsed.grantedScopes : [],
    }
  } catch {
    return { granted: false, status: 'error', grantedScopes: [] }
  }
}

export async function readHealthConnectRecords({ startTime, endTime, types = HEALTH_CONNECT_READ_SCOPES }) {
  const bridge = globalThis.window?.EasyProHealth
  if (!bridge || typeof bridge.readRecords !== 'function') {
    return { ok: false, status: 'unavailable', records: [] }
  }
  try {
    const res = await bridge.readRecords(JSON.stringify({ startTime, endTime, types }))
    const parsed = typeof res === 'string' ? JSON.parse(res) : res
    return {
      ok: Boolean(parsed?.ok),
      status: parsed?.status || (parsed?.ok ? 'ok' : 'denied'),
      records: Array.isArray(parsed?.records) ? parsed.records : [],
    }
  } catch {
    return { ok: false, status: 'error', records: [] }
  }
}
