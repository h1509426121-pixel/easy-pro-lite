import { enabledArchiveIds, isArchivedMovement, movementFamilies, physicalEquipmentChoices } from '../core/movementPresentation.js'
import { movementGroup } from '../core/trainingTitle.js'
import { useState } from 'react'
import { shortDate } from '../core/date.js'
import Icon from './Icon.jsx'
import { substitutes, alternatives, equipmentLabel, compactEquipmentLabel, gymModeFor, replacementChoice } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, describeSet, equipmentMoves, movementName } from '../core/movements.js'
import { Sheet } from './Sheet.jsx'
import { useStore } from '../state/StoreContext.jsx'

/** 器材被占时的一键替换：同动作 > 同部位 > 同肌群，带名称、方位与该人上次记录；候选里没有合适的就去地图自选。 */
export default function ReplaceSheet({ ctx, open, onClose, onPick, onPickFromMap }) {
  const { document, profile, device } = useStore()
  const current = EQUIPMENT_BY_ID[ctx.equipmentId]
  const [expanded, setExpanded] = useState({})
  if (gymModeFor(device, profile) === 'generic') return (
    <Sheet open={open} onClose={onClose} label="换器械">
      <header className="sheet-head">
        <h2 className="t-head">换器械</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={16} /></button>
      </header>
      <div className="sheet-body"><p className="t-sub">当前使用通用训练，无需选择固定器械。</p></div>
    </Sheet>
  )
  const candidates = alternatives(document.sets, { profileId: profile.id, movementId: ctx.movementId, equipmentId: ctx.equipmentId, mode: ctx.mode, day: ctx.day })
  const physical = new Set(physicalEquipmentChoices(candidates.map(entry => entry.item)).map(item => item.id))
  const list = candidates.filter(entry => physical.has(entry.item.id))
  const movement = canonicalMovementId(ctx.movementId)
  const group = movementGroup({ id: movement, name: movementName(movement, document.movements) })
  const enabled = enabledArchiveIds(document, profile.id)
  const alternateRows = list.filter(entry => entry.rank !== 0).flatMap(({ item, reason }) => {
    const moves = equipmentMoves(item.id)
    return (moves.length ? moves : ['equipment:' + item.id]).flatMap(id => {
      if (isArchivedMovement(id) && !enabled.has(canonicalMovementId(id))) return []
      const choice = replacementChoice(item.id, ctx.movementId, id)
      if (!choice || choice.sameMove) return []
      const name = movementName(id, document.movements)
      // 多功能器械上其他部位的动作不塞进默认替代列表；地图仍可自选。
      const related = substitutes(movement)
      if (related.length ? !related.includes(id) : group !== '未知' && movementGroup({ id, name }) !== group) return []
      return [{ item, reason, id, name }]
    })
  })
  const alternateFamilies = movementFamilies(alternateRows.map(row => ({
    ...row, value: row.item.id + ':' + row.id, movementId: row.id,
  })), { enabled, scopedKey: row => row.item.id })
  const alternateButton = ({ item, id, name }) => <button type="button" className="option" onClick={() => onPick(item.id, id)}>
    <span className="option-main"><strong>{name}</strong><small>{compactEquipmentLabel(item, alternateRows.filter(row => row.name === name).map(row => row.item))}</small></span>
  </button>
  // 「上次」只认同一动作、同一计重方式的记录：候选器械上别的动作的成绩摆在这里会误导人。
  const sameMove = (set) => canonicalMovementId(set.movementId) === movement && (!ctx.mode || set.mode === ctx.mode)

  return (
    <Sheet open={open} onClose={onClose} label="换器械">
      <header className="sheet-head">
        <h2 className="t-head">换器械</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      <div className="sheet-body movement-replace-body">
        <p className="t-sub">当前：{current ? equipmentLabel(current) : '未指定器械'}</p>
        {list.filter(entry => entry.rank === 0).length === 0 && <p className="empty">没有找到可替代的同动作器械</p>}
        {list.some(entry => entry.rank === 0) && <>
          <p className="t-cap picker-group">相同动作</p>
          <ul className="option-list">
            {list.filter(entry => entry.rank === 0).map(({ item, last }) => (
              <li key={item.id}>
                <button type="button" className="option" onClick={() => onPick(item.id, ctx.movementId)}>
                  <span className="option-main">
                    <strong>{compactEquipmentLabel(item, list.filter(entry => entry.rank === 0).map(entry => entry.item))}</strong>
                    {last && sameMove(last) && <small>{`上次 ${shortDate(last.day)}：${describeSet(last)}`}</small>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>}
        {!ctx.editId && alternateRows.length > 0 && <>
          <p className="t-cap picker-group">替代动作 · 独立记录</p>
          <ul className="option-list">
            {alternateFamilies.map(family => <li key={family.key}>
              <div className="movement-family-row">
                {alternateButton(family.primary)}
                {family.variants.length > 0 && <button type="button" className="text-btn movement-family-toggle" aria-expanded={Boolean(expanded[family.key])}
                  aria-label={family.primary.name + '的动作变式'} onClick={() => setExpanded(prev => ({ ...prev, [family.key]: !prev[family.key] }))}>
                  变式 <Icon name="chevronDown" size={14} />
                </button>}
              </div>
              {expanded[family.key] && <ul className="movement-variants">{family.variants.map(row => <li key={row.value}>{alternateButton(row)}</li>)}</ul>}
            </li>)}
          </ul>
        </>}
        {/* 候选里没有合适的（或者一台都没匹配上）：去地图自己挑。 */}
        <button type="button" className="btn btn-ghost block" onClick={() => onPickFromMap?.()}>去地图自选其他器械</button>
      </div>
    </Sheet>
  )
}
