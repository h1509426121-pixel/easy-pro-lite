import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'easypro.experience.v1'
const CONSENT = 'easypro.experience.consent.v1'
const NOTICED = 'easypro.experience.noticed.v1'
const SUNDAY = '2026-12-27T23:59:58Z'
const MONDAY = '2026-12-28T00:00:00Z'
const memoryStorage = () => {
  const map = new Map()
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
  }
}
const deferred = () => {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}

describe('optional, minimal weekly experience reports', () => {
  let metrics
  let localStorage
  let window
  beforeEach(async () => {
    vi.resetModules()
    vi.useFakeTimers()
    vi.setSystemTime(new Date(SUNDAY))
    localStorage = memoryStorage()
    window = { localStorage }
    vi.stubGlobal('window', window)
    metrics = await import('../src/core/experienceMetrics.js')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('does not count or upload before notice is shown', async () => {
    expect(metrics.readUsageSharing()).toBe(false)
    expect(metrics.recordUsage('set_open')).toBe(false)
    expect(localStorage.getItem(KEY)).toBe(null)
    vi.setSystemTime(new Date(MONDAY))
    const sent = []
    expect(await metrics.flushUsageReports(async report => { sent.push(report); return true })).toBe(0)
    expect(sent).toHaveLength(0)
  })

  it('discards pre-permission counts and does not include the unfinished UTC week', async () => {
    metrics.recordUsage('set_save_fail', 5)
    expect(metrics.markUsageNoticeShown()).toBe(true)
    expect(metrics.readUsageSharing()).toBe(true)
    metrics.recordUsage('set_save_ok', 2)
    metrics.recordUsage('set_clicks', 9)
    const sent = []
    const send = async report => { sent.push(report); return true }
    expect(await metrics.flushUsageReports(send)).toBe(0)
    vi.setSystemTime(new Date(MONDAY))
    metrics.recordUsage('training_open', 3)
    expect(await metrics.flushUsageReports(send)).toBe(1)
    expect(sent).toEqual([{
      report_id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
      app_version: expect.stringMatching(/^\d+\.\d+\.\d+$/),
      week_start: '2026-12-21',
      metrics: { set_save_ok: 2, set_clicks: 9 }
    }])
    expect(await metrics.flushUsageReports(send)).toBe(0)
  })

  it('only stores allowlisted integer increments, caps totals, and never stores payload data', async () => {
    metrics.setUsageSharing(true)
    for (const key of ['nickname', 'profile_id', '__proto__', 'toString', 'weight', 'error_message', {}]) {
      expect(metrics.recordUsage(key)).toBe(false)
    }
    for (const value of [-1, 0, NaN, Infinity, 2.2, '100', {}, 1e50]) {
      expect(metrics.recordUsage('set_open', value)).toBe(false)
    }
    metrics.recordUsage('set_open', 99999)
    metrics.recordUsage('set_open', 99999)
    metrics.recordUsage('set_seconds', 9999999)
    expect(metrics.recordUsage('set_timed_ok', 2)).toBe(true)
    expect(metrics.setUsageSharing(true)).toBe(true) // idempotent; no data loss
    vi.setSystemTime(new Date(MONDAY))
    const reports = []
    expect(await metrics.flushUsageReports(async report => { reports.push(report); return true })).toBe(1)
    expect(reports[0].metrics).toEqual({ set_open: 10000, set_seconds: 604800, set_timed_ok: 2 })
    expect(Object.keys(reports[0]).sort()).toEqual(['app_version','metrics','report_id','week_start'])
  })

  it('reuses the exact immutable payload after offline, negative ack, or callback mutation', async () => {
    metrics.setUsageSharing(true)
    metrics.recordUsage('set_save_ok', 4)
    vi.setSystemTime(new Date(MONDAY))
    const attempts = []
    expect(await metrics.flushUsageReports(async report => {
      attempts.push(structuredClone(report)); report.metrics.set_save_ok = 123
      throw Error('offline')
    })).toBe(0)
    expect(await metrics.flushUsageReports(async report => { attempts.push(report); return false })).toBe(0)
    expect(await metrics.flushUsageReports(async report => { attempts.push(report); return true })).toBe(1)
    expect(attempts).toHaveLength(3)
    expect(attempts[1]).toEqual(attempts[0])
    expect(attempts[2]).toEqual(attempts[0])
  })

  it('does not double-send while flush is in progress', async () => {
    metrics.setUsageSharing(true)
    metrics.recordUsage('map_open')
    vi.setSystemTime(new Date(MONDAY))
    const outstanding = deferred()
    const entered = deferred()
    const sent = []
    const send = async report => { sent.push(report); entered.resolve(); return outstanding.promise }
    const first = metrics.flushUsageReports(send)
    await entered.promise
    const second = metrics.flushUsageReports(send)
    outstanding.resolve(true)
    await Promise.all([first, second])
    expect(sent).toHaveLength(1)
  })

  it('clears queued reports on revoke and does not upload counts from before a later re-grant', async () => {
    metrics.setUsageSharing(true)
    metrics.recordUsage('set_save_fail')
    vi.setSystemTime(new Date(MONDAY))
    const outstanding = deferred()
    const entered = deferred()
    let signal
    const first = metrics.flushUsageReports(async (report, options) => {
      signal = options.signal
      entered.resolve()
      return outstanding.promise
    })
    await entered.promise
    expect(metrics.setUsageSharing(false)).toBe(true)
    expect(signal.aborted).toBe(true)
    expect(metrics.readUsageSharing()).toBe(false)
    metrics.recordUsage('set_save_fail', 19)
    metrics.setUsageSharing(true)
    metrics.recordUsage('data_open', 2)
    outstanding.resolve(true)
    await first
    vi.setSystemTime(new Date('2027-01-04T00:00:00Z'))
    const sent = []
    await metrics.flushUsageReports(async report => { sent.push(report); return true })
    expect(sent).toHaveLength(1)
    expect(sent[0].metrics).toEqual({ data_open: 2 })
  })

  it('cannot send malformed/corrupt storage or make training throw when storage is unavailable', async () => {
    localStorage.setItem(KEY, '{invalid')
    expect(metrics.readUsageSharing()).toBe(false)
    expect(await metrics.flushUsageReports(async () => { throw Error('must not send') })).toBe(0)
    Object.defineProperty(window, 'localStorage', { get() { throw Error('denied') } })
    expect(metrics.recordUsage('set_save_ok')).toBe(false)
    expect(metrics.setUsageSharing(true)).toBe(false)
    expect(metrics.readUsageSharing()).toBe(false)
    expect(await metrics.flushUsageReports(async () => { throw Error('must not send') })).toBe(0)
  })

  it('bounds old buckets and does not send a future or malformed metric record', async () => {
    metrics.setUsageSharing(true)
    for (let i = 0; i < 20; i++) {
      vi.setSystemTime(new Date(Date.parse('2026-08-03T00:00:00Z') + i*7*86400000))
      metrics.recordUsage('training_open')
    }
    vi.setSystemTime(new Date(MONDAY))
    const sent = []
    await metrics.flushUsageReports(async report => { sent.push(report); return true })
    expect(sent.length).toBeGreaterThan(0)
    expect(sent.length).toBeLessThanOrEqual(8)
  })

  it('drops stored reports with future weeks or private/unallowlisted fields', async () => {
    metrics.setUsageSharing(true)
    const current = '2026-12-21'
    const id = '10000000-0000-4000-8000-000000000001'
    localStorage.setItem(KEY, JSON.stringify({ v:1, generation:localStorage.getItem(CONSENT), weeks:[
      { week_start: current, app_version:'1.0.52', report_id:id, sealed:false, metrics:{set_open:2, nickname:'secret'} },
      { week_start:'2027-01-04', app_version:'1.0.52', report_id:'10000000-0000-4000-8000-000000000002', sealed:true, metrics:{training_open:1} },
    ] }))
    vi.setSystemTime(new Date(MONDAY))
    const reports = []
    await metrics.flushUsageReports(async report => { reports.push(report); return true })
    expect(reports).toHaveLength(0)
  })

  it('allows a successful opt-out to be followed by a deliberate choice from another tab', async () => {
    metrics.setUsageSharing(true)
    metrics.setUsageSharing(false)
    // A separate WebView tab makes a deliberate affirmative choice.
    localStorage.setItem(CONSENT, '10000000-0000-4000-8000-000000000003')
    expect(metrics.readUsageSharing()).toBe(true)
    metrics.recordUsage('training_open')
    expect(JSON.parse(localStorage.getItem(KEY)).generation).toBe(localStorage.getItem(CONSENT))
  })

  it('merges a successful old report ACK without losing newer current-week counts', async () => {
    metrics.setUsageSharing(true)
    metrics.recordUsage('set_open', 7)
    vi.setSystemTime(new Date(MONDAY))
    const entered = deferred()
    const ack = deferred()
    const first = metrics.flushUsageReports(async () => { entered.resolve(); return ack.promise })
    await entered.promise
    metrics.recordUsage('map_open', 4)
    ack.resolve(true)
    expect(await first).toBe(1)
    vi.setSystemTime(new Date('2027-01-04T00:00:00Z'))
    const sent = []
    await metrics.flushUsageReports(async report => { sent.push(report); return true })
    expect(sent).toHaveLength(1)
    expect(sent[0].metrics).toEqual({map_open:4})
  })

  it('keeps reporting disabled in-memory when a storage failure prevents durable revocation', async () => {
    metrics.setUsageSharing(true)
    metrics.recordUsage('set_open')
    vi.setSystemTime(new Date(MONDAY))
    localStorage.setItem = localStorage.removeItem = () => { throw Error('denied') }
    expect(metrics.setUsageSharing(false)).toBe(false)
    expect(metrics.readUsageSharing()).toBe(false)
    const sent = []
    expect(await metrics.flushUsageReports(async report => { sent.push(report); return true })).toBe(0)
    expect(sent).toHaveLength(0)
  })

  it('cannot resurrect affirmative permission through a stale tab count write after revocation', async () => {
    metrics.setUsageSharing(true)
    metrics.recordUsage('set_open', 7)
    const originalSet = localStorage.setItem
    let invoked = false
    localStorage.setItem = (key, value) => {
      if (key === KEY && !invoked) {
        invoked = true
        // Another tab removes the authoritative consent first, clears its queue.
        localStorage.setItem(CONSENT,'off')
        localStorage.removeItem(KEY)
      }
      originalSet(key, value) // the older tab resumes its stale document write
    }
    metrics.recordUsage('set_save_ok')
    expect(invoked).toBe(true)
    expect(metrics.readUsageSharing()).toBe(false)
    vi.setSystemTime(new Date(MONDAY))
    const sent = []
    expect(await metrics.flushUsageReports(async report => { sent.push(report); return true })).toBe(0)
    expect(sent).toHaveLength(0)
  })

  it('cannot submit a previous generation when the user re-enables reporting and stale tab writes its old queue', async () => {
    metrics.setUsageSharing(true)
    metrics.recordUsage('set_open', 8)
    const oldQueue = localStorage.getItem(KEY)
    const oldGeneration = localStorage.getItem(CONSENT)
    metrics.setUsageSharing(false)
    metrics.setUsageSharing(true)
    expect(localStorage.getItem(CONSENT)).not.toBe(oldGeneration)
    localStorage.setItem(KEY, oldQueue)
    vi.setSystemTime(new Date(MONDAY))
    const sent = []
    expect(await metrics.flushUsageReports(async report => { sent.push(report); return true })).toBe(0)
    expect(sent).toHaveLength(0)
    metrics.recordUsage('data_open')
    vi.setSystemTime(new Date('2027-01-04T00:00:00Z'))
    expect(await metrics.flushUsageReports(async report => { sent.push(report); return true })).toBe(1)
    expect(sent[0].metrics).toEqual({data_open:1})
  })

  it('rereads the current consent generation before send and ACK even if a cross-tab event has not arrived', async () => {
    metrics.setUsageSharing(true)
    metrics.recordUsage('set_open', 8)
    vi.setSystemTime(new Date(MONDAY))
    const entered = deferred()
    const ack = deferred()
    const original = metrics.flushUsageReports(async () => { entered.resolve(); return ack.promise })
    await entered.promise
    // External tab toggles off and on without dispatching storage events yet.
    localStorage.removeItem(CONSENT)
    localStorage.removeItem(KEY)
    localStorage.setItem(CONSENT, '10000000-0000-4000-8000-000000000003')
    metrics.recordUsage('data_open', 4)
    ack.resolve(true)
    expect(await original).toBe(0)
    vi.setSystemTime(new Date('2027-01-04T00:00:00Z'))
    const sent = []
    expect(await metrics.flushUsageReports(async report => { sent.push(report); return true })).toBe(1)
    expect(sent[0].metrics).toEqual({data_open:4})
  })

  it('revokes permission even if deleting the old queue fails afterwards', async () => {
    metrics.setUsageSharing(true)
    metrics.recordUsage('set_open')
    const previous = localStorage.getItem(KEY)
    const originalSet = localStorage.setItem
    const originalRemove = localStorage.removeItem
    localStorage.setItem = (key,value) => {
      if (key === KEY) throw Error('queue denied')
      originalSet(key,value)
    }
    localStorage.removeItem = key => {
      if (key === KEY) throw Error('queue denied')
      originalRemove(key)
    }
    expect(metrics.setUsageSharing(false)).toBe(true)
    expect(localStorage.getItem(KEY)).toBe(previous)
    expect(metrics.readUsageSharing()).toBe(false)
    vi.setSystemTime(new Date(MONDAY))
    expect(await metrics.flushUsageReports(async () => { throw Error('must not send') })).toBe(0)
  })

  it('aborts every active send and fails closed if the local storage getter itself becomes unavailable on revoke', async () => {
    metrics.setUsageSharing(true)
    metrics.recordUsage('training_open')
    vi.setSystemTime(new Date(MONDAY))
    const entered = deferred()
    const ack = deferred()
    let signal
    const active = metrics.flushUsageReports(async (report, options) => {
      signal = options.signal; entered.resolve(); return ack.promise
    })
    await entered.promise
    Object.defineProperty(window, 'localStorage', { configurable:true, get() { throw Error('denied') } })
    expect(metrics.setUsageSharing(false)).toBe(false)
    expect(signal.aborted).toBe(true)
    Object.defineProperty(window, 'localStorage', { configurable:true, value:localStorage })
    expect(metrics.readUsageSharing()).toBe(false)
    ack.resolve(true)
    expect(await active).toBe(0)
  })

  it('starts automatically at the first shown notice, without assigning or sending a user or device identifier', async () => {
    expect(metrics.readUsageSharing()).toBe(false)
    expect(metrics.recordUsage('set_open', 40)).toBe(false)
    expect(metrics.markUsageNoticeShown()).toBe(true)
    expect(metrics.readUsageSharing()).toBe(true)
    expect(localStorage.getItem(CONSENT)).toBe(null)
    const generation = localStorage.getItem(NOTICED)
    expect(generation).toMatch(/^[0-9a-f-]{36}$/)
    expect(metrics.recordUsage('training_open', 2)).toBe(true)
    expect(metrics.markUsageNoticeShown()).toBe(true)
    expect(localStorage.getItem(NOTICED)).toBe(generation)
    vi.setSystemTime(new Date(MONDAY))
    const sent = []
    expect(await metrics.flushUsageReports(async report => { sent.push(report); return true })).toBe(1)
    expect(sent[0].metrics).toEqual({ training_open:2 })
    expect(JSON.stringify(sent)).not.toContain(generation)
  })

  it('respects a durable explicit stop after repeated notices and reload', async () => {
    metrics.markUsageNoticeShown()
    metrics.recordUsage('set_open')
    expect(metrics.setUsageSharing(false)).toBe(true)
    expect(localStorage.getItem(CONSENT)).toBe('off')
    expect(metrics.markUsageNoticeShown()).toBe(false)
    expect(metrics.recordUsage('data_open')).toBe(false)
    vi.resetModules()
    metrics = await import('../src/core/experienceMetrics.js')
    expect(metrics.markUsageNoticeShown()).toBe(false)
    expect(metrics.readUsageSharing()).toBe(false)
    expect(metrics.recordUsage('data_open')).toBe(false)
    vi.setSystemTime(new Date(MONDAY))
    const sent = []
    expect(await metrics.flushUsageReports(async report => { sent.push(report); return true })).toBe(0)
    expect(sent).toHaveLength(0)
    expect(metrics.setUsageSharing(true)).toBe(true)
    expect(metrics.recordUsage('data_open',2)).toBe(true)
    vi.setSystemTime(new Date('2027-01-04T00:00:00Z'))
    expect(await metrics.flushUsageReports(async report => { sent.push(report); return true })).toBe(1)
    expect(sent[0].metrics).toEqual({data_open:2})
  })

  it('cannot resurrect opt-out when a stale notice initializer resumes after another tab stops', async () => {
    const originalSet = localStorage.setItem
    localStorage.setItem = (key, value) => {
      if (key === NOTICED) {
        // Another tab explicitly stops reporting between auto-init read/write.
        originalSet(CONSENT, 'off')
        localStorage.removeItem(KEY)
      }
      originalSet(key, value)
    }
    expect(metrics.markUsageNoticeShown()).toBe(false)
    expect(metrics.readUsageSharing()).toBe(false)
    expect(localStorage.getItem(CONSENT)).toBe('off')
    expect(metrics.recordUsage('training_open')).toBe(false)
  })

  it('fails closed when writing the durable stop preference is blocked, without silently removing it for a future auto-init', async () => {
    metrics.markUsageNoticeShown()
    metrics.recordUsage('training_open')
    const originalSet = localStorage.setItem
    localStorage.setItem = (key,value) => {
      if (key === CONSENT) throw Error('denied')
      originalSet(key,value)
    }
    expect(metrics.setUsageSharing(false)).toBe(false)
    expect(metrics.markUsageNoticeShown()).toBe(false)
    expect(metrics.readUsageSharing()).toBe(false)
    expect(metrics.recordUsage('data_open')).toBe(false)
  })

  it('does not send stale prior-generation metrics after restoring a cached queue and re-enabling', async () => {
    metrics.markUsageNoticeShown()
    metrics.recordUsage('set_open',5)
    const old = localStorage.getItem(KEY)
    metrics.setUsageSharing(false)
    metrics.setUsageSharing(true)
    localStorage.setItem(KEY,old)
    vi.setSystemTime(new Date(MONDAY))
    const sent = []
    expect(await metrics.flushUsageReports(async report=>{sent.push(report);return true})).toBe(0)
    expect(sent).toHaveLength(0)
  })

  it('does nothing in server rendering even if a global localStorage polyfill exists', async () => {
    vi.stubGlobal('window', undefined)
    vi.stubGlobal('localStorage', localStorage)
    expect(metrics.recordUsage('training_open')).toBe(false)
    expect(metrics.setUsageSharing(true)).toBe(false)
    expect(metrics.readUsageSharing()).toBe(false)
    expect(localStorage.getItem(KEY)).toBe(null)
  })
})
