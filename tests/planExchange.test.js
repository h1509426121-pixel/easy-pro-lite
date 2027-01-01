import { describe, expect, it } from 'vitest'

import { movementOptions } from '../src/core/movements.js'
import { buildImport, buildPlanPrompt, extractJson, matchMovement, normalizeTarget, parsePlanText, weekdayOf } from '../src/core/planExchange.js'
import { newDeviceDocument } from '../src/core/schema.js'

const doc = newDeviceDocument()
const options = movementOptions(doc.movements)
const profileId = doc.profiles[0].id

describe('AI 计划模板导出', () => {
  it('模板要求只输出 JSON，并附当前方案参考与全部可用动作清单', () => {
    const week = buildPlanPrompt({ document: doc, mode: 'week', weekday: 1, scheme: doc.plans[0] })
    expect(week).toContain('只输出一段 JSON')
    expect(week).toContain('可用动作清单')
    expect(week).toContain('平板杠铃卧推')
    expect(week).toContain('"days"')

    const day = buildPlanPrompt({ document: doc, mode: 'day', weekday: 2, scheme: doc.plans[0] })
    expect(day).toContain('周二')
    expect(day).not.toContain('"days"')
  })
})

describe('AI 计划粘贴解析', () => {
  it('剥掉寒暄与 ```json 代码块', () => {
    expect(extractJson('好的，这是你的计划：\n```json\n{"a":1}\n```\n希望对你有帮助')).toEqual({ a: 1 })
    expect(extractJson('{"a":2}')).toEqual({ a: 2 })
    expect(extractJson('完全没有 JSON')).toBeNull()
  })

  it('星期几的写法都认', () => {
    expect(weekdayOf('周一')).toBe(1)
    expect(weekdayOf('3')).toBe(3)
    expect(weekdayOf('星期日')).toBe(7)
    expect(weekdayOf('随便')).toBe(0)
  })

  it('动作三层匹配：精确 → 去空格去括号宽松 → 包含 → 未知', () => {
    expect(matchMovement('平板杠铃卧推', options).id).toBe('preset:bench-press')
    expect(matchMovement(' 平板杠铃卧推 ', options).id).toBe('preset:bench-press')
    expect(matchMovement('平板杠铃卧推（杠铃）', options).id).toBe('preset:bench-press')
    // 简称：落到库里现成的卧推类动作上（历史曲线与定位不断）
    const loose = matchMovement('杠铃卧推', options)
    expect(loose).not.toBeNull()
    expect(loose.name).toContain('卧推')
    // 库里确实没有的：留给调用方新建自定义动作
    expect(matchMovement('农夫行走', options)?.id).toBe('preset:farmers-walk')
    expect(matchMovement('自定绕场负重走', options)).toBeNull()
  })

  it('组数收口到 1–99，没写组数按 3 组补', () => {
    expect(normalizeTarget('3 组 × 10–12 次')).toEqual({ target: '3 组 × 10–12 次', targetSets: 3 })
    expect(normalizeTarget('10–12 次')).toEqual({ target: '3 组 × 10–12 次', targetSets: 3 })
    expect(normalizeTarget('120 组 × 10 次').targetSets).toBe(99)
    expect(normalizeTarget('')).toEqual({ target: '3 组', targetSets: 3 })
  })

  it('整周方案：识别出对应天，库里没有的动作记进 newMoves 不阻塞', () => {
    const text = `好的：\n\`\`\`json\n${JSON.stringify({ name: '我的新计划', days: { 1: { title: '推', isFreeDay: false, moves: [{ name: '平板杠铃卧推', target: '4 组 × 8 次' }, { name: '自定绕场负重走', target: '3 组 × 30 米' }] }, 3: { title: '休', isFreeDay: true, moves: [] } } })}\n\`\`\``
    const parsed = parsePlanText(text, { existingMovements: options, weekday: 1 })
    expect(parsed.mode).toBe('week')
    expect(parsed.name).toBe('我的新计划')
    expect(Object.keys(parsed.days)).toEqual(['1', '3'])
    expect(parsed.days[1].moves[0].id).toBe('preset:bench-press')
    expect(parsed.days[1].moves[0].targetSets).toBe(4)
    expect(parsed.matchedCount).toBe(1)
    expect(parsed.newMoves.map((move) => move.name)).toEqual(['自定绕场负重走'])
    expect(parsed.days[3].isFreeDay).toBe(true)
  })

  it('单日计划：只解析出传入 weekday 的那一天', () => {
    const parsed = parsePlanText('{"title":"今天","isFreeDay":false,"moves":[{"name":"高位下拉","target":"3 组 × 12 次"}]}', { existingMovements: options, weekday: 2 })
    expect(parsed.mode).toBe('day')
    expect(parsed.weekday).toBe(2)
    expect(Object.keys(parsed.days)).toEqual(['2'])
    expect(parsed.days[2].moves[0].id).toBe('preset:lat-pulldown')
  })

  it('没有 JSON 或没有 days / moves 时给出可读错误', () => {
    expect(parsePlanText('今天练胸').error).toContain('没有识别到计划')
    expect(parsePlanText('{"foo":1}').error).toContain('请粘贴完整的周计划或单日计划')
  })
})

describe('导入落库', () => {
  it('整周：新建 custom 动作 + 新方案（未激活），旧方案原样保留', () => {
    const parsed = parsePlanText('{"name":"AI 周计划","days":{"1":{"title":"推","isFreeDay":false,"moves":[{"name":"自定绕场负重走","target":"3 组 × 30 米"}]}}}', { existingMovements: options, weekday: 1 })
    const result = buildImport({ document: doc, profileId, parsed })
    expect(result.created).toHaveLength(1)
    expect(result.created[0].id.startsWith('custom:')).toBe(true)
    expect(result.document.movements.some((movement) => movement.id === result.created[0].id)).toBe(true)
    expect(result.scheme.active).toBe(false)
    expect(result.scheme.days[1].moves[0].id).toBe(result.created[0].id)
    expect(result.document.plans).toHaveLength(doc.plans.length + 1)
  })

  it('单日：只返回那一天，不碰方案表（整周与单日导入互不干扰）', () => {
    const parsed = parsePlanText('{"title":"今天","isFreeDay":false,"moves":[{"name":"自定绕场负重走","target":"3 组 × 30 米"}]}', { existingMovements: options, weekday: 2 })
    const result = buildImport({ document: doc, profileId, parsed })
    expect(result.scheme).toBeNull()
    expect(Object.keys(result.days)).toEqual(['2'])
    expect(result.document.plans).toHaveLength(doc.plans.length)
    expect(result.created).toHaveLength(1)
  })
})
