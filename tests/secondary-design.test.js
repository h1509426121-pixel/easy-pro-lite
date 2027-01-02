import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CheckRow, ChoiceField } from '../src/components/InlineControl.jsx'
const css=path=>readFileSync(new URL('../src/'+path,import.meta.url),'utf8')
describe('新增页面沿用共享设计',()=>{
 it('保留真实原生输入及可访问标签；选中、禁用和字段值仍独立',()=>{
   const checked=renderToStaticMarkup(h(CheckRow,{label:'每侧分别计数',checked:true,disabled:true,onChange:()=>{}}))
   expect(checked).toContain('type="checkbox"')
   expect(checked).toContain('checked=""')
   expect(checked).toContain('disabled=""')
   expect(checked).toContain('每侧分别计数')
   expect(checked).toContain('secondary-checkmark')
   const select=renderToStaticMarkup(h(ChoiceField,{label:'午餐',value:'balanced',display:'均衡',disabled:true,onClick:()=>{}}))
   expect(select).toContain('<button')
   expect(select).toContain('aria-label="午餐，均衡"')
   expect(select).toContain('aria-haspopup="dialog"')
   expect(select).toContain('data-choice-value="balanced"')
   expect(select).toContain('disabled=""')
 })
 it('营养和健康的分区、字体、分段和选择器不再各自重复设计',()=>{
   expect(css('styles.css')).toContain(':where(.health-section, .nutrition-section)')
   expect(css('styles.css')).toContain('.inline-choice.picker-btn')
   expect(css('styles.css')).toContain('.secondary-check-row input:focus-visible')
   expect(css('components/nutrition.css')).not.toMatch(/\.nutrition-section\s*\{[^}]*border-radius:/)
   expect(css('components/health-data.css')).toContain('.segmented.health-range-row')
   expect(css('components/muscle-readiness.css')).toContain('font-size: var(--fs-head)')
   for(const name of ['NutritionSheet','HealthDataSheet','MuscleReadiness','SetSheet','PartnerRecordSheet']) expect(css('components/'+name+'.jsx')).toContain('InlineControl.jsx')
 })
})
