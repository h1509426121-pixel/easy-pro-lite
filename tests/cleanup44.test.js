import {it,expect} from 'vitest'
import {normalizeSchemes,defaultTemplateKeyForName} from '../src/core/schema.js'
import {dayPlan,schemesOf,activateScheme} from '../src/core/plans.js'
import {enabledArchiveIds} from '../src/core/movementPresentation.js'
import {templateList} from '../src/data/planTemplates.js'
import {EQUIPMENT,defaultMode} from '../src/core/movements.js'
import {filterEquipment} from '../src/core/equipment.js'
for(const [name,old] of [['何 · 肩胸强化','何 · 力量'],['玉 · 臀腿强化','玉 · 均衡']]){
 it(name+' 启用前保留旧日历，跨周不回退',()=>{
 const base={entryType:'planScheme',profileId:'p',days:{}}
 const doc={plans:[{...base,id:'a',name:old,active:false,days:{1:{moves:[{id:'preset:hang'}]}}},{...base,id:'b',name,active:true,previousSchemeId:'a',weekStart:'2026-12-21'}],sets:[]}
 const clean=normalizeSchemes(doc)
 expect(normalizeSchemes(clean)).toEqual(clean)
 expect(schemesOf(clean,'p').map(s=>s.name)).toEqual(['全身训练'])
 expect(dayPlan(clean,'p','2026-12-20').scheme.id).toBe('a')
 for(const day of ['2026-12-21','2026-12-28','2027-01-04'])expect(dayPlan(clean,'p',day).scheme.id).toBe('b')
 expect(activateScheme(clean,'a')).toEqual(clean)
 expect(enabledArchiveIds(clean,'p').size).toBe(0)
 expect(clean.plans[0].days).toEqual(doc.plans[0].days)
 })
}
it('默认方案不按姓名猜测，通用模板使用具体动作',()=>{
 expect(['何','玉','我'].map(defaultTemplateKeyForName)).toEqual(['balanced','balanced','balanced'])
 expect(templateList().map(t=>t.key)).toEqual(['balanced','blank'])
 expect(JSON.stringify(templateList())).not.toContain('preset:core-training')
})
it('肌群可检索，挂片上斜推胸与配重夹胸各自计重',()=>{
 expect(JSON.stringify(EQUIPMENT)).not.toMatch(/暂定|待核|沿用此前识别/)
 expect(filterEquipment({query:'暂定'})).toHaveLength(0)
 expect(defaultMode('preset:pec-deck-fly','eq-35')).toBe('plates')
 expect(defaultMode('preset:pec-deck-fly','eq-05')).toBe('total')
 expect(defaultMode('equipment:eq-11','eq-11')).toBe('plates')
 expect(defaultMode('equipment:eq-09','eq-09')).toBe('body')
})
