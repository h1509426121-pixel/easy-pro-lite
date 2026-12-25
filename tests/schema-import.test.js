import { legacyFixture } from './fixtures/legacy-schema-one.js'
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  defaultTemplateKeyForName,
  exportBackup,
  importBackup,
  newDeviceDocument,
  parseBackup,
  summarize,
  validateDocument,
} from '../src/core/schema.js'

const REAL_BACKUP = new URL('../ref-assets/training-schema1-2026-12-14.json', import.meta.url)
const hasRealBackup = existsSync(REAL_BACKUP)

const loadReal = () => JSON.parse(readFileSync(REAL_BACKUP, 'utf8'))

describe('schema-1 校验', () => {
  it('拒绝非对象、非数组字段与其它版本', () => {
    expect(validateDocument(null)).not.toBe('')
    expect(validateDocument([])).not.toBe('')
    expect(validateDocument({ _schemaVersion: 2, sets: [] })).not.toBe('')
    expect(validateDocument({ sets: {} })).not.toBe('')
    expect(validateDocument({ sets: [], _tombstones: [] })).not.toBe('')
    expect(validateDocument({ sets: [] })).toBe('')
    expect(validateDocument({ _schemaVersion: 1 })).toBe('')
  })

  it('解析失败时抛错而不是半导入', () => {
    expect(() => parseBackup('不是 JSON')).toThrow()
    expect(() => parseBackup('')).toThrow()
    expect(() => parseBackup(JSON.stringify({ _schemaVersion: 1, sets: 'x' }))).toThrow()
  })

  it('缺省数组补为空数组，未知顶层键不进入文档', () => {
    const doc = parseBackup(JSON.stringify({ _schemaVersion: 1, _syncOutbox: { a: 1 }, sets: [] }))
    expect(doc.sports).toEqual([])
    expect(doc.correctionBackups).toEqual([])
    expect(doc._syncOutbox).toBeUndefined()
  })
})

describe('默认方案', () => {
  it('不同姓名均选通用模板', () => {
    expect(defaultTemplateKeyForName('何')).toBe('balanced')
    expect(defaultTemplateKeyForName('玉')).toBe('balanced')
    expect(defaultTemplateKeyForName('小明')).toBe('balanced')
    expect(defaultTemplateKeyForName('')).toBe('balanced')
  })

  it('新设备只有空白档案「我」和一套通用周计划', () => {
    const doc = newDeviceDocument()
    expect(doc.profiles).toHaveLength(1)
    expect(doc.profiles[0].name).toBe('我')
    expect(doc.sets).toEqual([])
    expect(doc.movements).toEqual([])
    expect(doc.sports).toEqual([])
    expect(doc.bodyStats).toEqual([])
    expect(doc.plans).toHaveLength(1)
    expect(doc.plans[0].source).toBe('balanced')
    expect(doc.plans[0].active).toBe(true)
  })

  it('导入后每个档案有且只有一套当前方案', () => {
    const text = JSON.stringify({
      _schemaVersion: 1,
      profiles: [{ id: 'p1', name: '何' }, { id: 'p2', name: '玉' }, { id: 'p3', name: '朋友' }],
      sets: [],
    })
    const doc = importBackup(text)
    const schemes = doc.plans.filter((p) => p.entryType === 'planScheme')
    expect(schemes).toHaveLength(3)
    expect(schemes.map((s) => s.source).sort()).toEqual(['balanced', 'balanced', 'balanced'])
    for (const id of ['p1', 'p2', 'p3']) {
      expect(schemes.filter((s) => s.profileId === id && s.active)).toHaveLength(1)
    }
  })
})

describe.skipIf(!hasRealBackup)('真实备份验收（training-schema1-2026-12-14.json）', () => {
  const original = hasRealBackup ? loadReal() : null
  const doc = hasRealBackup ? importBackup(JSON.stringify(original)) : null

  it('组数与归属一条不丢', () => {
    expect(doc.sets).toHaveLength(335)
    const he = doc.profiles.find((p) => p.name === '何')
    const yu = doc.profiles.find((p) => p.name === '玉')
    expect(doc.sets.filter((s) => s.profileId === he.id)).toHaveLength(170)
    expect(doc.sets.filter((s) => s.profileId === yu.id)).toHaveLength(165)
    expect(doc.movements).toHaveLength(2)
    expect(doc.movements.every((m) => m.id.startsWith('custom:'))).toBe(true)
  })

  it('8 个数组逐对象原样保留（不排序、不补默认值、不改 updatedAt）', () => {
    for (const field of ['profiles', 'movements', 'sets', 'activities', 'sports', 'bodyStats', 'correctionBackups']) {
      expect(JSON.stringify(doc[field])).toBe(JSON.stringify(original[field]))
    }
    expect(doc.sets.filter((s) => s.weight === null)).toHaveLength(26)
    expect(doc.sets.filter((s) => s.reps === null)).toHaveLength(15)
    expect(doc.sets.filter((s) => s.updatedAt === s.id)).toHaveLength(196)
    expect(doc.sets.filter((s) => !Object.prototype.hasOwnProperty.call(s, 'note'))).toHaveLength(188)
    expect(Object.prototype.hasOwnProperty.call(doc.sets[8], 'note')).toBe(false)
  })

  it('导出再导入仍然一致', () => {
    const again = importBackup(exportBackup(doc))
    expect(JSON.stringify(again.sets)).toBe(JSON.stringify(original.sets))
    expect(JSON.stringify(again.profiles)).toBe(JSON.stringify(original.profiles))
    expect(again.plans).toHaveLength(2)
  })

  it('导入摘要与实际一致', () => {
    const summary = summarize(doc)
    expect(summary.sets).toBe(335)
    expect(summary.profiles.map((p) => `${p.name}:${p.sets}`).sort()).toEqual(['何:170', '玉:165'])
    expect(summary.profiles.every((p) => p.days === 10)).toBe(true)
  })
})

describe('合成旧备份兼容（CI 始终执行）', () => {
  const raw = legacyFixture()
  const doc = importBackup(JSON.stringify(raw))

  it('归属、旧动作引用及自定义动作不丢失', () => {
    expect(doc.sets.filter(s => s.profileId === 'a').map(s => s.id)).toEqual(['z', 'a', 'earlier', 'side'])
    expect(doc.sets.filter(s => s.profileId === 'b').map(s => s.id)).toEqual(['x', 'unweighted'])
    expect(doc.movements.map(m => m.id)).toEqual(['custom:hold'])
  })

  it('保留全部原始字段、顺序、null、缺失属性和不透明时间戳', () => {
    expect(doc).toStrictEqual(raw)
    expect(doc.sets[0]).not.toHaveProperty('note')
    expect(doc.sets[2].note).toBe('')
    expect(doc.sets[3].reps).toBeNull()
    expect(doc.sets[4].weight).toBeNull()
    expect(doc.sets[0].updatedAt).toBe('z')
  })

  it('二次导入保留八个数组及墓碑', () => {
    expect(importBackup(exportBackup(doc))).toStrictEqual(raw)
  })

  it('摘要按档案、独立训练日统计而非按记录数计天', () => {
    expect(summarize(doc)).toEqual({
      sets: 6, movements: 1, plans: 2, sports: 1, bodyStats: 1,
      profiles: [
        { id: 'a', name: '测甲', sets: 4, days: 2, sports: 0, bodyStats: 0 },
        { id: 'b', name: '测乙', sets: 2, days: 1, sports: 1, bodyStats: 1 },
      ],
    })
  })
})
