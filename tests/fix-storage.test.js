import { describe, expect, it } from 'vitest'

import { emptyDocument, newDeviceDocument, normalizeSchemes, parseBackup } from '../src/core/schema.js'
import { BACKUP_KEY, CORRUPT_KEY, STORE_KEY } from '../src/core/store.js'
import { openSession, replaceDocument } from '../src/state/session.js'

function memory(entries = {}) {
  const map = new Map(Object.entries(entries))
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value) },
    removeItem: key => { map.delete(key) },
  }
}
function denyWrites(storage, key) {
  const write = storage.setItem
  storage.setItem = (k, v) => { if (k === key) throw new Error('QuotaExceededError'); write(k, v) }
}

describe('本机数据恢复与全量导入', () => {
  const old = newDeviceDocument()
  old.sets.push({ id: 'set:saved', profileId: old.profiles[0].id, weight: null })
  const saved = JSON.stringify(old)
  it.each([null, '{}', '{"profiles":[]}'])('缺失或不完整主键 %s 优先恢复健康完整快照', primary => {
    const s = memory({ [BACKUP_KEY]: saved, ...(primary === null ? {} : { [STORE_KEY]: primary }) })
    const session = openSession(s)
    expect(session.document).toEqual(old)
    expect(session.warning).toContain('回退')
    expect(s.getItem(STORE_KEY)).toBe(saved)
    if (primary !== null) expect(s.getItem(CORRUPT_KEY)).toBe(primary)
  })
  it('仅剩旧版部分字段时，保留实际记录并补齐集合', () => {
    const rows = [{ id: 'w1', weight: null, edit: { version: 0 } }]
    const s = memory({ [STORE_KEY]: JSON.stringify({ _schemaVersion: 1, profiles: old.profiles, sets: rows }) })
    expect(openSession(s).document).toMatchObject({ profiles: old.profiles, sets: rows, sports: [], plans: [] })
    expect(JSON.parse(s.getItem(STORE_KEY)).sets).toEqual(rows)
  })
  it('启动写快照空间不足仍可读健康主键并有明确警告', () => {
    const s = memory({ [STORE_KEY]: saved, [BACKUP_KEY]: 'previous' })
    denyWrites(s, BACKUP_KEY)
    const result = openSession(s)
    expect(result.document).toEqual(old)
    expect(result.warning).toContain('快照')
    expect(s.getItem(BACKUP_KEY)).toBe('previous')
    expect(s.getItem(STORE_KEY)).toBe(saved)
  })
  it('无法另存无效数据时不自动覆盖仅有的原始数据', () => {
    const s = memory({ [STORE_KEY]: 'broken' })
    denyWrites(s, CORRUPT_KEY)
    expect(openSession(s).warning).toContain('未')
    expect(s.getItem(STORE_KEY)).toBe('broken')
    expect(s.getItem(BACKUP_KEY)).toBeNull()
  })
  it('主键写回失败仍可读原有快照，且不轮换它', () => {
    const s = memory({ [BACKUP_KEY]: saved })
    denyWrites(s, STORE_KEY)
    const session = openSession(s)
    expect(session.document).toEqual(old)
    expect(session.warning).toContain('未')
    expect(s.getItem(BACKUP_KEY)).toBe(saved)
  })
  it.each([{}, {name:'增肌', days:{1:{moves:[]}}}, {title:'腿日', moves:[]}, {_schemaVersion:1}])('不把外观相似的 JSON %j 当全量备份', payload => {
    const text = JSON.stringify(payload)
    const s = memory({ [STORE_KEY]: saved, [BACKUP_KEY]: saved })
    expect(() => parseBackup(text)).toThrow()
    expect(() => replaceDocument(s, text)).toThrow()
    expect(s.getItem(STORE_KEY)).toBe(saved)
    expect(s.getItem(BACKUP_KEY)).toBe(saved)
  })
  it('导入写快照失败时，两个键均保持原值', () => {
    const previousBackup = JSON.stringify(emptyDocument())
    const s = memory({ [STORE_KEY]: saved, [BACKUP_KEY]: previousBackup })
    denyWrites(s, BACKUP_KEY)
    expect(() => replaceDocument(s, JSON.stringify(newDeviceDocument()))).toThrow()
    expect(s.getItem(STORE_KEY)).toBe(saved)
    expect(s.getItem(BACKUP_KEY)).toBe(previousBackup)
  })
  it('快照回读发现静默截断也回滚两键', () => {
    const s = memory({ [STORE_KEY]: saved, [BACKUP_KEY]: saved })
    const write = s.setItem
    let truncate = true
    s.setItem = (k,v) => {
      if (k === BACKUP_KEY && truncate) { truncate = false; write(k, v.slice(0,4)) } else write(k, v)
    }
    expect(() => replaceDocument(s, JSON.stringify(newDeviceDocument()))).toThrow()
    expect(s.getItem(STORE_KEY)).toBe(saved)
    expect(s.getItem(BACKUP_KEY)).toBe(saved)
  })
  it('同一档案内相同方案 ID 重复：留一条，不为该 ID 生成墓碑', () => {
    const a = old.plans[0]
    const b = { ...a, active: false }
    const next = normalizeSchemes({ ...old, plans: [a,b] })
    expect(next.plans).toEqual([a])
    expect(next._tombstones[a.id]).toBeUndefined()
  })
})

it('规范化也支持同一方案对象被两次引用的内存数据', () => {
  const doc = newDeviceDocument()
  const a = doc.plans[0]
  const next = normalizeSchemes({ ...doc, plans: [a, a] })
  expect(next.plans).toEqual([a])
  expect(next._tombstones[a.id]).toBeUndefined()
})
