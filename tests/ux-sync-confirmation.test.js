import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreProvider, useStore } from '../src/state/StoreContext.jsx'
import { STORE_KEY } from '../src/core/store.js'
import { CLOUD_KEY, loadCloudState, saveCloudState } from '../src/core/cloudSync.js'

const config = { endpoint: 'https://old.invalid', anonKey: 'synthetic-key', roomKey: 'synthetic-room', cursor: 9, lastPushAt: '2025-01-01T00:00:00Z', stamps: {} }
const memory = () => {
  const data = new Map()
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key,value) => data.set(key,value) }
  saveCloudState(storage, config)
  return storage
}
const mount = storage => {
  let api
  function Capture() { api = useStore(); return null }
  renderToStaticMarkup(h(StoreProvider, { storage }, h(Capture)))
  return api
}
const freshTarget = { endpoint: 'https://new.invalid', anonKey: 'synthetic-new-key', passphrase: 'chosen synthetic room phrase' }
const consent = api => ({ confirmMigration: true, expectedCloud: api.cloud, expectedDocument: api.document })
const changedDoc = api => ({ ...api.document, profiles: api.document.profiles.map(p => ({ ...p, name: '新同步来的训练人' })) })
const invoke = (type, api, expected) => type === 'default' ? api.enableDefaultCloud(expected) : api.connectCloud({ ...freshTarget, ...expected })
function delayedHash() {
  let release
  const digest = vi.fn(() => new Promise(resolve => { release = () => resolve(new ArrayBuffer(32)) }))
  vi.stubGlobal('crypto', { subtle: { digest } })
  return { digest, finish: () => release() }
}

describe('room migration consent is bound to the actual current document and scope', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(async (url, opts) => ({
      ok: true,
      json: async () => String(url).endsWith('_pull') ? [] : { applied: JSON.parse(opts.body).p_items.length, kept: 0 }
    })))
  })
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

  it.each(['custom', 'default'])('does not write or sync into %s room when a stale rendered confirmation misses new records', async type => {
    const s = memory(), api = mount(s), expected = consent(api)
    expect(api.commit(changedDoc(api))).toBe(true)
    const localAfter = s.getItem(STORE_KEY)
    const cloudBefore = s.getItem(CLOUD_KEY)
    expect(await invoke(type, api, expected)).toBe(false)
    expect(s.getItem(STORE_KEY)).toBe(localAfter)
    expect(s.getItem(CLOUD_KEY)).toBe(cloudBefore)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(['custom', 'default'])('cannot use stale %s room confirmation after another operation disconnects current room', async type => {
    const s = memory(), api = mount(s), expected = consent(api)
    expect(api.disconnectCloud()).toBe(true)
    const cloudAfter = s.getItem(CLOUD_KEY)
    expect(await invoke(type,api,expected)).toBe(false)
    expect(s.getItem(CLOUD_KEY)).toBe(cloudAfter)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects stale room confirmation before expensive hashing', async () => {
    const s = memory(), api = mount(s), expected = consent(api)
    expect(api.commit(changedDoc(api))).toBe(true)
    const digest = vi.fn(async () => new ArrayBuffer(32))
    vi.stubGlobal('crypto', { subtle: { digest } })
    expect(await api.connectCloud({ ...freshTarget, ...expected })).toBe(false)
    expect(digest).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects changed contents while the confirmed passphrase is still hashing', async () => {
    const s = memory(), api = mount(s), expected = consent(api)
    const { digest, finish } = delayedHash()
    const result = api.connectCloud({ ...freshTarget, ...expected })
    expect(digest).toHaveBeenCalledTimes(1)
    expect(api.commit(changedDoc(api))).toBe(true)
    const localAfter = s.getItem(STORE_KEY), cloudBefore = s.getItem(CLOUD_KEY)
    finish()
    expect(await result).toBe(false)
    expect(s.getItem(STORE_KEY)).toBe(localAfter)
    expect(s.getItem(CLOUD_KEY)).toBe(cloudBefore)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects changed room scope while the confirmed passphrase is still hashing', async () => {
    const s = memory(), api = mount(s), expected = consent(api)
    const { finish } = delayedHash()
    const result = api.connectCloud({ ...freshTarget, ...expected })
    expect(api.disconnectCloud()).toBe(true)
    const cloudAfter = s.getItem(CLOUD_KEY)
    finish()
    expect(await result).toBe(false)
    expect(s.getItem(CLOUD_KEY)).toBe(cloudAfter)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not invalidate confirmation just because the same room sync cursor/progress was saved', async () => {
    const s = memory(), api = mount(s), expected = consent(api)
    const { finish } = delayedHash()
    const result = api.connectCloud({ ...freshTarget, ...expected })
    await api.syncNow()
    expect(loadCloudState(s).lastPushAt).not.toBe(config.lastPushAt)
    expect(loadCloudState(s).roomKey).toBe(config.roomKey)
    finish()
    expect(await result).toBe(true)
    expect(loadCloudState(s).endpoint).toBe(freshTarget.endpoint)
  })
})
