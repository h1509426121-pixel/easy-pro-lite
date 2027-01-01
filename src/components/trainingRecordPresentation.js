// Display stored measurements without converting them or changing record identities.
import { describeSet, movementName } from '../core/movements.js'
import { recordWeightUnit as originalUnit, rawWeightUnitLabel } from './recordPresentation.js'

export { originalUnit }
export function labelInUnit(label, row) {
  const unit = originalUnit(row)
  return unit === 'kg' ? label : label.replace('kg', rawWeightUnitLabel(unit))
}
export const trainingSetText = (row, options) => labelInUnit(describeSet(row, options), row)
export function trainingRecordName(id, catalogue, snapshot) {
  const name = movementName(id, catalogue)
  if (name && name !== '未命名动作' && name !== '自定义动作') return name
  if (catalogue?.some(item => item?.id === id && item.name === name)) return name
  return typeof snapshot === 'string' && snapshot.trim() ? snapshot : name
}
