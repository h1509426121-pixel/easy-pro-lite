import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { withTargetSets } from '../src/pages/WeekPlanView.jsx'
import {
  MOVEMENT_RECOMMENDATIONS,
  NO_RECOMMENDATION_TEXT,
  recommendationFor,
  recommendationText,
} from '../src/data/movementRecommendations.js'
import {
  EQUIPMENT,
  PRESETS,
  canonicalMovementId,
  equipmentAlias,
  equipmentOnlyMovements,
  isPerSide,
  isTimed,
  movementOptions,
} from '../src/core/movements.js'
import { makeSet, newDeviceDocument, withSet } from '../src/core/schema.js'
import { targetSets } from '../src/core/plans.js'

const SRC_DIR = fileURLToPath(new URL('../src', import.meta.url))
const read = (file) => readFileSync(join(SRC_DIR, file), 'utf8')

const equipmentOnly = equipmentOnlyMovements()
const ALL_IDS = [...PRESETS.map((preset) => preset.id), ...equipmentOnly.map((item) => item.id)]

describe('推荐数据覆盖全部 97 个内置力量训练动作', () => {
  it('85 个预设动作与 12 个独立器械动作都在表里，且不多不少', () => {
    expect(PRESETS).toHaveLength(85)
    expect(equipmentOnly).toHaveLength(12)
    expect(ALL_IDS).toHaveLength(97)
    expect(Object.keys(MOVEMENT_RECOMMENDATIONS).sort()).toEqual([...ALL_IDS].sort())
  })

  it('每个动作要么有完整范围，要么是 null，没有半截数据', () => {
    for (const id of ALL_IDS) {
      const entry = MOVEMENT_RECOMMENDATIONS[id]
      if (entry === null) continue
      expect(entry, id).toMatchObject({ unit: expect.stringMatching(/^(reps|seconds)$/) })
      expect(Number.isInteger(entry.repMin) && Number.isInteger(entry.repMax), id).toBe(true)
      expect(entry.repMin).toBeGreaterThan(0)
      expect(entry.repMax).toBeGreaterThanOrEqual(entry.repMin)
    }
  })

  it('有推荐值的动作数量与未设推荐的 动作对得上', () => {
    const withValue = ALL_IDS.filter((id) => MOVEMENT_RECOMMENDATIONS[id] !== null)
    expect(withValue).toHaveLength(52 + PRESETS.filter(p => p.muscles && (p.timed || p.perSide)).length)
    const none = ALL_IDS.filter((id) => MOVEMENT_RECOMMENDATIONS[id] === null)
    expect(none.sort()).toEqual(['equipment:eq-18', 'preset:core-training', ...PRESETS.filter(p => p.muscles && !p.timed && !p.perSide).map(p => p.id)].sort())
  })

  it('表里没有任何器械别名键：别名一律走 canonicalMovementId()', () => {
    for (const key of Object.keys(MOVEMENT_RECOMMENDATIONS)) {
      expect(equipmentAlias(key), key).toBe('')
      expect(canonicalMovementId(key), key).toBe(key)
    }
  })
})

describe('推荐数据的读取与展示', () => {
  it('器械别名归一化后拿到同一套推荐值', () => {
    expect(recommendationFor('equipment:eq-29')).toBe(recommendationFor('preset:bench-press'))
    expect(recommendationText('equipment:eq-29')).toBe('6–10 次')
    expect(recommendationText('equipment:eq-08')).toBe(recommendationText('preset:chest-supported-row'))
    expect(recommendationText('equipment:eq-26')).toBe(recommendationText('preset:leg-press'))
  })

  it('同一动作不会出现多套推荐值：全部别名入口返回同一对象', () => {
    for (const item of EQUIPMENT) {
      const alias = equipmentAlias(`equipment:${item.id}`)
      if (!alias) continue
      expect(recommendationFor(`equipment:${item.id}`)).toBe(recommendationFor(alias))
    }
  })

  it('计时动作显示秒数', () => {
    expect(isTimed('preset:plank')).toBe(true)
    expect(recommendationText('preset:plank')).toBe('20–45 秒')
    for (const id of ALL_IDS) {
      if (!isTimed(id)) continue
      expect(MOVEMENT_RECOMMENDATIONS[id].unit, id).toBe('seconds')
      expect(recommendationText(id), id).toContain('秒')
    }
  })

  it('单侧动作显示每侧次数，计数仍读现有 perSide 字段', () => {
    expect(recommendationText('preset:dumbbell-row')).toBe('每侧 8–12 次')
    expect(recommendationText('preset:dead-bug')).toBe('每侧 8–12 次')
    expect(recommendationText('preset:bird-dog')).toBe('每侧 8–12 次')
    for (const id of ALL_IDS) {
      if (!isPerSide(id)) continue
      expect(recommendationText(id), id).toMatch(/^每侧 /)
    }
  })

  it('没有推荐值时显示「暂无推荐次数」', () => {
    expect(recommendationFor('preset:core-training')).toBeNull()
    expect(recommendationText('preset:core-training')).toBe(NO_RECOMMENDATION_TEXT)
    expect(recommendationText('equipment:eq-18')).toBe(NO_RECOMMENDATION_TEXT)
  })

  it('自定义动作与未知 id 不套用其它动作的推荐', () => {
    expect(recommendationFor('custom:abc')).toBeNull()
    expect(recommendationText('custom:abc')).toBe(NO_RECOMMENDATION_TEXT)
    expect(recommendationFor('preset:bench-press-typo')).toBeNull()
    expect(recommendationFor('')).toBeNull()
    expect(recommendationFor(undefined)).toBeNull()
    // 不能靠原型链撞出数据
    expect(recommendationFor('constructor')).toBeNull()
    expect(recommendationFor('toString')).toBeNull()
  })

  it('动作选择器里的全部内置动作都能读到推荐或明确的「暂无」', () => {
    const options = movementOptions([])
    expect(options).toHaveLength(97)
    for (const option of options) {
      const text = recommendationText(option.id)
      expect(typeof text, option.id).toBe('string')
      expect(text.length, option.id).toBeGreaterThan(0)
    }
  })
})

describe('周计划编辑页接入', () => {
  const source = read('pages/WeekPlanView.jsx')

  it('编辑行读取真实目标或推荐次数，且不再有「目标说明」输入框', () => {
    expect(source).toContain("from '../core/planEditor.js'")
    expect(source).toContain('planEditorReps(move)')
    expect(source).not.toContain('目标说明')
  })

  it('每个动作一行三栏：左名称 + 推荐次数，中组数步进，右删除', () => {
    expect(source).not.toContain('className="plan-cols"')
    expect(source).toContain('className="plan-move"')
    expect(source).toContain('className="plan-move-info"')
    expect(source).toContain('className="sets-stepper"')
    expect(source).toContain('className="plan-recommend"')
    expect(source).toContain('className="icon-btn plan-drop"')
    // 去掉重复表头；数字旁直接展示单位。
    expect(source).not.toContain('<span>动作</span>')
    expect(source).toContain('className="sets-unit" aria-hidden="true">组</span>')
    // 组数只出现一次：步进器里一个数字框，没有第二处组数文本
    expect(source.match(/sets-input/g)).toHaveLength(1)
  })

  it('新增动作沿用现有默认组数逻辑，不写入推荐值', () => {
    const addMove = source.slice(source.indexOf('const addMove'), source.indexOf('const saveDay'))
    expect(addMove).toContain('{ id, name: label, targetSets: 3 }')
    // 新增动作不写 target 文本：推荐次数只在编辑行展示，不落进计划数据
    expect(addMove).not.toContain('target:')
  })

  it('样式：动作行三栏网格，步进器轻量且保留44px热区', () => {
    const css = read('styles.css')
    expect(css).toContain('.plan-move { display: grid; grid-template-columns: minmax(0, 1fr) 134px 44px; align-items: center; gap: 2px; }')
    expect(css).toContain('.sets-stepper { display: grid; grid-template-columns: 44px minmax(0, 1fr) 44px; align-items: center; min-height: var(--tap); background: transparent; }')
    // 圆形视觉底不缩小按钮热区。
    expect(css).toContain('.sets-stepper .step-btn::before')
    expect(css).toContain('inset: 8px; background: var(--surface-2); border-radius: 50%')
    // 动作之间仍是细分割线，没有额外的大卡片
    expect(css).toContain('.plan-moves li { padding: 10px 0; border-bottom: 1px solid var(--line); }')
  })

  it('单日编辑为标准抽屉：日期切换、紧凑摘要、独立滚动、更多设置与固定保存栏', () => {
    expect(source).toContain('label="编辑计划" className={`sheet-tall week-editor-sheet')
    expect(source).toContain('aria-label="前一天"')
    expect(source).toContain('aria-label="后一天"')
    expect(source).toContain('{listDate(week[editing.weekday])} · {DAY_NAMES[editing.weekday]}')
    expect(source).toContain('className="editor-summary editor-summary-compact"')
    expect(source).not.toContain('className="card editor-summary"')
    expect(source).toContain('个动作')
    expect(source).toContain('className="text-btn plan-add"')
    expect(source).toContain('导入 / 导出')
    expect(source).toContain('保存计划')
    expect(source).toContain('role="switch" aria-checked={Boolean(editing.day.isFreeDay)} aria-label="自由日"')
    const fields = source.slice(source.indexOf('className="editor-fields"'), source.indexOf('className="text-btn editor-exchange"'))
    expect(fields).toContain('标题')
    expect(fields).toContain('说明')
    expect(source).toContain('className="sheet-foot editor-actions"')
    const css = read('styles.css')
    expect(css).toContain('.editor-actions .btn { flex: 1; }')
  })

  it('组数步进只改组数，用户已有的目标文本与次数原样保留', () => {
    const move = { id: 'preset:bench-press', name: '平板杠铃卧推', targetSets: 3, target: '3 组 × 8–12 次（保留约 3 次余力）' }
    expect(targetSets(move)).toBe(3)
    // 步进减一：只改开头的组数，用户写的次数与备注一个字都不动
    const next = withTargetSets(move, 2)
    expect(next.target).toBe('2 组 × 8–12 次（保留约 3 次余力）')
    expect(next.targetSets).toBe(2)
    // 用户自己写的次数同样保留：推荐值不会覆盖它
    const custom = withTargetSets({ ...move, target: '3 组 × 15 次' }, 4)
    expect(custom.target).toBe('4 组 × 15 次')
  })

  it('新增动作不带目标文本时，步进只写组数、不编造次数', () => {
    const fresh = { id: 'preset:plank', name: '平板支撑', targetSets: 3 }
    expect(withTargetSets(fresh, 2)).toEqual({ targetSets: 2, target: '2 组' })
  })
})

describe('推荐次数与实际完成次数完全分开', () => {
  it('记组弹层与 schema 都不引用推荐数据', () => {
    for (const file of ['components/SetSheet.jsx', 'core/schema.js', 'core/setReference.js']) {
      expect(read(file), file).not.toContain('movementRecommendations')
    }
  })

  it('低于或高于推荐次数都按实际值保存，不警告、不改写', () => {
    const base = newDeviceDocument()
    const profileId = base.profiles[0].id
    // 卧推推荐 6–10 次：实际 5 / 8 / 12 / 16 次都原样落库
    for (const reps of [5, 8, 12, 16]) {
      const set = makeSet({ profileId, day: '2026-12-14', movementId: 'preset:bench-press', movementName: '平板杠铃卧推', equipmentId: 'eq-29', mode: 'total', weight: 40, reps })
      expect(set.reps).toBe(reps)
      expect(withSet(base, set).sets.at(-1).reps).toBe(reps)
    }
  })

  it('历史记录与推荐数据互不影响：推荐值不写进任何记录', () => {
    const base = newDeviceDocument()
    const profileId = base.profiles[0].id
    const doc = withSet(base, makeSet({ profileId, day: '2026-12-10', movementId: 'preset:leg-press', movementName: '倒蹬', equipmentId: 'eq-26', mode: 'total', weight: 60, reps: 8 }))
    const record = doc.sets.at(-1)
    expect(Object.keys(record).sort()).toEqual(['createdAt', 'day', 'equipmentId', 'id', 'mode', 'movementId', 'movementName', 'note', 'perSide', 'profileId', 'reps', 'updatedAt', 'weight'])
    expect(Number.isFinite(Date.parse(record.createdAt))).toBe(true)
    expect(record.reps).toBe(8)
  })
})
