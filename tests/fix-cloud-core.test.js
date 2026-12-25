import { describe, expect, it } from 'vitest'
import { PAGE_SIZE, isPristineDevice, syncOnce } from '../src/core/cloudSync.js'
import { newDeviceDocument } from '../src/core/schema.js'

const older = '2024-01-01T00:00:00.000Z'
const newer = '2024-01-03T00:00:00.000Z'
function live(kind, payload, rev = 103, updated_at = older) {
  return { kind, item_id: payload.id, payload, deleted: false, rev, updated_at }
}
function fakeSync(document, rows, progress = {}) {
  const commits = []
  return syncOnce({
    endpoint: 'https://example.invalid', anonKey: 'test', roomKey: 'synthetic', document, ...progress,
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body)
      let data
      if (url.endsWith('/easy_lite_pull')) data = rows.filter(r => r.rev > body.p_rev)
      else { commits.push(...body.p_items); data = { applied: body.p_items.length, kept: 0 } }
      return { ok: true, json: async () => data }
    },
  }).then(result => ({ ...result, commits }))
}

describe('bootstrap must not overwrite an existing local document', () => {
  it('an incremental rename after the last set was deleted merges, preserving the plan and pending tombstone', async () => {
    const local = newDeviceDocument()
    const profile = local.profiles[0]
    local._tombstones.last = { kind: 'set', deleted: true, updatedAt: newer }
    const res = await fakeSync(local, [
      live('profile', { ...profile, name: '远端改名' }),
      live('set', { id: 'last', profileId: profile.id, updatedAt: older }, 104),
    ], { cursor: 102, lastPushAt: '2024-01-02T00:00:00.000Z' })
    expect(res.document.profiles[0].name).toBe('远端改名')
    expect(res.document.plans).toEqual(local.plans)
    expect(res.document.sets).toEqual([])
    expect(res.document._tombstones).toEqual(local._tombstones)
    expect(res.commits).toContainEqual(expect.objectContaining({ kind: 'set', id: 'last', deleted: true }))
  })
  it.each([
    ['existing cursor', { cursor: 101 }],
    ['an earlier successful empty-room push', { cursor: 0, lastPushAt: older }],
    ['a recorded local edit', { stamps: { 'movement:removed': older } }],
  ])('%s prevents replacing even a default-shaped document', async (_name, progress) => {
    const local = newDeviceDocument()
    const res = await fakeSync(local, [live('profile', { id: 'remote', name: '另一档案' })], progress)
    expect(res.document.profiles).toContainEqual(local.profiles[0])
    expect(res.document.profiles).toContainEqual({ id: 'remote', name: '另一档案' })
    expect(res.document.plans).toEqual(local.plans)
  })
  it.each([
    ['local deletion history', doc => { doc._tombstones.old = { kind: 'set', deleted: true, updatedAt: newer } }],
    ['legacy activity', doc => { doc.activities.push({ id: 'walk', duration: 50 }) }],
    ['legacy correction', doc => { doc.correctionBackups.push({ id: 'restore', history: [1, 2] }) }],
    ['an extra legacy plan', doc => { doc.plans.push({ id: 'week', entryType: 'legacyWeek' }) }],
    ['a renamed starter plan', doc => { doc.plans[0].name = '自定义名称' }],
    ['a replacement starter plan ID', doc => { doc.plans[0].id = 'custom:balanced' }],
    ['archived plan metadata', doc => { doc.plans[0].archived = true }],
    ['a profile extension', doc => { doc.profiles[0].lastWeight = 77 }],
  ])('%s blocks first-run adoption and retains all local rows', async (_name, change) => {
    const local = newDeviceDocument()
    change(local)
    expect(isPristineDevice(local)).toBe(false)
    const res = await fakeSync(local, [live('profile', { id: 'remote', name: '另一档案' })])
    for (const field of ['activities', 'correctionBackups', 'plans', '_tombstones']) expect(res.document[field]).toEqual(local[field])
    expect(res.document.profiles).toContainEqual(local.profiles[0])
  })
  it('a remote row matching this device profile is merged even with reset progress', async () => {
    const local = newDeviceDocument()
    const profile = { ...local.profiles[0], name: '远端名称' }
    const res = await fakeSync(local, [live('profile', profile)])
    expect(res.document.profiles).toEqual([profile])
    expect(res.document.plans).toEqual(local.plans)
  })
  it('an unmergeable remote profile cannot trigger replacement', async () => {
    const local = newDeviceDocument()
    const invalid = { ...live('profile', { id: 'other', name: 'bad' }), item_id: 'mismatch' }
    const before = structuredClone(local)
    await expect(fakeSync(local, [invalid])).rejects.toThrow(/记录内容/)
    expect(local).toEqual(before)
  })
  it('a genuine bootstrap reads through a full room, even if the last profile is after 50 pages', async () => {
    const local = newDeviceDocument()
    const remote = newDeviceDocument()
    const calls = []
    const res = await syncOnce({
      endpoint: 'https://example.invalid', anonKey: 'test', roomKey: 'synthetic', document: local,
      fetchImpl: async (url, init) => {
        if (!url.endsWith('/easy_lite_pull')) throw new Error('should not push the starter profile')
        const cursor = JSON.parse(init.body).p_rev
        calls.push(cursor)
        // One movement repeatedly updated during pagination: only one row accumulates in the document.
        const rows = cursor < 50 * PAGE_SIZE
          ? Array.from({ length: PAGE_SIZE }, (_, i) => live('movement', { id: 'm', name: 'm' }, cursor + i + 1))
          : [live('profile', remote.profiles[0], cursor + 1), live('scheme', remote.plans[0], cursor + 2)]
        return { ok: true, json: async () => rows }
      },
    })
    expect(calls).toHaveLength(51)
    expect(res.document.profiles).toEqual(remote.profiles)
    expect(res.document.plans).toEqual(remote.plans)
  })
  it('fails safely if a full page cannot advance the cursor', async () => {
    let attempts = 0
    const rows = Array(PAGE_SIZE).fill(live('profile', { id: 'remote', name: '远端' }, 0))
    await expect(syncOnce({
      endpoint: 'https://example.invalid', anonKey: 'test', roomKey: 'synthetic', document: newDeviceDocument(),
      fetchImpl: async () => {
        if (++attempts > 1) throw new Error('unexpected repeat')
        return { ok: true, json: async () => rows }
      },
    })).rejects.toThrow(/游标/)
    expect(attempts).toBe(1)
  })
  it('real empty-device bootstrap into an existing room does not upload the starter', async () => {
    const local = newDeviceDocument()
    const remote = newDeviceDocument()
    const res = await fakeSync(local, [live('profile', remote.profiles[0]), live('scheme', remote.plans[0], 104)])
    expect(res.document.profiles).toEqual(remote.profiles)
    expect(res.document.plans).toEqual(remote.plans)
    expect(res.commits).toEqual([])
  })
})
