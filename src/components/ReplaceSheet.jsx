import { enabledArchiveIds, isArchivedMovement, physicalEquipmentChoices } from '../core/movementPresentation.js'
import { movementGroup } from '../core/trainingTitle.js'
import { shortDate } from '../core/date.js'
import '../ux-today.css'
import { trainingSetText } from './trainingRecordPresentation.js'
import Icon from './Icon.jsx'
import { substitutes, alternatives, equipmentLabel, compactEquipmentLabel, gymModeFor, replacementChoice } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, equipmentMoves, movementName } from '../core/movements.js'
import { Sheet } from './Sheet.jsx'
import { useStore } from '../state/StoreContext.jsx'

/** 器材被占时的一键替换：同动作 > 同部位 > 同肌群，带名称、方位与该人上次记录；候选里没有合适的就去地图自选。 */
export default function ReplaceSheet({ ctx, open, onClose, onPick, onPickFromMap }) {
  const { document, profile, device } = useStore()
  const current = EQUIPMENT_BY_ID[ctx.equipmentId]
  if (gymModeFor(device, profile) === 'generic') return (
    <Sheet open={open} onClose={onClose} label="换器械">
      <header className="sheet-head">
        <h2 className="t-head">换器械</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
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
  // Group only identical canonical actions. Different physical stations remain
  // independent, direct choices; no action/weight value or replacement rule changes.
  const alternateGroups = new Map()
  for (const row of alternateRows) {
    const id = canonicalMovementId(row.id)
    if (!alternateGroups.has(id)) alternateGroups.set(id, { name: row.name, entries: [] })
    alternateGroups.get(id).entries.push(row)
  }
  const sameMove = (set) => canonicalMovementId(set.movementId) === movement && (!ctx.mode || set.mode === ctx.mode)
  const sameEntries = list.filter(entry => entry.rank === 0).map(({item, last}) => ({
    item, last: last && sameMove(last) ? last : null, id: ctx.movementId,
  }))
  const renderGroup = (name, entries) => (
    <>
      <div className="replace-group-heading">
        <h3 className="t-head">{name}</h3>
        {entries.length > 1 && <span className="t-cap">{entries.length} {entries.every(row => row.item.category === 'machine') ? '台' : '处'}可选</span>}
      </div>
      <ul className="option-list replace-options">
        {entries.map(({item, id, last}) => {
          const label = compactEquipmentLabel(item, entries.map(row => row.item))
          return <li key={item.id + ':' + id}>
            <button type="button" className="option" aria-label={[name, label, last ? `上次 ${shortDate(last.day)}：${trainingSetText(last)}` : ''].filter(Boolean).join('，')} onClick={() => onPick(item.id, id)}>
              <span className="option-main">
                <strong>{label}</strong>
                {last && <small>{`上次 ${shortDate(last.day)}：${trainingSetText(last)}`}</small>}
              </span>
              <Icon name="chevron" size={16} />
            </button>
          </li>
        })}
      </ul>
    </>
  )

  return (
    <Sheet open={open} onClose={onClose} label="换器械">
      <header className="sheet-head">
        <h2 className="t-head">换器械</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      <div className="sheet-body movement-replace-body">
        <p className="t-sub">当前：{current ? equipmentLabel(current) : '未指定器械'}</p>
        {sameEntries.length === 0 ? <p className="empty">没有同动作器械</p> :
          <section className="replace-group" aria-label="同动作">{renderGroup(movementName(movement, document.movements), sameEntries)}</section>}
        {!ctx.editId && alternateGroups.size > 0 && <>
          <p className="t-cap picker-group">替代动作 · 独立记录</p>
          {[...alternateGroups.entries()].map(([id, {name, entries}]) => (
            <section key={id} className="replace-group" aria-label={name}>{renderGroup(name, entries)}</section>
          ))}
        </>}
        {/* 候选里没有合适的（或者一台都没匹配上）：去地图自己挑。 */}
        <button type="button" className="btn btn-ghost block" onClick={() => onPickFromMap?.()}>去地图自选其他器械</button>
      </div>
    </Sheet>
  )
}
