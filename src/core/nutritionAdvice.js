// Estimates are user-entered label/portion totals, never inferred from categorical meals.
const limits={foodProteinG:1000,wheyProteinG:100,calciumMg:20000,sodiumMg:50000}
const keys=['mealKey','wheyScoops',...Object.keys(limits)]
const value=(v,max)=>v===null||(Number.isSafeInteger(v)&&v>=0&&v<=max)
export function validNutritionEstimate(e){
 return e===null||(e!==null&&typeof e==='object'&&!Array.isArray(e)&&Object.getPrototypeOf(e)===Object.prototype&&
 Object.keys(e).length===keys.length&&keys.every(k=>Object.hasOwn(e,k))&&typeof e.mealKey==='string'&&e.mealKey.length<=250&&
 /^[a-z0-9_|-]+$/.test(e.mealKey)&&[0,1,2].includes(e.wheyScoops)&&Object.entries(limits).every(([k,max])=>value(e[k],max))&&(e.wheyProteinG===null||e.wheyProteinG>0))
}
export function mealEvidenceKey(log){
 const m=log.meals
 return [m.breakfast??'-',m.lunch??'-',m.dinner??'-',m.snackDone?1:0,m.preWorkoutBanana?1:0,m.extraGreens?1:0,m.usedIodizedSalt?1:0].join('|')
}
export function makeNutritionEstimate(log,values){
 const e={mealKey:mealEvidenceKey(log),wheyScoops:log.supplements.wheyScoops,...Object.fromEntries(Object.keys(limits).map(k=>[k,values[k]??null]))}
 if(!validNutritionEstimate(e))throw Error('请核对营养估算数值')
 return e
}
export const NUTRITION_GOALS={proteinMin:120,proteinTargetMax:140,calciumMg:800,sodiumLimitMg:2000}
const light=(status,label)=>({status,label})
export function deriveNutritionAdvice(log){
 const m=log.meals,scoops=log.supplements.wheyScoops,complete=m.lunch!==null&&m.dinner!==null
 const source=log.estimate,e=source&&validNutritionEstimate(source)&&source.mealKey===mealEvidenceKey(log)?source:null
 const a={protein:light('idle','待估'),calcium:light('idle','待估'),sodium:light('idle','待估'),whey:'蛋白量待估',dinner:''}
 if(m.lunch==='high_carb_low_protein')a.dinner='晚餐优先补充蛋白质和蔬菜。'
 if(m.lunch==='heavy_oil_sodium')a.dinner='晚餐少油少酱，鸡肉或虾仁可清淡做。'
 if(!e)return a
 if(complete&&e.foodProteinG!==null&&(scoops===0||e.wheyProteinG!==null)){
  const total=e.foodProteinG+scoops*(e.wheyProteinG??0)
  a.protein=total>=NUTRITION_GOALS.proteinMin?light('green','估够'):light('yellow','估不足')
  if(total>=NUTRITION_GOALS.proteinMin)a.whey='估计已够，可省'
  else if(e.wheyProteinG!==null&&scoops<2&&total+e.wheyProteinG<=NUTRITION_GOALS.proteinTargetMax)a.whey='估计可补1勺'
  else if(scoops>=2||e.wheyProteinG!==null)a.whey='优先从饮食补充'
 }
 // Total calcium/sodium evidence includes recorded whey; changing the servings makes it stale.
 if(e.wheyScoops===scoops){
  if(complete&&e.calciumMg!==null)a.calcium=e.calciumMg>=NUTRITION_GOALS.calciumMg?light('green','估够'):light('yellow','估不足')
  if(e.sodiumMg!==null&&e.sodiumMg>=NUTRITION_GOALS.sodiumLimitMg)a.sodium=light('red','留意')
  else if(complete&&e.sodiumMg!==null)a.sodium=light('green','估合适')
 }
 return a
}
