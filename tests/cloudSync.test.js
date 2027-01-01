import { legacyFixture } from './fixtures/legacy-schema-one.js'
import { existsSync, readFileSync } from 'node:fs'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CLOUD_KEY,
  PAGE_SIZE,
  applyRemote,
  collectItems,
  createSyncRunner,
  emptyCloudState,
  isIsoStamp,
  isNewer,
  isPristineDevice,
  loadCloudState,
  outbox,
  pull,
  roomKeyFromPassphrase,
  saveCloudState,
  stampKey,
  syncOnce,
} from '../src/core/cloudSync.js'
import {
  emptyDocument,
  importBackup,
  makeBodyStat,
  makeScheme,
  makeSet,
  newDeviceDocument,
  patchSet,
  withoutProfile,
  withoutRecord,
  withProfile,
  withSet,
} from '../src/core/schema.js'

const LEGACY = 'e22cacb112d7a33b0c60e9cda6ed50a1'
const OTHER_LEGACY = 'a2a0f7a95e2235b14e259761e7ddf39e'
const ISO_OLD = '2020-01-01T00:00:00.000Z'
const ISO_NEW = '2020-01-02T00:00:00.000Z'

const reply = (value) => ({ ok: true, status: 200, json: async () => structuredClone(value) })

/** 内存版服务端：与 supabase/easy_lite_sync.sql 同一套规则（按条 upsert、rev 游标、单页上限）。 */
function createRoom() {
  const rows = new Map()
  let rev = 0
  const key = (kind, id) => `${kind}:${id}`
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    const name = url.split('/rpc/')[1]
    if (name === 'easy_lite_push') {
      let applied = 0
      let kept = 0
      for (const item of body.p_items) {
        const existing = rows.get(key(item.kind, item.id))
        const next = {
          kind: item.kind,
          item_id: item.id,
          payload: item.deleted ? null : item.payload,
          deleted: Boolean(item.deleted),
          updated_at: item.updatedAt || '',
        }
        if (!existing) {
          rev += 1
          rows.set(key(item.kind, item.id), { ...next, rev })
          applied += 1
        } else if (isNewer(item.updatedAt || '', existing.updated_at)) {
          rev += 1
          rows.set(key(item.kind, item.id), { ...next, rev })
          applied += 1
        } else kept += 1
      }
      return reply({ applied, kept })
    }
    if (name === 'easy_lite_pull') {
      const list = [...rows.values()]
        .filter((row) => row.rev > body.p_rev)
        .sort((a, b) => a.rev - b.rev)
        .slice(0, PAGE_SIZE)
      return reply(list)
    }
    throw new Error(`未知 RPC ${name}`)
  }
  return { fetchImpl, rows, get: (kind, id) => rows.get(key(kind, id)) }
}

const device = (document, extra = {}) => ({
  endpoint: 'https://example.supabase.co',
  anonKey: 'anon-key',
  roomKey: 'room-key',
  document,
  cursor: 0,
  lastPushAt: '',
  stamps: {},
  ...extra,
})

let clock = Date.parse('2026-12-14T10:00:00.000Z')

/** 假时钟：每次同步后拨快 1 秒，保证之后的写入一定晚于上一次同步的开始时间。 */
async function sync(room, state) {
  const result = await syncOnce({ ...state, fetchImpl: room.fetchImpl })
  clock += 1000
  vi.setSystemTime(clock)
  return { ...state, document: result.document, ...result.progress, result }
}

function useTestClock() {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(clock)
  })
  afterAll(() => vi.useRealTimers())
}

const legacySet = (id, profileId, extra = {}) => ({
  id,
  profileId,
  day: '2026-12-10',
  movementId: 'preset:bench-press',
  movementName: '平板杠铃卧推',
  equipmentId: 'eq-29',
  mode: 'total',
  weight: 40,
  reps: 12,
  perSide: false,
  note: '',
  updatedAt: LEGACY,
  ...extra,
})

/** 何 2 组 + 玉 2 组，全部是旧版哈希时间戳，外加每人一套周计划。 */
function twoProfiles() {
  const document = emptyDocument()
  document.profiles.push({ id: 'he', name: '何' }, { id: 'yu', name: '玉' })
  document.sets.push(legacySet('h1', 'he'), legacySet('h2', 'he', { weight: 45 }), legacySet('y1', 'yu'), legacySet('y2', 'yu', { weight: 30 }))
  document.plans.push(
    { ...makeScheme({ profileId: 'he', name: '何 · 力量进阶', days: { 1: { title: '周一', moves: [] } }, source: 'he', active: true }), id: 'scheme:he', updatedAt: LEGACY },
    { ...makeScheme({ profileId: 'yu', name: '玉 · 臀腿均衡', days: { 1: { title: '周一', moves: [] } }, source: 'yu', active: true }), id: 'scheme:yu', updatedAt: LEGACY },
  )
  return document
}

const setsOf = (document, profileId) => document.sets.filter((set) => set.profileId === profileId)
const memoryStorage = () => {
  const map = new Map()
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => void map.set(k, String(v)), _map: map }
}

describe('时间比较规则', () => {
  it('任何 ISO 时间戳都新于旧版不透明值，旧哈希永远不会赢', () => {
    expect(isIsoStamp(LEGACY)).toBe(false)
    expect(isIsoStamp(ISO_NEW)).toBe(true)
    expect(isNewer(ISO_NEW, LEGACY)).toBe(true)
    expect(isNewer(LEGACY, ISO_NEW)).toBe(false)
    expect(isNewer(ISO_NEW, '')).toBe(true)
    expect(isNewer('', ISO_NEW)).toBe(false)
  })

  it('旧值只有完全相同才一致，不同的旧值互不覆盖', () => {
    expect(isNewer(LEGACY, LEGACY)).toBe(false)
    expect(isNewer(LEGACY, OTHER_LEGACY)).toBe(false)
    expect(isNewer(OTHER_LEGACY, LEGACY)).toBe(false)
  })

  it('同为 ISO 时时间新的胜出', () => {
    expect(isNewer(ISO_NEW, ISO_OLD)).toBe(true)
    expect(isNewer(ISO_OLD, ISO_NEW)).toBe(false)
    expect(isNewer(ISO_OLD, ISO_OLD)).toBe(false)
    expect(isNewer('2020-01-01T08:00:00.500+08:00', '2020-01-01T00:00:00Z')).toBe(true)
  })
})

describe('拆条与增量', () => {
  it('六类记录与墓碑逐条拆开', () => {
    const document = twoProfiles()
    document.movements.push({ id: 'custom:x', name: '单臂器械划船' })
    document.sports.push({ id: 'sport:s1', profileId: 'he', day: '2026-12-10', sportName: '跑步', duration: 30, intensity: '', note: '', updatedAt: LEGACY })
    document.bodyStats.push(makeBodyStat({ profileId: 'he', day: '2026-12-10', weight: 70 }))
    const removed = withoutRecord(document, 'set', 'h2')
    const items = collectItems(removed)
    expect(items.map((item) => `${item.kind}:${item.id}`).sort()).toEqual(
      [
        'body:body:he:2026-12-10',
        'movement:custom:x',
        'profile:he',
        'profile:yu',
        'scheme:scheme:he',
        'scheme:scheme:yu',
        'set:h1',
        'set:h2',
        'set:y1',
        'set:y2',
        'sport:sport:s1',
      ].sort(),
    )
    expect(items.find((item) => item.id === 'h2')).toMatchObject({ kind: 'set', deleted: true, payload: null })
    expect(items.find((item) => item.id === 'h1').payload).toBe(removed.sets.find((set) => set.id === 'h1'))
    expect(items.find((item) => item.id === 'h1').updatedAt).toBe(LEGACY)
  })

  it('只推比上次成功推送更新的条目', () => {
    const document = twoProfiles()
    expect(outbox(document, {}, '')).toHaveLength(8)
    expect(outbox(document, {}, ISO_NEW)).toEqual([])
    const edited = patchSet(document, 'h1', { weight: 50 })
    expect(outbox(edited, {}, ISO_NEW).map((item) => item.id)).toEqual(['h1'])
    expect(outbox(edited, {}, ISO_NEW)[0].updatedAt).not.toBe(LEGACY)
  })

  it('档案没有 updatedAt 时用旁路时间戳', () => {
    const document = withProfile(twoProfiles(), { id: 'he', name: '何生' })
    const stamps = { [stampKey('profile', 'he')]: ISO_NEW }
    expect(outbox(document, stamps, ISO_OLD).map((item) => item.id)).toEqual(['he'])
  })

  it('同一条既有记录又有墓碑时只推记录', () => {
    const document = twoProfiles()
    document._tombstones = { h1: { kind: 'set', deleted: true, updatedAt: ISO_OLD } }
    expect(collectItems(document).filter((item) => item.id === 'h1')).toHaveLength(1)
  })

  it('全新设备判定', () => {
    expect(isPristineDevice(newDeviceDocument())).toBe(true)
    expect(isPristineDevice(twoProfiles())).toBe(false)
    const fresh = newDeviceDocument()
    const used = withSet(fresh, makeSet({ profileId: fresh.profiles[0].id, day: '2026-12-14', movementId: 'preset:plank', mode: 'body', reps: 45 }))
    expect(isPristineDevice(used)).toBe(false)
  })
})

describe('逐条套用远端增量', () => {
  it('远端更新的覆盖本机，本机更新的保持不动', () => {
    const document = twoProfiles()
    document.sets[0] = legacySet('h1', 'he', { weight: 50, updatedAt: ISO_NEW })
    const rows = [
      { kind: 'set', item_id: 'h1', payload: legacySet('h1', 'he', { weight: 60, updatedAt: ISO_OLD }), deleted: false, updated_at: ISO_OLD },
      { kind: 'set', item_id: 'h2', payload: legacySet('h2', 'he', { weight: 99, updatedAt: ISO_NEW }), deleted: false, updated_at: ISO_NEW },
    ]
    const applied = applyRemote(document, rows)
    expect(applied.changed).toBe(true)
    expect(applied.document.sets.find((set) => set.id === 'h1').weight).toBe(50)
    expect(applied.document.sets.find((set) => set.id === 'h2').weight).toBe(99)
  })

  it('本机删除更新的条目不会被远端旧版本复活', () => {
    const document = withoutRecord(twoProfiles(), 'set', 'h1')
    document._tombstones.h1.updatedAt = ISO_NEW
    const rows = [
      { kind: 'set', item_id: 'h1', payload: legacySet('h1', 'he', { updatedAt: ISO_OLD }), deleted: false, updated_at: ISO_OLD },
      { kind: 'set', item_id: 'h1', payload: null, deleted: true, updated_at: ISO_OLD },
    ]
    const applied = applyRemote(document, rows)
    expect(applied.changed).toBe(false)
    expect(applied.document.sets.some((set) => set.id === 'h1')).toBe(false)
  })

  it('删除档案连带删除其全部记录', () => {
    const applied = applyRemote(twoProfiles(), [{ kind: 'profile', item_id: 'yu', payload: null, deleted: true, updated_at: ISO_NEW }])
    expect(applied.document.profiles.map((profile) => profile.id)).toEqual(['he'])
    expect(setsOf(applied.document, 'yu')).toEqual([])
    expect(applied.document.plans.some((plan) => plan.profileId === 'yu')).toBe(false)
    expect(applied.document._tombstones.y1).toMatchObject({ kind: 'set', deleted: true, updatedAt: ISO_NEW })
  })

  it('忽略不认识的种类与缺 id 的载荷', () => {
    const applied = applyRemote(twoProfiles(), [
      { kind: 'activity', item_id: 'a1', payload: { id: 'a1' }, deleted: false, updated_at: ISO_NEW },
      { kind: 'set', item_id: 'z1', payload: { id: 'other' }, deleted: false, updated_at: ISO_NEW },
    ])
    expect(applied.changed).toBe(false)
  })
})

describe('双设备同步', () => {
  useTestClock()

  it('同时记「何」与「玉」互不覆盖', async () => {
    const room = createRoom()
    const a = await sync(room, device(twoProfiles()))
    const b = await sync(room, device(twoProfiles()))
    expect(a.result.pushed).toBe(8)
    expect(b.result.pushed).toBe(0)

    a.document = withSet(a.document, makeSet({ profileId: 'he', day: '2026-12-14', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight: 50, reps: 10 }))
    b.document = withSet(b.document, makeSet({ profileId: 'yu', day: '2026-12-14', movementId: 'preset:leg-press', movementName: '倒蹬', equipmentId: 'eq-26', mode: 'total', weight: 60, reps: 12 }))
    const [a2, b2] = await Promise.all([sync(room, a), sync(room, b)])
    const a3 = await sync(room, a2)
    const b3 = await sync(room, b2)

    for (const state of [a3, b3]) {
      expect(setsOf(state.document, 'he')).toHaveLength(3)
      expect(setsOf(state.document, 'yu')).toHaveLength(3)
      expect(state.document.profiles.map((profile) => profile.name)).toEqual(['何', '玉'])
      expect(state.document.plans).toHaveLength(2)
    }
    expect(a3.document.sets.map((set) => set.id).sort()).toEqual(b3.document.sets.map((set) => set.id).sort())
    expect(room.rows.size).toBe(10)
  })

  it('墓碑删除同步生效，且不会来回翻转', async () => {
    const room = createRoom()
    const a = await sync(room, device(twoProfiles()))
    const b = await sync(room, device(twoProfiles()))

    a.document = withoutRecord(a.document, 'set', 'h1')
    const a2 = await sync(room, a)
    expect(a2.result.pushed).toBe(1)
    expect(room.get('set', 'h1')).toMatchObject({ deleted: true, payload: null })

    const b2 = await sync(room, b)
    expect(b2.document.sets.some((set) => set.id === 'h1')).toBe(false)
    expect(b2.document._tombstones.h1).toMatchObject({ kind: 'set', deleted: true })
    expect(setsOf(b2.document, 'he')).toHaveLength(1)

    const b3 = await sync(room, b2)
    expect(b3.result.changed).toBe(false)
    expect(b3.result.pushed).toBe(0)
    expect(room.get('set', 'h1').deleted).toBe(true)
  })

  it('旧哈希不会被错误当作比 ISO 新', async () => {
    const room = createRoom()
    await sync(room, device(twoProfiles()))
    const edited = await sync(room, device(patchSet(twoProfiles(), 'h1', { weight: 55 })))
    expect(edited.document.sets.find((set) => set.id === 'h1').updatedAt).not.toBe(LEGACY)

    // 丢掉游标的设备重新全量推送：旧哈希版本不能盖掉 ISO 新版本。
    const stale = await sync(room, device(twoProfiles()))
    expect(stale.result.pushed).toBe(0)
    expect(stale.document.sets.find((set) => set.id === 'h1').weight).toBe(55)
    expect(room.get('set', 'h1').payload.weight).toBe(55)
  })

  it('删除档案同步到另一台设备', async () => {
    const room = createRoom()
    const a = await sync(room, device(twoProfiles()))
    const b = await sync(room, device(twoProfiles()))
    const a2 = await sync(room, { ...a, document: withoutProfile(a.document, 'yu') })
    expect(a2.document.profiles.map((profile) => profile.id)).toEqual(['he'])

    const b2 = await sync(room, b)
    expect(b2.document.profiles.map((profile) => profile.id)).toEqual(['he'])
    expect(setsOf(b2.document, 'yu')).toEqual([])
    expect(room.get('set', 'y1').deleted).toBe(true)

    const b3 = await sync(room, b2)
    expect(b3.result.changed).toBe(false)
    expect(room.get('profile', 'yu').deleted).toBe(true)
  })

  it('档案改名同步到另一台设备', async () => {
    const room = createRoom()
    const a = await sync(room, device(twoProfiles()))
    const b = await sync(room, device(twoProfiles()))
    const renamed = withProfile(a.document, { id: 'he', name: '何生' })
    const a2 = await sync(room, { ...a, document: renamed, stamps: { [stampKey('profile', 'he')]: new Date().toISOString() } })
    expect(a2.result.pushed).toBe(1)
    const b2 = await sync(room, b)
    expect(b2.document.profiles.find((profile) => profile.id === 'he').name).toBe('何生')
    expect(b2.stamps[stampKey('profile', 'he')]).toBeTruthy()
  })

  it('全新设备加入已有房间时直接采用房间内容，不上传空白档案', async () => {
    const room = createRoom()
    await sync(room, device(twoProfiles()))
    const fresh = await sync(room, device(newDeviceDocument()))
    expect(fresh.document.profiles.map((profile) => profile.name)).toEqual(['何', '玉'])
    expect(fresh.document.sets).toHaveLength(4)
    expect(fresh.result.pushed).toBe(0)
    expect(room.rows.size).toBe(8)
  })

  it('超过单页上限时自动翻页拉全', async () => {
    const room = createRoom()
    const document = emptyDocument()
    document.profiles.push({ id: 'he', name: '何' })
    for (let i = 0; i < PAGE_SIZE + 5; i += 1) document.sets.push(legacySet(`s${i}`, 'he'))
    await sync(room, device(document))
    const pulled = await pull({ endpoint: 'https://example.supabase.co', anonKey: 'anon-key', roomKey: 'room-key', fetchImpl: room.fetchImpl })
    expect(pulled.rows).toHaveLength(PAGE_SIZE + 6)
    const other = await sync(room, device(emptyDocument()))
    expect(other.document.sets).toHaveLength(PAGE_SIZE + 5)
  })

  it('没有配置完整时拒绝同步', async () => {
    await expect(syncOnce({ endpoint: '', anonKey: '', roomKey: '', document: twoProfiles() })).rejects.toThrow(/没有配置完整/)
  })
})

describe('房间口令与本机状态', () => {
  it('口令哈希稳定、互不串台、空口令不联网', async () => {
    const key = await roomKeyFromPassphrase('  我们家的口令  ')
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(await roomKeyFromPassphrase('我们家的口令')).toBe(key)
    expect(await roomKeyFromPassphrase('别人的口令')).not.toBe(key)
    expect(await roomKeyFromPassphrase('   ')).toBe('')
  })

  it('本机状态读写与损坏兜底', () => {
    const storage = memoryStorage()
    expect(loadCloudState(storage)).toEqual(emptyCloudState())
    saveCloudState(storage, { ...emptyCloudState(), roomKey: 'abc', cursor: 12, stamps: { 'profile:he': ISO_NEW } })
    expect(loadCloudState(storage)).toMatchObject({ roomKey: 'abc', cursor: 12, stamps: { 'profile:he': ISO_NEW } })
    storage.setItem(CLOUD_KEY, '{oops')
    expect(loadCloudState(storage)).toEqual(emptyCloudState())
  })
})

const REAL_BACKUP = new URL('../ref-assets/training-schema1-2026-12-14.json', import.meta.url)
const hasRealBackup = existsSync(REAL_BACKUP)

describe.skipIf(!hasRealBackup)('真实备份双机同步', () => {
  useTestClock()

  const base = hasRealBackup ? importBackup(readFileSync(REAL_BACKUP, 'utf8')) : null
  const he = base ? base.profiles.find((profile) => profile.name === '何') : null
  const yu = base ? base.profiles.find((profile) => profile.name === '玉') : null

  it('两台手机各记一组再互相同步，170 / 165 一条不丢', async () => {
    const room = createRoom()
    const a = await sync(room, device(base))
    const b = await sync(room, device(structuredClone(base)))
    expect(a.result.pushed).toBe(341)
    expect(b.result.pushed).toBe(0)

    a.document = withSet(a.document, makeSet({ profileId: he.id, day: '2026-12-14', movementId: 'equipment:eq-16', movementName: '器械臀桥', equipmentId: 'eq-16', mode: 'plates', weight: 22.5, reps: 12 }))
    b.document = withSet(b.document, makeSet({ profileId: yu.id, day: '2026-12-14', movementId: 'preset:plank', movementName: '平板支撑', equipmentId: '', mode: 'body', reps: 45 }))
    const a2 = await sync(room, a)
    const b2 = await sync(room, b)
    const a3 = await sync(room, a2)
    const b3 = await sync(room, b2)

    expect(setsOf(a3.document, he.id)).toHaveLength(171)
    expect(setsOf(a3.document, yu.id)).toHaveLength(166)
    expect(setsOf(b3.document, he.id)).toHaveLength(171)
    expect(setsOf(b3.document, yu.id)).toHaveLength(166)
    expect(a3.document.movements).toHaveLength(2)
    expect(a3.document.plans.map((plan) => plan.source).sort()).toEqual(['he', 'yu'])
  })
})

describe('同步请求的并发保护', () => {
  it('同步期间继续记组：旧快照不回写，且两个请求不并发', async () => {
    let document = twoProfiles()
    const config = { roomKey: 'room' }
    let release
    const first = new Promise((resolve) => { release = resolve })
    const run = vi.fn().mockImplementationOnce(() => first).mockImplementation(async ({ document }) => ({ document }))
    const apply = vi.fn((result) => { document = result.document })
    const request = createSyncRunner({ snapshot: () => ({ config, document }), run, apply })
    const task = request()
    document = withSet(document, legacySet('new-set', 'he', { updatedAt: ISO_NEW }))
    await request()
    expect(run).toHaveBeenCalledTimes(1)
    release({ document: twoProfiles() })
    await task
    expect(run).toHaveBeenCalledTimes(2)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(document.sets.some((set) => set.id === 'new-set')).toBe(true)
  })

  it('断开房间后，正在返回的旧同步结果不落盘', async () => {
    let config = { roomKey: 'old' }
    const document = twoProfiles()
    let release
    const run = vi.fn(() => new Promise((resolve) => { release = resolve }))
    const apply = vi.fn()
    const request = createSyncRunner({ snapshot: () => ({ config, document }), run, apply })
    const task = request()
    config = { roomKey: '' }
    release({ document })
    await task
    expect(apply).not.toHaveBeenCalled()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('保存失败进入错误分支，下一次请求仍可执行', async () => {
    const document = twoProfiles()
    const config = { roomKey: 'room' }
    const onError = vi.fn()
    const apply = vi.fn().mockImplementationOnce(() => { throw new Error('disk full') })
    const request = createSyncRunner({ snapshot: () => ({ config, document }), run: async () => ({ document }), apply, onError })
    await request()
    expect(onError).toHaveBeenCalledTimes(1)
    await request()
    expect(apply).toHaveBeenCalledTimes(2)
  })

  it('先收到陌生记录的删除标记，再收到旧记录时不会复活', () => {
    const deletion = { kind: 'set', item_id: 'missing', deleted: true, updated_at: ISO_NEW }
    const deleted = applyRemote(twoProfiles(), [deletion])
    expect(deleted.document._tombstones.missing.updatedAt).toBe(ISO_NEW)
    const older = { kind: 'set', item_id: 'missing', deleted: false, updated_at: ISO_OLD, payload: legacySet('missing', 'he', { updatedAt: ISO_OLD }) }
    const merged = applyRemote(deleted.document, [older])
    expect(merged.document.sets.some((set) => set.id === 'missing')).toBe(false)
  })

  it('同步开始同一毫秒内的写入也进入下一次待上传队列', () => {
    const document = withSet(twoProfiles(), legacySet('equal', 'he', { updatedAt: ISO_NEW }))
    expect(outbox(document, {}, ISO_NEW).map((item) => item.id)).toContain('equal')
  })
})

describe('合成旧备份的双机同步（CI 始终执行）', () => {
  useTestClock()
  it('两个档案各自新增一组后双向收敛，不改旧行、不重推', async () => {
    const base = importBackup(JSON.stringify(legacyFixture()))
    const room = createRoom()
    let first = await sync(room, device(base))
    let second = await sync(room, device(structuredClone(base)))
    // 2 profiles + 1 movement + 6 sets + 1 sport + 1 body + 2 schemes + 1 tombstone.
    expect(first.result.pushed).toBe(14)
    expect(second.result.pushed).toBe(0)
    for (const [phone, profileId] of [[first, 'a'], [second, 'b']]) {
      phone.document = withSet(phone.document, makeSet({ profileId, day: '2001-03-04', movementId: 'custom:hold', mode: 'body', reps: 13 }))
    }
    const expected = [...base.sets, first.document.sets.at(-1), second.document.sets.at(-1)]
    first = await sync(room, first)
    second = await sync(room, second)
    first = await sync(room, first)
    second = await sync(room, second)
    for (const phone of [first, second]) {
      expect(phone.result.pushed).toBe(0)
      expect(phone.document.sets).toHaveLength(expected.length)
      expect(phone.document.sets).toEqual(expect.arrayContaining(expected))
      for (const key of ['profiles', 'movements', 'plans', 'sports', 'bodyStats', '_tombstones']) {
        expect(phone.document[key]).toStrictEqual(base[key])
      }
    }
  })
})

describe('unchanged cloud poll keeps the live document snapshot', () => {
  it('empty incremental pull does not invalidate open edit/backup confirmations', () => {
    const document = newDeviceDocument()
    const result = applyRemote(document, [])
    expect(result.changed).toBe(false)
    expect(result.document).toBe(document)
  })
  it('a complete no-change poll keeps the same snapshot while updating progress', async () => {
    const document = newDeviceDocument()
    const result = await syncOnce({
      ...device(document, { cursor: 1, lastPushAt: '2099-01-01T00:00:00Z' }),
      fetchImpl: async (url, init) => reply(url.endsWith('/easy_lite_pull') ? [] : { applied: JSON.parse(init.body).p_items.length, kept: 0 })
    })
    expect(result.changed).toBe(false)
    expect(result.document).toBe(document)
    expect(result.progress.cursor).toBe(1)
  })
  it('real plan normalization still returns a changed document', () => {
    const document = newDeviceDocument()
    document.plans[0].active = false
    const result = applyRemote(document, [])
    expect(result.changed).toBe(true)
    expect(result.document).not.toBe(document)
    expect(result.document.plans[0].active).toBe(true)
    expect(document.plans[0].active).toBe(false)
  })
})

it('same committed row with JSON object keys reordered is not a new edit', () => {
  const document = twoProfiles()
  document.sets[0].updatedAt = ISO_NEW
  const record = document.sets[0]
  const payload = Object.fromEntries(Object.entries(record).reverse())
  const row = { kind: 'set', item_id: record.id, deleted: false, payload, updated_at: ISO_NEW }
  const result = applyRemote(document, [row])
  expect(result.changed).toBe(false)
  expect(result.document).toBe(document)
  const edited = applyRemote(document, [{ ...row, payload: { ...payload, reps: record.reps + 1 } }])
  expect(edited.changed).toBe(true)
  expect(edited.document.sets[0].reps).toBe(record.reps + 1)
})
