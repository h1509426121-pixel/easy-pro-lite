import { isRetryableSyncError } from './cloudSync.js'

const RETRY_DELAYS = [2000, 8000, 30000]
const SUCCESS_COOLDOWN = 5000
export const FOREGROUND_SYNC_INTERVAL = 10000
const RECOVERY_COOLDOWN = 180000

/** 一个前台重试链。只对网络/临时服务错误退避，断网或后台不重试。
 * 手动同步、新记录或真实重连可开启新的尝试；只有成功同步才有前台冷却。 */
export function createSyncWakeups({ enabled, available, request, busy = () => false, now = () => globalThis.performance?.now?.() ?? Date.now() }) {
  let retryTimer = null
  let retries = 0
  let successAt = null
  let failure = null
  const canWake = () => enabled() && available()
  const suspend = () => {
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryTimer = null
  }
  const reset = () => {
    suspend()
    retries = 0
    successAt = null
    failure = null
  }
  const requestNow = () => {
    suspend()
    retries = 0
    failure = null
    if (enabled()) return request()
  }
  return {
    suspend,
    reset,
    requestNow,
    wake(force = false) {
      if (!canWake()) return
      const elapsed = successAt === null ? Infinity : now() - successAt
      if (!force && elapsed >= 0 && elapsed < SUCCESS_COOLDOWN) return
      return requestNow()
    },
    // Only an already-configured, available, idle foreground device may
    // poll. Never reset a pending retry or repeatedly hit a permanent error.
    poll() {
      if (!canWake() || busy() || retryTimer !== null) return
      if (failure && (!failure.retryable || now() - failure.at < RECOVERY_COOLDOWN)) return
      if (successAt !== null && now() - successAt < SUCCESS_COOLDOWN) return
      return requestNow()
    },
    succeeded() {
      suspend()
      retries = 0
      successAt = now()
      failure = null
    },
    failed(error) {
      suspend()
      successAt = null
      failure = { retryable: isRetryableSyncError(error), at: now() }
      if (!failure.retryable || !canWake() || retries >= RETRY_DELAYS.length) return
      retryTimer = setTimeout(() => {
        retryTimer = null
        if (canWake()) request()
      }, RETRY_DELAYS[retries++])
    },
  }
}
