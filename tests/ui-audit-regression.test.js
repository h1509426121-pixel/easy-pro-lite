import { describe, it, expect } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import LineChart from '../src/components/LineChart.jsx'
import SetSheet from '../src/components/SetSheet.jsx'
import { pillText } from '../src/components/Chrome.jsx'
import { SetProgress } from '../src/pages/TodayView.jsx'
import Icon from '../src/components/Icon.jsx'
import { movementContextText, strengthBestText, dayRangeText } from '../src/components/recordPresentation.js'
import { weekDates, weekMonthLabel } from '../src/core/date.js'
import { StoreProvider } from '../src/state/StoreContext.jsx'
import { newDeviceDocument } from '../src/core/schema.js'
import { saveDocument } from '../src/core/store.js'

function render(ui) {
  const map = new Map()
  const storage = { getItem: k => map.get(k) ?? null, setItem: (k,v) => map.set(k,v) }
  saveDocument(storage,newDeviceDocument())
  return renderToStaticMarkup(h(StoreProvider,{ storage },ui))
}
describe('全应用审计：显示与交互边界', () => {
  it('三位小数与负数纵轴需预留完整文字区', () => {
    const html=renderToStaticMarkup(h(LineChart,{points:[{label:'1月1日',value:-102.85},{label:'1月2日',value:102.85}]}))
    const axis=html.match(/class="chart-label"[^>]*? x="([\d.]+)"[^>]*>-102\.85<\/text>/)
    expect(axis).not.toBeNull()
    expect(Number(axis[1])).toBeGreaterThanOrEqual(48)
  })
  it('计时平板支撑不要求剩余次数', () => {
    const html=render(h(SetSheet,{ctx:{movementId:'preset:plank',day:'2027-01-01'},onClose:()=>{},onReplace:()=>{}}))
    expect(html).toContain('时长')
    expect(html).not.toContain('还能做几次')
  })
  it('组数超过计划时，文本明确区分实际与计划', () => {
    const html=renderToStaticMarkup(h(SetProgress,{done:8,target:3}))
    expect(html).toContain('已记 8 组')
    expect(html).toContain('计划 3 组')
  })
  it('首两字也相同的训练人使用能区分的最短前缀',()=>{
    const profiles=[{id:'a',name:'合成训练人甲'},{id:'b',name:'合成训练人乙'}]
    expect(pillText(profiles,'a')).not.toBe(pillText(profiles,'b'))
  })
  it('删除采用不同于关闭的独立图形', () => {
    const trash=renderToStaticMarkup(h(Icon,{name:'trash'}))
    expect(trash).toContain('<svg')
    expect(trash).not.toEqual(renderToStaticMarkup(h(Icon,{name:'close'})))
  })
  it('页面轨道外层不能成为可编程横向滚动容器',()=>{
    const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8')
    expect(css).toMatch(/\.page\s*\{[^}]*overflow: clip;/)
  })
  it('展开箭头只作用于直接所属标题，避免祖先展开向内继承旋转',() => {
    const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8')
    expect(css).not.toMatch(/\.more\[open\]\s+summary\s+\.icon/)
    expect(css).toMatch(/\.more\[open\]\s*>\s*summary/)
  })
})

describe('记录上下文、周历和图表边界', () => {
  it('明确总重口径，不重复自重，并保留每侧次数与来源', () => {
    expect(movementContextText({mode:'total',movementId:'preset:bench-press',loadContext:'standard-free-weight',recordSource:'backfill'},{source:true})).toBe('自由重量 · 总重 · 补录')
    expect(movementContextText({mode:'body'})).toBe('自重')
    expect(movementContextText({mode:'plates',equipmentId:'unknown-fixture',perSide:true})).toContain('单侧挂片 · 每侧次数')
    expect(strengthBestText({mode:'body',allTimeBest:{reps:10}})).toBe('自重 × 10 次')
    expect(dayRangeText(21,21)).toBe('21 天')
  })
  it('跨年周历使用实际年份和月份', () => {
    expect(weekMonthLabel(weekDates('2027-01-01'))).toBe('2026年12月 / 2027年1月')
  })
  it.each([[0],[102.85,102.85],[-123.45,-9.1],Array.from({length:500},(_,i)=>i/7-20)])('极值、单点、同值、密集序列坐标有效 (%j)', (...values) => {
    const html=renderToStaticMarkup(h(LineChart,{points:values.map((value,i)=>({label:String(i+1),value}))}))
    expect(html).not.toMatch(/(?:NaN|Infinity)/)
    expect(html).toContain('chart-axis')
  })
})
