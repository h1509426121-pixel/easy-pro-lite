import {describe,it,expect} from 'vitest'
import {newNutritionLog,materializeNutrition,validateNutritionPatch} from '../src/core/nutritionSchema.js'
import {deriveNutritionAdvice,mealEvidenceKey,makeNutritionEstimate} from '../src/core/nutritionAdvice.js'
const day='2027-01-02'
const dayLog=(lunch='heavy_oil_sodium',dinner='chicken',scoops=0)=>{
 const l=newNutritionLog(day);Object.assign(l.meals,{breakfast:'standard',lunch,dinner});l.supplements.wheyScoops=scoops;return l
}
const estimate=(l,values)=>Object.assign(l,{estimate:makeNutritionEstimate(l,values)})
describe('nutrition advice with explicitly entered evidence',()=>{
 it('does not infer grams from meal categories and retains lunch advice after dinner',()=>{
  const l=dayLog();const a=deriveNutritionAdvice(l)
  expect(a.whey).toBe('蛋白量待估');expect(a.protein.status).toBe('idle');expect(a.sodium.status).toBe('idle');expect(a.calcium.status).toBe('idle')
  expect(a.dinner).toContain('少油少酱')
  l.meals.lunch='high_carb_low_protein';expect(deriveNutritionAdvice(l).dinner).toContain('蛋白质')
 })
 it('keeps daytime protein and sodium gray except measured sodium reaches reference limit',()=>{
  const l=dayLog('heavy_oil_sodium',null)
  let a=deriveNutritionAdvice(estimate(l,{foodProteinG:130,wheyProteinG:24,calciumMg:800,sodiumMg:1000}))
  expect(a.whey).toBe('蛋白量待估');expect(a.protein.status).toBe('idle');expect(a.sodium.status).toBe('idle')
  a=deriveNutritionAdvice(estimate(l,{sodiumMg:2100}));expect(a.sodium.status).toBe('red')
 })
 it('uses indicated protein per scoop, updates on scoop change and never recommends a third scoop',()=>{
  const l=estimate(dayLog(),{foodProteinG:100,wheyProteinG:24,calciumMg:800,sodiumMg:1500})
  let a=deriveNutritionAdvice(l);expect(a.whey).toBe('估计可补1勺');expect(a.protein.status).toBe('yellow');expect(a.calcium.status).toBe('green');expect(a.sodium.status).toBe('green')
  l.supplements.wheyScoops=1;a=deriveNutritionAdvice(l);expect(a.whey).toBe('估计已够，可省');expect(a.protein.status).toBe('green');expect(a.calcium.status).toBe('idle')
  l.supplements.wheyScoops=2;estimate(l,{foodProteinG:20,wheyProteinG:10});expect(deriveNutritionAdvice(l).whey).toBe('优先从饮食补充')
 })
 it('never assumes a scoop protein amount or treats high protein milk as high calcium',()=>{
  const l=estimate(dayLog(),{foodProteinG:100});expect(deriveNutritionAdvice(l).whey).toBe('蛋白量待估')
  l.supplements.wheyScoops=1;expect(deriveNutritionAdvice(l).protein.status).toBe('idle')
  expect(deriveNutritionAdvice(l).calcium.status).toBe('idle')
 })
 it('invalidates an earlier estimate after meal change, preserves valid stored evidence and rejects malformed inputs',()=>{
  const l=estimate(dayLog(),{foodProteinG:130,wheyProteinG:20})
  expect(validateNutritionPatch({estimate:l.estimate})).toBeTruthy()
  expect(materializeNutrition(day,{estimate:l.estimate}).estimate).toEqual(l.estimate)
  l.meals.dinner='beef';expect(deriveNutritionAdvice(l).whey).toBe('蛋白量待估')
  expect(()=>validateNutritionPatch({estimate:{...l.estimate,foodProteinG:-1}})).toThrow()
  expect(()=>validateNutritionPatch({estimate:{...l.estimate,owner_id:'other'}})).toThrow()
 })
})
