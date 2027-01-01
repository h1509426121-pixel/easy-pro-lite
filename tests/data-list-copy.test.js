import { describe, it, expect } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import GrowthList from '../src/components/GrowthList.jsx'
import { movementListLabels, movementContextText } from '../src/components/recordPresentation.js'

const set = (id, movementId, equipmentId, mode='total', extra={}) => ({
  id, movementId, equipmentId, mode, day: '2026-12-31', weight: 12.5, reps: 12,
  recordSource: 'live', ...extra,
})
describe('数据列表按需区分，详细信息仍在详情', () => {
  it('唯一动作或同器械重复记录无副标题，详情仍有位置和口径', () => {
    const a = set('a','preset:cable-lateral-raise','eq-03d')
    expect(movementListLabels([a,{...a,id:'b'}],[])).toEqual([
      {name:'绳索侧平举',context:''},{name:'绳索侧平举',context:''}
    ])
    expect(movementContextText(a,{source:true})).toContain('地图上方中间')
    expect(movementContextText(a,{source:true})).toContain('现场记录')
  })
  it('同名不同器械保留最少区分，不合并，不展示方位或来源', () => {
    const rows = [set('a','preset:machine-chest-press','eq-17'),set('b','preset:machine-chest-press','eq-35','plates')]
    const labels = movementListLabels(rows,[])
    expect(labels.map(x=>x.name)).toEqual(['坐姿器械推胸','坐姿器械推胸'])
    expect(labels.map(x=>x.context)).toEqual(['坐姿推胸机','挂片上斜推胸机'])
    expect(JSON.stringify(labels)).not.toMatch(/地图|现场记录/)
  })
  it('同一器械不同计重方式、每侧次数和未标器械仍能区别', () => {
    const rows=[set('a','preset:cable-lateral-raise','eq-03d'),set('b','preset:cable-lateral-raise','eq-03d','total',{perSide:true}),set('c','preset:cable-lateral-raise','eq-03d','plates'),set('d','preset:cable-lateral-raise','')]
    const labels=movementListLabels(rows,[])
    expect(new Set(labels.map(x=>x.context)).size).toBe(4)
    expect(labels[3].context).toBe('未标器械')
    expect(labels[1].context).toContain('每侧次数')
  })
  it('近期进步仅保留日期、动作和增长数值；完整趋势仍是同一记录', () => {
    const a=set('a','preset:cable-lateral-raise','eq-03d')
    const html=renderToStaticMarkup(h(GrowthList,{entries:[{set:a,type:'reps',delta:7,unit:' 次'}],today:'2027-01-01',movements:[]}))
    expect(html).toContain('12月31日')
    expect(html).toContain('+7')
    expect(html).not.toMatch(/龙门架|地图|总重|现场记录/)
  })
})
