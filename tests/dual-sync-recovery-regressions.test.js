import { createHash, webcrypto } from 'node:crypto'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isNewer, loadCloudState, saveCloudState, syncOnce } from '../src/core/cloudSync.js'
import { checkDeviceRecovery, reportDeviceReady } from '../src/core/deviceRecovery.js'
import { legacyRecoveryEligible, verifyLegacyReconnect } from '../src/core/legacyReconnect.js'
import { attemptResumeExistingKeylessPair } from '../src/core/protectedPairEnrollment.js'
import { ACCOUNT_PARTNER_LEASE_KEY as LEASE, ACCOUNT_PARTNER_SESSION_KEY as SESSION } from '../src/core/accountPartnerV2.js'
import { emptyDocument, makeSet, patchSet, withSet } from '../src/core/schema.js'
import { STORE_KEY, saveDocument } from '../src/core/store.js'
import { StoreProvider, useStore } from '../src/state/StoreContext.jsx'

const ENDPOINT = 'https://imamiqvdqyhhxbzabnao.supabase.co'
const ENDPOINT_SLASH = ENDPOINT + '/'
const T0 = '2026-12-20T10:00:00.000Z'
const T1 = '2026-12-28T10:00:00.000Z'
const T2 = '2026-12-29T08:00:00.000Z'
const T3 = '2026-12-29T09:00:00.000Z'
const V6_TOKEN = 'epd6_' + 'a'.repeat(64)
const PAIR_ID = '44444444-4444-4444-8444-444444444444'
const OWNER_A = '11111111-1111-4111-8111-111111111111'
const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => structuredClone(body) })
const memStorage = (init = {}) => {
  const map = new Map(Object.entries(init))
  return {
    map,
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
  }
}
const pairDoc = () => ({
  ...emptyDocument(),
  profiles: [{ id: 'he', name: '何' }, { id: 'yu', name: '玉' }],
})
const yuSet = (i, stamp = T2) => ({
  id: `yu-1229-${i}`,
  profileId: 'yu',
  day: '2026-12-29',
  movementId: 'preset:leg-press',
  movementName: '倒蹬',
  mode: 'total',
  weight: 20 + i,
  reps: 12,
  createdAt: stamp,
  updatedAt: stamp,
})
const makeV6Server = ({ rejectDeletedProfile = true, rejectOutsider = true } = {}) => {
  const rows = new Map()
  let rev = 0
  const pushed = []
  const put = (kind, id, payload, updated_at, deleted = false) => {
    rev += 1
    rows.set(`${kind}:${id}`, { kind, item_id: id, payload: deleted ? null : payload, updated_at, deleted, rev })
  }
  const fetchImpl = vi.fn(async (url, opts) => {
    const body = JSON.parse(opts.body)
    if (url.endsWith('/easy_lite_pull')) {
      return reply([...rows.values()].filter(r => r.rev > body.p_rev).sort((a, b) => a.rev - b.rev))
    }
    if (url.endsWith('/easy_lite_push')) {
      pushed.push(structuredClone(body.p_items))
      if (body.p_room_key.startsWith('epd6_') || body.p_room_key.startsWith('pair-v5:')) {
        for (const item of body.p_items) {
          if (rejectDeletedProfile && item.kind === 'profile' && (item.deleted || !['he', 'yu'].includes(item.id))) {
            return reply({ message: 'DEVICE_NOT_AUTHORIZED' }, 403)
          }
          if (rejectOutsider && !item.deleted && ['set', 'sport', 'body', 'scheme'].includes(item.kind) && !['he', 'yu'].includes(item.payload?.profileId)) {
            return reply({ message: 'DEVICE_NOT_AUTHORIZED' }, 403)
          }
        }
      }
      let applied = 0
      let kept = 0
      for (const item of body.p_items) {
        const key = `${item.kind}:${item.id}`
        const existing = rows.get(key)
        if (!existing || isNewer(item.updatedAt || '', existing.updated_at)) {
          put(item.kind, item.id, item.payload, item.updatedAt || '', Boolean(item.deleted))
          applied += 1
        } else kept += 1
      }
      return reply({ applied, kept })
    }
    throw new Error('unexpected rpc ' + url)
  })
  return { rows, pushed, put, fetchImpl }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('dual-user sync recovery regressions', () => {
  it('Defect 1: fullReconcile recovers rows missed when local cursor is ahead of saved document', async () => {
    const server = makeV6Server()
    server.put('profile', 'he', { id: 'he', name: '何' }, T0)
    server.put('profile', 'yu', { id: 'yu', name: '玉' }, T0)
    for (let i = 1; i <= 19; i += 1) server.put('set', `yu-1229-${i}`, yuSet(i), T2)

    const result = await syncOnce({
      endpoint: ENDPOINT,
      anonKey: 'pub',
      roomKey: V6_TOKEN,
      document: pairDoc(),
      cursor: 999,
      lastPushAt: T3,
      fullReconcile: true,
      fetchImpl: server.fetchImpl,
    })
    expect(result.document.sets).toHaveLength(19)
    expect(result.progress.cursor).toBe(21)
    expect(server.pushed).toHaveLength(0)
  })

  it('Defect 2 & 8: first V6 recovery persists all 19 downloaded sets without re-uploading them and skips historical deleted profile tombstones', async () => {
    const server = makeV6Server()
    server.put('profile', 'he', { id: 'he', name: '何' }, T0)
    server.put('profile', 'yu', { id: 'yu', name: '玉' }, T0)
    server.put('profile', 'deleted-old', null, T0, true)
    for (let i = 1; i <= 19; i += 1) server.put('set', `yu-1229-${i}`, yuSet(i), T2)

    const doc = pairDoc()
    doc._tombstones['deleted-old'] = { kind: 'profile', deleted: true, updatedAt: T0 }
    doc.sets.push({ id: 'he-local-only', profileId: 'he', day: '2026-12-29', movementId: 'preset:bench-press', mode: 'total', weight: 60, reps: 8, updatedAt: T1 })
    const saved = []

    const result = await syncOnce({
      endpoint: ENDPOINT,
      anonKey: 'pub',
      roomKey: V6_TOKEN,
      document: doc,
      cursor: 0,
      lastPushAt: '',
      stamps: { 'profile:he': T0, 'profile:yu': T0 },
      onPulled: pulled => saved.push(pulled),
      fetchImpl: server.fetchImpl,
    })

    expect(saved).toHaveLength(1)
    expect(saved[0].document.sets.filter(s => s.profileId === 'yu')).toHaveLength(19)
    expect(server.pushed).toHaveLength(1)
    expect(server.pushed[0].map(i => `${i.kind}:${i.id}`)).toEqual(['set:he-local-only'])
    expect(result.skipped).toContain('profile:deleted-old')
    expect(result.document._tombstones['deleted-old']).toEqual({ kind: 'profile', deleted: true, updatedAt: T0 })
    expect(result.document.sets.filter(s => s.profileId === 'yu')).toHaveLength(19)
    expect(server.rows.has('set:he-local-only')).toBe(true)
  })

  it('Defect 2: StoreProvider saves downloaded 19 sets to disk even when the subsequent push fails with 403', async () => {
    const server = makeV6Server()
    server.put('profile', 'he', { id: 'he', name: '何' }, T0)
    server.put('profile', 'yu', { id: 'yu', name: '玉' }, T0)
    for (let i = 1; i <= 19; i += 1) server.put('set', `yu-1229-${i}`, yuSet(i), T2)
    vi.stubGlobal('fetch', vi.fn(async (url, opts) => {
      if (url.endsWith('/easy_lite_push')) return reply({ message: 'forced push failure' }, 403)
      return server.fetchImpl(url, opts)
    }))

    const storage = memStorage()
    const doc = pairDoc()
    doc.sets.push({ id: 'he-pending', profileId: 'he', day: '2026-12-29', mode: 'total', weight: 40, reps: 10, updatedAt: T1 })
    doc._syncPending = { 'set:he-pending': true }
    saveDocument(storage, doc)
    saveCloudState(storage, { endpoint: ENDPOINT, anonKey: 'pub', roomKey: V6_TOKEN, cursor: 0, lastPushAt: '', stamps: {} })

    let api
    function Grab() { api = useStore(); return null }
    renderToStaticMarkup(h(StoreProvider, { storage }, h(Grab)))
    await api.syncNow()

    const persisted = JSON.parse(storage.getItem(STORE_KEY))
    expect(persisted.sets.filter(s => s.profileId === 'yu')).toHaveLength(19)
    expect(persisted.sets.some(s => s.id === 'he-pending')).toBe(true)
    expect(persisted._syncPending['set:he-pending']).toBe(true)
    expect(loadCloudState(storage).cursor).toBe(21)
    expect(loadCloudState(storage).lastPushAt).toBe('')
  })

  it('Defect 3: a single pending edit conflict is isolated without blocking other pulls or pushes', async () => {
    const server = makeV6Server()
    server.put('profile', 'he', { id: 'he', name: '何' }, T0)
    server.put('profile', 'yu', { id: 'yu', name: '玉' }, T0)
    server.put('set', 'conflict', { id: 'conflict', profileId: 'he', day: '2026-12-28', mode: 'total', weight: 50, reps: 12, updatedAt: T3 }, T3)
    for (let i = 1; i <= 19; i += 1) server.put('set', `yu-1229-${i}`, yuSet(i), T2)

    let doc = pairDoc()
    doc = withSet(doc, { id: 'conflict', profileId: 'he', day: '2026-12-28', mode: 'total', weight: 50, reps: 8, updatedAt: T1 })
    doc = withSet(doc, { id: 'he-ok', profileId: 'he', day: '2026-12-29', mode: 'total', weight: 55, reps: 10, updatedAt: T2 })
    doc._syncPending = { 'set:conflict': true, 'set:he-ok': true }

    const result = await syncOnce({
      endpoint: ENDPOINT,
      anonKey: 'pub',
      roomKey: V6_TOKEN,
      document: doc,
      cursor: 0,
      lastPushAt: T1,
      fetchImpl: server.fetchImpl,
    })

    expect(result.conflicts).toEqual(['set:conflict'])
    expect(result.document.sets.filter(s => s.profileId === 'yu')).toHaveLength(19)
    expect(result.document.sets.find(s => s.id === 'conflict').reps).toBe(8)
    expect(result.document._syncPending['set:conflict']).toBe(true)
    expect(result.document._syncPending?.['set:he-ok']).toBeUndefined()
    expect(server.rows.has('set:he-ok')).toBe(true)
    expect(server.rows.get('set:conflict').payload.reps).toBe(12)
    expect(result.progress.lastPushAt).toBe(T1)
  })

  it('Defect 6: offline V5 resume returns retryable status without clearing retained session or denying pair', async () => {
    const doc = pairDoc()
    const storage = memStorage({
      [STORE_KEY]: JSON.stringify(doc),
      [LEASE]: 'lease-1',
      [SESSION]: JSON.stringify({
        tenant: ENDPOINT, user_id: OWNER_A, access_token: 'tok', refresh_token: 'ref',
        expires_at: Math.floor(Date.now() / 1000) + 3600, lease: 'lease-1', must_change_password: false,
      }),
    })
    const offlineApi = {
      localIdentity: () => OWNER_A,
      restore: vi.fn(async () => { throw Object.assign(new Error('offline'), { code: 'NETWORK' }) }),
    }
    const retryResult = await attemptResumeExistingKeylessPair({ storage, apiFactory: () => offlineApi, enabled: true })
    expect(retryResult.status).toBe('retry')
    expect(storage.getItem(SESSION)).toBeTruthy()

    const onlineApi = {
      localIdentity: () => OWNER_A,
      restore: vi.fn(async () => ({ user_id: OWNER_A, active: true, must_change_password: false })),
      keylessPairInfo: vi.fn(async () => ({ pair_id: PAIR_ID, profile_ids: ['he', 'yu'], own_profile_id: 'he', consented: true })),
      pairPull: vi.fn(async () => []),
    }
    const okResult = await attemptResumeExistingKeylessPair({ storage, apiFactory: () => onlineApi, enabled: true })
    expect(okResult.status).toBe('resumed')
  })

  it('Defect 7: trailing slash on Supabase endpoint does not skip device recovery, ready receipt, or legacy reconnect', async () => {
    const expectedRoster = createHash('sha256').update(JSON.stringify(['he', 'yu'])).digest('hex')
    const storage = memStorage()
    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/easy_v6_device_request')) return reply({ state: 'approved' })
      if (url.endsWith('/easy_v6_device_status')) return reply({ state: 'approved' })
      if (url.endsWith('/easy_v6_device_ready')) return reply(true)
      if (url.endsWith('/easy_lite_pull')) return reply([
        { kind: 'profile', item_id: 'he', payload: { id: 'he', name: '何' }, deleted: false, updated_at: T0, rev: 1 },
        { kind: 'profile', item_id: 'yu', payload: { id: 'yu', name: '玉' }, deleted: false, updated_at: T0, rev: 2 },
      ])
      return reply({}, 404)
    })
    const recovered = await checkDeviceRecovery({
      storage,
      config: { endpoint: ENDPOINT_SLASH, anonKey: 'pub', roomKey: '', cursor: 0, stamps: {} },
      document: pairDoc(),
      cryptoImpl: webcrypto,
      fetchImpl,
      enabled: true,
      expectedRoster,
    })
    expect(recovered?.state).toBe('approved')
    expect(recovered.config.endpoint).toBe(ENDPOINT)
    expect(await reportDeviceReady({ ...recovered.config, endpoint: ENDPOINT_SLASH }, 2, fetchImpl)).toBe(true)
    expect(legacyRecoveryEligible({
      config: { endpoint: ENDPOINT_SLASH, anonKey: 'pub', roomKey: '' },
      document: pairDoc(),
      trustedEndpoint: ENDPOINT,
    })).toBe(true)
    const reconnected = await verifyLegacyReconnect({
      config: { endpoint: ENDPOINT_SLASH, anonKey: 'pub', roomKey: '' },
      document: pairDoc(),
      code: 'EASY-RECOVER-1:' + 'b'.repeat(32),
      trustedEndpoint: ENDPOINT,
      fetchImpl,
    })
    expect(reconnected.roomKey).toBe('b'.repeat(32))
  })

  it('Defect 9: same set ID belonging to another profile never overwrites the local record', async () => {
    const server = makeV6Server()
    server.put('profile', 'he', { id: 'he', name: '何' }, T0)
    server.put('profile', 'yu', { id: 'yu', name: '玉' }, T0)
    server.put('set', 'shared-id', { id: 'shared-id', profileId: 'yu', day: '2026-12-29', mode: 'total', weight: 99, reps: 5, updatedAt: T3 }, T3)
    server.put('set', 'yu-1229-1', yuSet(1), T2)

    const doc = pairDoc()
    doc.sets.push({ id: 'shared-id', profileId: 'he', day: '2026-12-29', mode: 'total', weight: 60, reps: 10, updatedAt: T1 })

    const result = await syncOnce({
      endpoint: ENDPOINT,
      anonKey: 'pub',
      roomKey: V6_TOKEN,
      document: doc,
      cursor: 0,
      lastPushAt: '',
      fetchImpl: server.fetchImpl,
    })
    expect(result.conflicts).toContain('set:shared-id')
    expect(result.document.sets.find(s => s.id === 'shared-id').profileId).toBe('he')
    expect(result.document.sets.find(s => s.id === 'shared-id').weight).toBe(60)
    expect(result.document.sets.some(s => s.id === 'yu-1229-1')).toBe(true)
    expect(result.document.correctionBackups.some(c => c.entryType === 'syncProfileConflictRecovery' && c.itemId === 'shared-id' && c.remoteProfileId === 'yu')).toBe(true)
  })

  it('Defect 10: remote deletion wins over a clock-ahead offline edit of a UUID set and preserves the edit in recovery backups', async () => {
    const server = makeV6Server()
    server.put('profile', 'he', { id: 'he', name: '何' }, T0)
    server.put('profile', 'yu', { id: 'yu', name: '玉' }, T0)
    server.put('set', 'del-set', null, T2, true)
    server.put('set', 'yu-1229-1', yuSet(1), T2)

    let doc = pairDoc()
    doc = withSet(doc, makeSet({ profileId: 'he', day: '2026-12-29', movementId: 'preset:bench-press', mode: 'total', weight: 60, reps: 10 }))
    doc.sets[0] = { ...doc.sets[0], id: 'del-set', updatedAt: T3 }
    doc = patchSet(doc, 'del-set', { reps: 15 })
    doc.sets[0].updatedAt = T3
    doc._syncPending = { 'set:del-set': true }

    const result = await syncOnce({
      endpoint: ENDPOINT,
      anonKey: 'pub',
      roomKey: V6_TOKEN,
      document: doc,
      cursor: 0,
      lastPushAt: T1,
      fetchImpl: server.fetchImpl,
    })
    expect(result.document.sets.some(s => s.id === 'del-set')).toBe(false)
    expect(result.document.sets.some(s => s.id === 'yu-1229-1')).toBe(true)
    expect(result.document.correctionBackups.some(c => c.record?.id === 'del-set' && c.record?.reps === 15)).toBe(true)
    expect(server.rows.get('set:del-set').deleted).toBe(true)
  })

  it('Defect 11: fullReconcile safely backfills a local record missing in cloud even when lastPushAt is newer than updatedAt', async () => {
    const server = makeV6Server()
    server.put('profile', 'he', { id: 'he', name: '何' }, T0)
    server.put('profile', 'yu', { id: 'yu', name: '玉' }, T0)

    const doc = pairDoc()
    doc.sets.push({ id: 'missed-old', profileId: 'he', day: '2026-12-20', mode: 'total', weight: 45, reps: 10, updatedAt: T0 })

    const result = await syncOnce({
      endpoint: ENDPOINT,
      anonKey: 'pub',
      roomKey: V6_TOKEN,
      document: doc,
      cursor: 2,
      lastPushAt: T3,
      fullReconcile: true,
      fetchImpl: server.fetchImpl,
    })
    expect(result.pushed).toBe(1)
    expect(server.rows.get('set:missed-old')?.payload.weight).toBe(45)
  })

  it('Defect 6 (race): concurrent local edit during async V5 resume returns retry instead of denied', async () => {
    const doc = pairDoc()
    const storage = memStorage({
      [STORE_KEY]: JSON.stringify(doc),
      [LEASE]: 'lease-1',
      [SESSION]: JSON.stringify({
        tenant: ENDPOINT, user_id: OWNER_A, access_token: 'tok', refresh_token: 'ref',
        expires_at: Math.floor(Date.now() / 1000) + 3600, lease: 'lease-1', must_change_password: false,
      }),
    })
    const raceApi = {
      localIdentity: () => OWNER_A,
      restore: vi.fn(async () => {
        const next = { ...doc, sets: [yuSet(1)] }
        storage.setItem(STORE_KEY, JSON.stringify(next))
        return { user_id: OWNER_A, active: true, must_change_password: false }
      }),
    }
    const res = await attemptResumeExistingKeylessPair({ storage, apiFactory: () => raceApi, enabled: true })
    expect(res.status).toBe('retry')
  })
})
