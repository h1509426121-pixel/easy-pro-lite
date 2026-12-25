import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreProvider, useStore } from '../src/state/StoreContext.jsx'
import { CLOUD_KEY, pull, push, saveCloudState, syncOnce } from '../src/core/cloudSync.js'
import { emptyDocument } from '../src/core/schema.js'

const jwt = (role) => 'eyJhbGciOiJIUzI1NiJ9.' + btoa(JSON.stringify({ role })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '') + '.synthetic'
const knownSecret = 'sb_secret_synthetic-not-a-real-secret'
const config = {
  endpoint: 'https://safe.invalid',
  anonKey: 'synthetic-public',
  roomKey: 'synthetic-room',
  cursor: 5,
  lastPushAt: '2025-01-01T00:00:00Z',
  stamps: {},
}
const unsafe = [
  ['plain HTTP', { endpoint: 'http://unsafe.invalid' }],
  ['credentials in URL', { endpoint: 'https://user:synth@unsafe.invalid' }],
  ['query', { endpoint: 'https://unsafe.invalid?private=synth' }],
  ['empty query', { endpoint: 'https://unsafe.invalid?' }],
  ['fragment', { endpoint: 'https://unsafe.invalid#synth' }],
  ['backslash', { endpoint: 'https://unsafe.invalid\\proxy' }],
  ['control character', { endpoint: 'https://un\nsafe.invalid' }],
  ['nonstandard slash interpretation', { endpoint: 'https:///unsafe.invalid' }],
  ['server-only secret', { anonKey: knownSecret }],
  ['legacy service_role JWT', { anonKey: jwt('service_role') }],
  ['line break in credential', { anonKey: 'synthetic\nkey' }],
  ['non-string credential', { anonKey: 42 }],
]
function storage(initial = config) {
  const map = new Map()
  const s = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) }
  saveCloudState(s, initial)
  return s
}
function mount(s) {
  let api
  function Capture() { api = useStore(); return null }
  renderToStaticMarkup(h(StoreProvider, { storage: s }, h(Capture)))
  return api
}

describe('cloud endpoint and credential safety', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => ({ok: true, json: async () => []}))))
  afterEach(() => vi.unstubAllGlobals())

  it.each(unsafe)('rejects %s before replacing the current local settings', async (_label, patch) => {
    const s = storage()
    const api = mount(s)
    const before = s.getItem(CLOUD_KEY)
    expect(await api.connectCloud({ ...config, ...patch, passphrase: 'synthetic passphrase', confirmMigration: true })).toBe(false)
    expect(s.getItem(CLOUD_KEY)).toBe(before)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(unsafe)('does not make an RPC with %s even from legacy stored config', async (_label, patch) => {
    await expect(pull({ ...config, ...patch, fetchImpl: fetch })).rejects.toThrow(/同步地址|密钥/)
    await expect(push({ ...config, ...patch, items: [], fetchImpl: fetch })).rejects.toThrow(/同步地址|密钥/)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refuses previously stored server-only credential without changing old settings or issuing a request', async () => {
    const s = storage({ ...config, anonKey: knownSecret })
    const api = mount(s)
    const before = s.getItem(CLOUD_KEY)
    await api.syncNow()
    expect(fetch).not.toHaveBeenCalled()
    expect(s.getItem(CLOUD_KEY)).toBe(before)
  })

  it('keeps redirects and ambient browser credentials out of a cloud request', async () => {
    await pull({ ...config, fetchImpl: fetch })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][1]).toMatchObject({ redirect: 'error', credentials: 'omit' })
  })

  it.each([
    'synthetic-publishable',
    'sb_publishable_synthetic-test',
    jwt('anon'),
  ])('retains ordinary public-client credentials without changing the endpoint path', async (anonKey) => {
    const endpoint = 'https://safe.invalid/self-hosted'
    const result = await syncOnce({ ...config, endpoint, anonKey, document: emptyDocument(), fetchImpl: fetch })
    expect(result.pulled).toBe(0)
    expect(fetch.mock.calls[0][0]).toBe(endpoint + '/rest/v1/rpc/easy_lite_pull')
    expect(fetch.mock.calls[0][1].headers.apikey).toBe(anonKey)
  })
})
