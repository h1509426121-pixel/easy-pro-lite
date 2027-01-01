import { expect, it } from 'vitest'
import { parsePlanText, parseUnifiedPlan } from '../src/core/planExchange.js'

it('方案导入组数不一致时显示实际冲突位置与数值，不显示内部字段', () => {
  const text = JSON.stringify({days:{1:{moves:[{name:'合成动作',target:'3 组 × 8 次',targetSets:4}]}}})
  const result = parseUnifiedPlan(text)
  expect(result.error).toBe('周一「合成动作」的组数不一致（3 组和 4 组），请统一后再预览')
  expect(result.days).toBeUndefined()
  // Non-strict legacy callers retain original calculation semantics.
  expect(parsePlanText(text).days[1].moves[0].targetSets).toBe(4)
})

it('不完整计划只提示用户补充完整计划，格式验证依旧生效', () => {
  expect(parseUnifiedPlan('{"foo":1}').error).toBe('请粘贴完整的周计划或单日计划')
  expect(parseUnifiedPlan('{"days":{"1":{}}}').error).toBe('周一计划格式不正确，请核对动作和休息日设置')
})
