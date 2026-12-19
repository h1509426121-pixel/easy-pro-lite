import { it, expect } from 'vitest'
import { movementOptions } from '../src/core/movements.js'
import { planTitle, historyTitle, movementGroup } from '../src/core/trainingTitle.js'
import { TEMPLATES } from '../src/data/planTemplates.js'
import { parsePlanText } from '../src/core/planExchange.js'

it('检查全部内置动作与模板', () => {
  expect(movementOptions().filter(m => movementGroup(m) === '未知')).toEqual([])
  for (const template of Object.values(TEMPLATES)) {
    for (const day of Object.values(template.days)) expect(planTitle(day)).toMatch(/^[一-龥]{3,5}$/)
  }
})
it.each([
  ['臀腿训练','倒蹬 坐姿腿弯举 器械臀桥 提踵 平板支撑'],
  ['背部训练','高位下拉 农夫行走'],
  ['上肢训练','平板杠铃卧推 坐姿绳索划船 绳索侧平举 反向飞鸟 哑铃锤式弯举'],
  ['核心训练','死虫式 平板支撑 鸟狗式'],
  ['全身训练','深蹲 卧推 划船'],
  ['力量训练','未知动作'],
  ['有氧训练','跑步 骑行'],
])('%s %s', (title, list) => {
  const moves = list.split(' ').map(name => ({ name, targetSets:3 }))
  expect(planTitle({moves})).toBe(title)
  expect(planTitle({moves:moves.reverse()})).toBe(title)
})
it('旧标题只读，手动优先，自由日可恢复', () => {
  const day = Object.freeze({title:'哈哈哈',moves:[{name:'卧推',targetSets:6},{name:'弯举',targetSets:1}]})
  expect(planTitle(day)).toBe('胸部训练')
  expect(planTitle({...day,manualTitle:'轻松练'})).toBe('轻松练')
  expect(planTitle({...day,manualTitle:'轻松练',isFreeDay:true})).toBe('自由日')
  expect(planTitle({...day,manualTitle:'太长的自定义标题'})).toBe('胸部训练')
  expect(planTitle({moves:[null]})).toBe('待安排')
  expect(planTitle()).toBe('待安排')
})
it('导入预览不合并不同空 ID，历史按实际组数', () => {
  const parsed = parsePlanText('{"moves":["卧推","划船"]}')
  expect(planTitle(parsed.days[1])).toBe('胸背训练')
  expect(historyTitle({sets:[],sports:[{sportName:'瑜伽'}]})).toBe('瑜伽训练')
  expect(historyTitle({sets:[{movementId:'preset:chest-supported-row'}],sports:[]})).toBe('背部训练')
})
