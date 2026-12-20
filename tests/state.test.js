import { describe, expect, it, vi } from 'vitest'

import { addScheme, schemesOf } from '../src/core/plans.js'
import { exportBackup, makeSet, newDeviceDocument, normalizeSchemes, withSet } from '../src/core/schema.js'
import { BACKUP_KEY, CORRUPT_KEY, DEVICE_KEY, STORE_KEY, saveDevice, saveDocument, snapshotDocument } from '../src/core/store.js'
import {
  addProfile,
  clearDayOverride,
  clearSkip,
  commitDevice,
  commitDocument,
  openSession,
  rememberDayOverride,
  rememberSkip,
  rememberSubstitution,
  removeScheme,
  replaceDocument,
  resolveProfileId,
  storageErrorText,
  switchScheme,
  uniqueSchemeName,
} from '../src/state/session.js'

const memoryStorage = () => {
  const map = new Map()
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    _map: map,
  }
}

describe('启动会话', () => {
  it('首次打开只有空白档案「我」，并立即落盘留快照', () => {
    const storage = memoryStorage()
    const session = openSession(storage)
    expect(session.document.profiles.map((profile) => profile.name)).toEqual(['我'])
    expect(session.document.sets).toEqual([])
    expect(session.profileId).toBe(session.document.profiles[0].id)
    expect(session.warning).toBe('')
    expect(JSON.parse(storage.getItem(STORE_KEY)).profiles).toHaveLength(1)
    expect(storage.getItem(BACKUP_KEY)).toBe(storage.getItem(STORE_KEY))
  })

  it('再次打开读到同一份文档', () => {
    const storage = memoryStorage()
    const first = openSession(storage)
    saveDocument(storage, withSet(first.document, makeSet({ profileId: first.profileId, day: '2026-12-14', movementId: 'preset:plank', mode: 'body', reps: 45 })))
    const second = openSession(storage)
    expect(second.document.sets).toHaveLength(1)
    expect(second.warning).toBe('')
  })

  it('主数据损坏时回退到快照、给出提示，并把可用文档写回', () => {
    const storage = memoryStorage()
    const document = newDeviceDocument()
    saveDocument(storage, document)
    snapshotDocument(storage)
    storage.setItem(STORE_KEY, '{"sets":')
    const session = openSession(storage)
    expect(session.warning).toContain('回退')
    expect(session.document).toEqual(document)
    expect(storage.getItem(CORRUPT_KEY)).toBe('{"sets":')
    expect(JSON.parse(storage.getItem(STORE_KEY)).profiles).toHaveLength(1)
    expect(storage.getItem(BACKUP_KEY)).toBe(storage.getItem(STORE_KEY))
  })

  it('主数据与快照都不可用时从空白档案开始，原内容另存', () => {
    const storage = memoryStorage()
    storage.setItem(STORE_KEY, '{"sets":')
    const session = openSession(storage)
    expect(session.warning).toContain('corrupt')
    expect(session.document.profiles[0].name).toBe('我')
    expect(storage.getItem(CORRUPT_KEY)).toBe('{"sets":')
  })
})

describe('当前训练人', () => {
  const document = { profiles: [{ id: 'a', name: '何' }, { id: 'b', name: '玉' }] }

  it('本机默认进入人 > 上次停留 > 第一个档案', () => {
    expect(resolveProfileId(document, { defaultProfileId: 'b', lastProfileId: 'a' })).toBe('b')
    expect(resolveProfileId(document, { defaultProfileId: '', lastProfileId: 'b' })).toBe('b')
    expect(resolveProfileId(document, { defaultProfileId: '', lastProfileId: '' })).toBe('a')
  })

  it('不存在的档案 id 自动回退', () => {
    expect(resolveProfileId(document, { defaultProfileId: 'gone', lastProfileId: 'gone' })).toBe('a')
  })
})

describe('落盘提交', () => {
  it('文档与设备设置写入后可读回', () => {
    const storage = memoryStorage()
    const session = openSession(storage)
    commitDocument(storage, session.document)
    const device = commitDevice(storage, session.device, { theme: 'dark', lastProfileId: session.profileId })
    expect(device).toMatchObject({ theme: 'dark', lastProfileId: session.profileId })
    expect(JSON.parse(storage.getItem(DEVICE_KEY)).theme).toBe('dark')
  })

  it('回读不一致时抛错，不假装写成功', () => {
    const storage = memoryStorage()
    storage.setItem = (key, value) => storage._map.set(key, key === STORE_KEY ? String(value).slice(0, 8) : String(value))
    expect(() => commitDocument(storage, newDeviceDocument())).toThrow(/写入校验失败/)
  })

  it('导入备份替换本机数据并留快照', () => {
    const storage = memoryStorage()
    const session = openSession(storage)
    const backup = exportBackup(
      withSet(session.document, makeSet({ profileId: session.profileId, day: '2026-12-10', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight: 40, reps: 12 })),
    )
    const next = replaceDocument(storage, backup)
    expect(next.profiles[0].id).toBe(session.profileId)
    expect(next.sets).toHaveLength(1)
    expect(storage.getItem(BACKUP_KEY)).toBe(storage.getItem(STORE_KEY))
  })

  it('没有任何档案的备份补一个空白档案', () => {
    const storage = memoryStorage()
    const next = replaceDocument(storage, JSON.stringify({ _schemaVersion: 1, sets: [] }))
    expect(next.profiles.map((profile) => profile.name)).toEqual(['我'])
  })

  it('记住今日替换器械', () => {
    const device = rememberSubstitution({ subs: { p1: { '2026-12-13': { 'preset:bench-press': 'eq-28' } } } }, 'p1', '2026-12-14', 'preset:bench-press', 'eq-43')
    expect(device).toEqual({
      p1: { '2026-12-13': { 'preset:bench-press': 'eq-28' }, '2026-12-14': { 'preset:bench-press': 'eq-43' } },
    })
    expect(rememberSubstitution({}, 'p1', '2026-12-14', 'preset:leg-press', 'eq-26')).toEqual({ p1: { '2026-12-14': { 'preset:leg-press': 'eq-26' } } })
  })

  it('今日跳过只存在本机 device 里，按人按天存，可撤销', () => {
    const skipped = rememberSkip({}, 'p1', '2026-12-14', 'preset:leg-press')
    expect(skipped).toEqual({ p1: { '2026-12-14': { 'preset:leg-press': true } } })
    // 同一天再跳一个：前一个留着
    expect(rememberSkip({ skipped }, 'p1', '2026-12-14', 'preset:plank')).toEqual({ p1: { '2026-12-14': { 'preset:leg-press': true, 'preset:plank': true } } })
    // 别的日子互不影响
    expect(rememberSkip({ skipped }, 'p1', '2026-12-15', 'preset:plank')).toEqual({ p1: { '2026-12-14': { 'preset:leg-press': true }, '2026-12-15': { 'preset:plank': true } } })
    // 撤销只删这一条
    expect(clearSkip({ skipped: { p1: { '2026-12-14': { 'preset:leg-press': true, 'preset:plank': true } } } }, 'p1', '2026-12-14', 'preset:leg-press')).toEqual({ p1: { '2026-12-14': { 'preset:plank': true } } })
  })

  it('调休覆盖只存本机 device，按人按天存，可撤销', () => {
    const dayOverrides = rememberDayOverride({}, 'p1', '2026-12-16', 2)
    expect(dayOverrides).toEqual({ p1: { '2026-12-16': 2 } })
    expect(rememberDayOverride({ dayOverrides }, 'p1', '2026-12-17', 5)).toEqual({ p1: { '2026-12-16': 2, '2026-12-17': 5 } })
    expect(clearDayOverride({ dayOverrides }, 'p1', '2026-12-16')).toEqual({ p1: {} })
  })
})

describe('档案与方案', () => {
  it('新增档案统一使用通用方案', () => {
    const base = newDeviceDocument()
    const { document, profile } = addProfile(base, '何')
    expect(document.profiles).toHaveLength(2)
    const schemes = schemesOf(document, profile.id)
    expect(schemes).toHaveLength(1)
    expect(schemes[0].source).toBe('balanced')
    expect(schemes[0].active).toBe(true)
    expect(base.profiles).toHaveLength(1)
  })

  it('切换与删除方案都会刷新时间戳，方便按条同步', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-14T10:00:00.000Z'))
      const { document: added, profile } = addProfile(newDeviceDocument(), '玉')
      const { document, scheme: second } = addScheme(added, profile.id, 'blank')
      const [first] = schemesOf(document, profile.id)
      vi.setSystemTime(new Date('2026-12-14T10:00:01.000Z'))
      const switched = switchScheme(document, second.id)
      const now = switched.plans.find((plan) => plan.id === second.id)
      expect(now.active).toBe(true)
      expect(now.updatedAt).toBe('2026-12-14T10:00:01.000Z')
      expect(switched.plans.find((plan) => plan.id === first.id).active).toBe(false)

      vi.setSystemTime(new Date('2026-12-14T10:00:02.000Z'))
      const removed = removeScheme(switched, second.id)
      const left = removed.plans.find((plan) => plan.id === first.id)
      expect(left.active).toBe(true)
      expect(left.updatedAt).toBe('2026-12-14T10:00:02.000Z')
      expect(removed._tombstones[second.id]).toMatchObject({ kind: 'scheme', deleted: true })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('方案去重与唯一生效', () => {
  it('同一档案只保留一套生效，完全重复的副本只留一条并写墓碑', () => {
    const base = newDeviceDocument()
    const [first] = base.plans
    const twin = { ...first, id: 'scheme:twin', active: true, updatedAt: '2020-01-01T00:00:00.000Z' }
    const other = { ...first, id: 'scheme:other', name: '另一套', active: true, updatedAt: '2030-01-01T00:00:00.000Z' }
    const normalized = normalizeSchemes({ ...base, plans: [first, twin, other] })
    expect(normalized.plans).toHaveLength(2)
    expect(normalized.plans.filter((plan) => plan.active)).toHaveLength(1)
    expect(normalized.plans.find((plan) => plan.active).id).toBe('scheme:other')
    expect(normalized._tombstones['scheme:twin']).toMatchObject({ kind: 'scheme', deleted: true })
  })

  it('默认方案用确定性 ID，多设备各自初始化不会各建一份', () => {
    const base = newDeviceDocument()
    expect(base.plans[0].id).toBe(`scheme:default:${base.profiles[0].id}`)
  })

  it('从模板新建的同名方案自动加序号，不会被去重当成重复副本删掉', () => {
    const base = newDeviceDocument()
    const profileId = base.profiles[0].id
    const schemes = schemesOf(base, profileId)
    const first = schemes[0].name
    expect(uniqueSchemeName(schemes, first)).toBe(`${first} 2`)
    expect(uniqueSchemeName([...schemes, { name: `${first} 2` }], first)).toBe(`${first} 3`)
    expect(uniqueSchemeName(schemes, '另一套')).toBe('另一套')
    expect(uniqueSchemeName(schemes, '')).toBe('周计划')

    // 同名同内容的第二套如果真的落盘，下次启动会被去重删掉一套——加序号后就不会。
    const { document: withTwin, scheme: twin } = addScheme(base, profileId, 'balanced')
    expect(normalizeSchemes(withTwin).plans).toHaveLength(1)
    const named = { ...withTwin, plans: withTwin.plans.map((plan) => (plan.id === twin.id ? { ...plan, name: uniqueSchemeName(schemes, twin.name) } : plan)) }
    expect(normalizeSchemes(named).plans).toHaveLength(2)
  })
})

describe('存储写入失败的提示', () => {
  it('浏览器抛的 DOMException 换成一句人话，已经是中文的错误原样返回', () => {
    // 配额满时浏览器只给一个错误名，直接摆给用户没人看得懂
    expect(storageErrorText({ name: 'QuotaExceededError', message: 'QuotaExceededError' })).toBe('本机存储空间不足，这次修改没有保存，请先导出备份再清理空间')
    // 站点数据被禁用（隐私模式等）
    expect(storageErrorText({ name: 'SecurityError', message: 'The operation is insecure.' })).toBe('浏览器禁用了本机存储，这次修改没有保存，请在浏览器设置里允许本站点保存数据')
    // 已经是人话的错误原样返回，不被改写
    expect(storageErrorText(new Error('写入校验失败，请检查本机存储空间'))).toBe('写入校验失败，请检查本机存储空间')
    expect(storageErrorText(new Error('不是有效的 JSON 备份文件'))).toBe('不是有效的 JSON 备份文件')
    // 什么信息都没有时也要有一句能看懂的话
    expect(storageErrorText(null)).toBe('本机存储写入失败，这次修改没有保存')
  })
})
