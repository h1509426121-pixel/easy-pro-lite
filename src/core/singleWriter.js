// Hold one browser-provided lock for the page's entire writable lifetime, including
// time spent in the background. localStorage read/check/write is not a transaction.
export const WRITER_LOCK = 'easy-pro-store-v1:writer'
export function singleWriterPage({ locks, onState, onStart, onStop }) {
  let disposed = false, active = false, checking = false, legacy = false, release
  const canWrite = () => active && !disposed
  const check = async () => {
    if (disposed || active || checking) return
    legacy = !locks || typeof locks.request !== 'function'
    if (legacy) { onState('unsupported'); return }
    checking = true
    try {
      await locks.request(WRITER_LOCK, { mode: 'exclusive', ifAvailable: true }, async lock => {
        if (disposed) return
        if (!lock) { onState('busy'); return }
        active = true
        const lifetime = new Promise(resolve => { release = resolve })
        onStart(canWrite)
        await lifetime
      })
    } catch {
      // An existing API denied/failed this request: do not offer a bypass.
      if (!disposed) { active = false; onState('error') }
    } finally { checking = false }
  }
  return {
    check,
    continueLegacy() {
      if (!disposed && !active && legacy) { active = true; onStart(canWrite) }
    },
    dispose() {
      if (disposed) return
      disposed = true
      // Revoke both writes and guarded sync fetches before a successor can acquire.
      try { onStop() } finally { release?.() }
    },
  }
}
// Brand only failures thrown by storage reads; React's startup boundary
// must not mistake arbitrary component errors for inaccessible persistence.
export class StorageAccessError extends Error {
  constructor(cause) {
    super('无法访问本机存储', { cause })
    this.name = 'StorageAccessError'
  }
}

export function guardStorage(storage, canWrite) {
  // A denied read invalidates this page's snapshot. Even if the next read
  // would succeed, do not let a caught read error or React's render retry
  // initialize/write against defaults; only a fresh page may re-check.
  let readFailure = null
  const call = (method, args) => {
    if (!canWrite()) throw new Error('本页已结束写入，请重新打开。')
    if (readFailure) throw readFailure
    try {
      return storage[method](...args)
    } catch (error) {
      if (method === 'getItem') {
        readFailure = new StorageAccessError(error)
        throw readFailure
      }
      throw error
    }
  }
  return { getItem: (...args) => call('getItem',args), setItem: (...args) => call('setItem',args), removeItem: (...args) => call('removeItem',args) }
}
