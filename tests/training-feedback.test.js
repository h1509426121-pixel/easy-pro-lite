import { describe, expect, it, vi } from 'vitest'
import { alignedGain, createTrainingFeedback, feedbackForRows, trainingHaptic } from '../src/core/trainingFeedback.js'
import { newDeviceDocument, withSet } from '../src/core/schema.js'
import { saveSchemeDay } from '../src/core/plans.js'

const day = '2026-12-14'
const movementId = 'preset:bench-press'
const sample = (extra = {}) => ({ id: 'new', profileId: 'p', day, movementId, equipmentId: 'eq-29', mode: 'plates', perSide: false, weight: 22.5, reps: 10, ...extra })
const previous = (extra = {}) => sample({ id: 'old', day: '2026-12-07', weight: 20, ...extra })
const reference = (old, exact = true) => ({ aligned: old, exact })
function setup(extra = {}, previousExtra = {}, moves) {
  let document = newDeviceDocument()
  const profileId = document.profiles[0].id
  const set = sample({ profileId, ...extra })
  const old = previous({ profileId, ...previousExtra })
  document = withSet(document, old)
  document = saveSchemeDay(document, document.plans[0].id, 1, { title: '测试', isFreeDay: false, moves: moves || [{ id: movementId, name: '卧推', targetSets: 1 }] })
  const next = withSet(document, set)
  return { document, next, device: {}, set, reference: reference(old), today: day }
}

describe('本机新记组即时反馈', () => {
  it('真实同条件 PR、动作完成与今日完成只在新组保存时触发', () => {
    const ctx = setup()
    expect(createTrainingFeedback(ctx)).toMatchObject({ kind: 'record', label: '新纪录 +2.5 kg/侧', actionComplete: true, dayComplete: true })
    expect(createTrainingFeedback({ ...ctx, document: ctx.next })).toBeNull()
    expect(createTrainingFeedback({ ...ctx, next: ctx.document })).toBeNull()
  })
  it('普通组不产生文字、完成后加练不再次触发完成', () => {
    const ctx = setup({ weight: 20 })
    expect(createTrainingFeedback(ctx)).toMatchObject({ kind: 'normal', label: '', dayComplete: true })
    const set = { ...ctx.set, id: 'extra' }
    const event = createTrainingFeedback({ ...ctx, document: ctx.next, next: withSet(ctx.next, set), set })
    expect(event).toMatchObject({ kind: 'normal', actionComplete: false, dayComplete: false })
  })
  it('超越上次但未打破更早纪录时，只显示普通差值', () => {
    const ctx = setup({ weight: 20, reps: 12 })
    ctx.document = withSet(ctx.document, { ...ctx.set, id: 'best', day: '2026-11-30', reps: 14 })
    ctx.next = withSet(ctx.document, ctx.set)
    expect(createTrainingFeedback(ctx)).toMatchObject({ kind: 'gain', label: '+2 次' })
  })
  it('历史补录、第一条基线、未保存组不庆祝', () => {
    const ctx = setup()
    expect(createTrainingFeedback({ ...ctx, today: '2026-12-15' })).toBeNull()
    const document = { ...ctx.document, sets: [] }
    expect(createTrainingFeedback({ ...ctx, document, next: withSet(document, ctx.set), reference: null })).toMatchObject({ kind: 'normal', label: '' })
  })
  it('不同器械、训练人、计重方式、单双侧均不得误报', () => {
    for (const changed of [{ equipmentId: 'eq-28' }, { mode: 'total' }, { perSide: true }]) {
      const ctx = setup(changed)
      expect(createTrainingFeedback(ctx)).toMatchObject({ kind: 'normal', label: '' })
    }
    expect(alignedGain(sample(), reference(previous({ profileId: 'other' })))).toBe('')
  })
  it('持平、无严格对齐、估计值、重量换次数取舍都不显示虚假进步', () => {
    expect(alignedGain(sample({ weight: 20 }), reference(previous()))).toBe('')
    expect(alignedGain(sample(), reference(previous(), false))).toBe('')
    expect(alignedGain(sample({ note: '估计' }), reference(previous()))).toBe('')
    expect(alignedGain(sample({ reps: 8 }), reference(previous()))).toBe('')
    expect(alignedGain(sample({ weight: 20, reps: 12 }), reference(previous()))).toBe('+2 次')
  })
  it('助力减少才算进步，单侧与时长单位正确', () => {
    expect(alignedGain(sample({ mode: 'assisted', weight: 15 }), reference(previous({ mode: 'assisted' })))).toBe('−5 kg')
    expect(alignedGain(sample({ mode: 'assisted', weight: 25 }), reference(previous({ mode: 'assisted' })))).toBe('')
    expect(alignedGain(sample({ perSide: true, weight: 20, reps: 12 }), reference(previous({ perSide: true })))).toBe('+2 次/侧')
    const timed = { movementId: 'preset:plank', mode: 'body', equipmentId: '', weight: null }
    expect(alignedGain(sample({ ...timed, reps: 40 }), reference(previous({ ...timed, reps: 30 })))).toBe('+10 秒')
  })
  it('跳过的动作不庆祝完成；其他动作未完成时不误判通关', () => {
    const ctx = setup()
    const skipped = { [ctx.set.profileId]: { [day]: { [movementId]: true } } }
    expect(createTrainingFeedback({ ...ctx, device: { skipped } })).toMatchObject({ rowVisible: false, actionComplete: false, dayComplete: false })
    const more = setup({}, {}, [{ id: movementId, targetSets: 1 }, { id: 'preset:leg-press', targetSets: 3 }])
    expect(createTrainingFeedback(more)).toMatchObject({ actionComplete: true, dayComplete: false })
  })
  it('反馈只在正确训练人、日期和记录行显示', () => {
    const ctx = setup()
    const event = createTrainingFeedback(ctx)
    expect(feedbackForRows(event, [ctx.set], ctx.set)).toBe(event)
    expect(feedbackForRows(event, [ctx.set], { ...ctx.set, profileId: 'other' })).toBeNull()
    expect(feedbackForRows(event, [ctx.set], { ...ctx.set, day: '2026-12-15' })).toBeNull()
    expect(feedbackForRows(event, [], ctx.set)).toBeNull()
  })
  it('震动按事件分级，系统减少动态效果或设备不支持时静默降级', () => {
    const vibrate = vi.fn()
    const env = { navigator: { vibrate } }
    trainingHaptic({ kind: 'normal' }, env)
    trainingHaptic({ kind: 'normal', actionComplete: true }, env)
    trainingHaptic({ kind: 'record' }, env)
    expect(vibrate.mock.calls.map(([pattern]) => pattern)).toEqual([12, 25, [18, 35, 18]])
    trainingHaptic({ kind: 'record' }, { ...env, matchMedia: () => ({ matches: true }) })
    expect(vibrate).toHaveBeenCalledTimes(3)
    expect(() => trainingHaptic({ kind: 'record' }, {})).not.toThrow()
    expect(() => trainingHaptic({ kind: 'record' }, { navigator: { vibrate: () => { throw Error('unsupported') } } })).not.toThrow()
  })
})
