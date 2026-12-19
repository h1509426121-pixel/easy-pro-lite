import { describe, it, expect } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { movementOptions, equipmentMoves } from '../src/core/movements.js'
import { recentMovementItems, movementPickerOptions, markPlannedItems } from '../src/components/movementPicker.js'
import PickerSheet, { createCandidate } from '../src/components/PickerSheet.jsx'
import { replacementChoice, equipmentSupports, filterEquipment } from '../src/core/equipment.js'
import { chartCoordinates, nearestChartPoint } from '../src/components/LineChart.jsx'
import { nextIncompleteMove } from '../src/pages/TodayView.jsx'
const items = movementPickerOptions(movementOptions([])).items
const set = (movementId, day, profileId = 'me') => ({ movementId, day, profileId })
describe('场景感知选择器', () => {
  it('近期最多四项，只看当前人和选择日期之前，原动作库不丢失', () => {
    const rows = [set('preset:bench-press','2026-12-16','other'),set('preset:leg-press','2026-12-11'),set('preset:hammer-curl','2026-12-15'),set('preset:lat-pulldown','2026-12-12'),set('preset:leg-press','2026-12-13')]
    const result = recentMovementItems(items,rows,'me','2026-12-14')
    expect(result.slice(0,2).map(i=>i.value)).toEqual(['preset:leg-press','preset:lat-pulldown'])
    expect(result.filter(i=>i.badge).length).toBe(2)
    expect(result.length).toBe(items.length)
    expect(new Set(result.map(i=>i.value)).size).toBe(items.length)
  })
  it('同义词防重命名、器械搜索关键词不冒充动作名', () => {
    expect(createCandidate('腿举',items)).toBe('')
    expect(createCandidate('我的独立动作',items)).toBe('我的独立动作')
    expect(filterEquipment({ query:'腿举', bodyFilter:true }).some(i=>equipmentMoves(i.id).includes('preset:leg-press'))).toBe(true)
  })
  it('已添加的动作保留可见但禁用，选择器不隐藏既有选项', () => {
    const result = markPlannedItems(items,[{id:'preset:leg-press'}])
    expect(result.find(i=>i.value==='preset:leg-press')).toMatchObject({disabled:true,badge:'已添加'})
    const html=renderToStaticMarkup(h(PickerSheet,{options:result,title:'添加动作',onPick(){},onClose(){}}))
    expect(html).toContain('disabled=""')
    expect(html).toContain('已添加')
    expect(result.length).toBe(items.length)
  })
})
describe('替代路径不污染动作身份', () => {
  it('相同动作和替代动作分开，明确不允许对不兼容器械使用原动作', () => {
    expect(replacementChoice('eq-29','preset:bench-press')).toEqual({equipmentId:'eq-29',movementId:'preset:bench-press',sameMove:true})
    expect(replacementChoice('eq-26','preset:bench-press','preset:bench-press')).toBeNull()
    expect(replacementChoice('eq-26','preset:bench-press')).toEqual({equipmentId:'eq-26',movementId:'preset:leg-press',sameMove:false})
    expect(replacementChoice('missing','preset:bench-press')).toBeNull()
    expect(equipmentSupports('eq-26','preset:bench-press')).toBe(false)
  })
})
describe('训练定位与时间轴', () => {
  it('优先最近开始尚未完成的动作，其次未开始，不改变原顺序', () => {
    const a={move:{id:'a'},target:3,done:0,rows:[]}
    const b={move:{id:'b'},target:3,done:1,rows:[{id:'b1',createdAt:'2026-12-14T09:00:00Z'}]}
    const c={move:{id:'c'},target:3,done:1,rows:[{id:'c1',createdAt:'2026-12-14T10:00:00Z'}]}
    expect(nextIncompleteMove([a,b,c])).toBe(c)
    expect(nextIncompleteMove([a])).toBe(a)
    expect(nextIncompleteMove([{...a,done:3}])).toBeNull()
  })
  it('日历间隔真实、接近实际坐标取点、同日期可区分高度', () => {
    const xs=chartCoordinates([{day:'2026-12-01'},{day:'2026-12-02'},{day:'2026-12-20'}])
    expect((xs[1]-xs[0])/(xs[2]-xs[0])).toBeCloseTo(1/19)
    expect(nearestChartPoint(xs[1],xs)).toBe(1)
    expect(nearestChartPoint(36,[36,36,308],80,[30,80,50])).toBe(1)
    expect(nearestChartPoint(1,[])).toBe(-1)
  })
})
