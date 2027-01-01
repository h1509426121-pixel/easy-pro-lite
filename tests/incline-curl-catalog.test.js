import {describe,it,expect} from 'vitest'
import { canonicalMovementId, defaultMode, equipmentMoves, movementName, movementOptions, PRESET_BY_ID } from '../src/core/movements.js'
import { equipmentSupports, filterEquipment, hintsForMove, targetMusclesText } from '../src/core/equipment.js'
import { EQUIPMENT_BY_ID } from '../src/core/movements.js'
import { exactMovementForEquipment } from '../src/core/movementPresentation.js'
import { standardFreeWeight } from '../src/core/loadContext.js'
import { musclesForMovement } from '../src/core/muscleMap.js'
import { recommendationText } from '../src/data/movementRecommendations.js'
const id='preset:dumbbell-incline-curl'
describe('上斜哑铃弯举作为独立可记录动作',()=>{
 it('only maps to dumbbell area and adjustable bench; other movement identities unchanged',()=>{
  expect(movementName(id)).toBe('上斜哑铃弯举')
  expect(canonicalMovementId(id)).toBe(id)
  expect(canonicalMovementId('preset:dumbbell-curl')).toBe('preset:dumbbell-curl')
  for(const eq of ['eq-31','eq-33c']){
   expect(equipmentMoves(eq).filter(x=>x===id)).toEqual([id])
   expect(equipmentSupports(eq,id)).toBe(true)
   expect(defaultMode(id,eq)).toBe('dumbbell')
   expect(exactMovementForEquipment(eq,'上斜哑铃弯举')).toBe(id)
   expect(targetMusclesText(EQUIPMENT_BY_ID[eq],id)).toBe('肱二头肌')
  }
  expect(equipmentSupports('eq-20',id)).toBe(false)
  expect(filterEquipment({query:'上斜哑铃弯举'}).map(x=>x.id).sort()).toEqual(['eq-31','eq-33c'])
  expect(movementOptions().filter(x=>x.id===id)).toHaveLength(1)
  expect(standardFreeWeight(id,'dumbbell')).toBe(true)
  expect(standardFreeWeight(id,'total')).toBe(false)
  expect(musclesForMovement(id).primary).toContain('肱二头肌')
  expect(hintsForMove(id)?.category).toBe('臂')
  expect(recommendationText(id)).toBe('暂无推荐次数')
 })
})
