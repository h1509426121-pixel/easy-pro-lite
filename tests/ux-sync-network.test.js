import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSyncRunner, syncOnce } from '../src/core/cloudSync'
import { emptyDocument } from '../src/core/schema'

const cfg = { endpoint: 'https://isolated.invalid', anonKey: 'fixture', roomKey: 'synthetic-room' }
const doc = () => ({ ...emptyDocument(), profiles: [{ id: 'p', name: '合成测试' }] })
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { resolve, promise } }
const flush = async () => { for (let i = 0; i < 16; i++) await Promise.resolve() }
const ok = json => ({ ok: true, json: async () => json })
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

describe('request timeout, including reading the response body', () => {
  it('aborts a stalled fetch that ignores abort and releases the single-runner lock without a late push', async () => {
    vi.useFakeTimers()
    const old = deferred(), current = { config: cfg, document: doc() }
    const requests = []
    let mode = 'stall'
    const fetchImpl = vi.fn((url, options) => {
      requests.push({ url, options })
      if (mode === 'stall') return old.promise
      if (url.endsWith('_pull')) return Promise.resolve(ok([]))
      return Promise.resolve(ok({ applied: 1, kept: 0 }))
    })
    const apply = vi.fn(), errors = []
    const request = createSyncRunner({ snapshot: () => current, run: before => syncOnce({ ...before.config, document: before.document, fetchImpl, timeoutMs: 50 }), apply, onError: e => errors.push(e.message) })
    const first = request()
    await vi.advanceTimersByTimeAsync(51)
    const released = errors.length
    const aborted = requests[0].options.signal?.aborted
    mode = 'ok'
    const second = request()
    await flush()
    // Clean up even on the unfixed implementation so the assertion fails rather than hanging.
    old.resolve(ok([]))
    await first; await second
    expect(released).toBe(1)
    expect(aborted).toBe(true)
    expect(errors[0]).toMatch(/超时/)
    expect(requests.map(r => r.url.split('/').at(-1))).toEqual(['easy_lite_pull','easy_lite_pull','easy_lite_push'])
    expect(apply).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('one deadline spans headers plus body, without saving an incomplete pull or uploading', async () => {
    vi.useFakeTimers()
    const body = deferred(), before = doc(), requests = []
    let result, error
    const fetchImpl = vi.fn(async (url, options) => {
      requests.push({ url, options })
      if (!url.endsWith('_pull')) return ok({applied:1,kept:0})
      await new Promise(resolve => setTimeout(resolve, 30))
      return { ok: true, json: () => body.promise }
    })
    const task = syncOnce({ ...cfg, document: before, cursor: 9, timeoutMs: 50, fetchImpl })
      .then(v => { result = v }, e => { error = e })
    await vi.advanceTimersByTimeAsync(51)
    const message = error?.message, aborted = requests[0].options.signal?.aborted
    body.resolve([])
    await task
    expect(message).toMatch(/超时/)
    expect(aborted).toBe(true)
    expect(result).toBeUndefined()
    expect(requests).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancellation during a stalled push rejects immediately without committing local sync progress', async () => {
    vi.useFakeTimers()
    const push = deferred(), controller = new AbortController(), requests = []
    const fetchImpl = vi.fn(async (url, options) => {
      requests.push({ url, options })
      return url.endsWith('_pull') ? ok([]) : push.promise
    })
    let result, error
    const task = syncOnce({ ...cfg, document: doc(), timeoutMs: 1000, signal: controller.signal, fetchImpl })
      .then(v => { result = v }, e => { error = e })
    await flush()
    expect(requests).toHaveLength(2)
    controller.abort()
    await flush()
    const message = error?.message, aborted = requests.at(-1).options.signal?.aborted
    push.resolve(ok({applied:1,kept:0}))
    await task
    expect(message).toMatch(/取消/)
    expect(aborted).toBe(true)
    expect(result).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('retries transient verified-account transport errors but not authorization denial', async()=>{
    for(const [error,retryable] of [[Object.assign(new Error('network'),{code:'NETWORK'}),true],[Object.assign(new Error('timeout'),{code:'TIMEOUT'}),true],[Object.assign(new Error('service'),{code:'SERVICE_UNAVAILABLE',status:503}),true],[Object.assign(new Error('denied'),{code:'SESSION_REQUIRED',status:403}),false]]){
      let failure
      try{await syncOnce({...cfg,document:doc(),fetchImpl:async()=>{throw error}})}catch(e){failure=e}
      expect(failure?.syncRetryable===true).toBe(retryable)
    }
  })

  it('does not even start an already cancelled sync', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetchImpl = vi.fn(async url => url.endsWith('_pull') ? ok([]) : ok({applied:1,kept:0}))
    await expect(syncOnce({ ...cfg, document: doc(), signal: controller.signal, fetchImpl })).rejects.toThrow(/取消/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('runner lifecycle', () => {
  it('does not apply a result after provider deactivation even if its config/document are unchanged', async () => {
    const state = { config: cfg, document: doc(), active: true, epoch: 0 }
    const run = deferred(), apply = vi.fn()
    const request = createSyncRunner({ snapshot: () => ({...state}), run: () => run.promise, apply })
    const task = request()
    state.active = false; state.epoch++
    run.resolve({ document: state.document, progress: { cursor: 99 } })
    await task
    expect(apply).not.toHaveBeenCalled()
  })
  it('ignores an old failure and services a queued request after Strict Mode reactivation', async () => {
    const state = { config: cfg, document: doc(), active: true, epoch: 0 }, old = deferred()
    const apply = vi.fn(), onError = vi.fn()
    const run = vi.fn().mockImplementationOnce(async () => { await old.promise; throw Error('old session') }).mockResolvedValue({cursor:10})
    const request = createSyncRunner({ snapshot: () => ({...state}), run, apply, onError })
    const task = request()
    state.active = false; state.epoch++
    state.active = true
    await request()
    old.resolve(); await task
    expect(run).toHaveBeenCalledTimes(2)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()
  })
})
