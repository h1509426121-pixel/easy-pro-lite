import { shortDate } from '../core/date.js'
import { categoryLabel, categoryOf, displayName, hintsFor, lastRecordOn, locationText } from '../core/equipment.js'
import { describeSet, equipmentMoves, movementForEquipment, movementName } from '../core/movements.js'
import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'

/** 地图上的器械详情卡：编码、位置、动作要点、该人上次记录；多动作器械先让用户点选具体动作。 */
export default function EquipmentCard({ item, pendingMoveId, onClose, onStartSet, onUseAsReplacement }) {
  const { document, profile } = useStore()
  const moves = equipmentMoves(item.id)
  const hints = hintsFor(item)
  const last = lastRecordOn(document.sets, { profileId: profile.id, equipmentId: item.id })
  const storage = categoryOf(item) === '收纳'

  return (
    <section className="eq-card" role="dialog" aria-label={`${item.displayCode} ${item.name}`}>
      <header className="eq-card-head">
        <span className="code">{item.displayCode}</span>
        <h3 className="t-head">{displayName(item)}</h3>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      <div className="eq-card-body">
        <p className="t-sub">{[categoryLabel(hints.category), item.muscleNote, locationText(item)].filter(Boolean).join(' · ')}</p>
        {hints.lines.length > 0 && <ul className="hints">{hints.lines.map((line) => <li key={line}>{line}</li>)}</ul>}
        {last && (
          <p className="last-line">
            {`上次 ${shortDate(last.day)}：${movementName(last.movementId, document.movements)} ${describeSet(last)}`}
          </p>
        )}
        {!storage && (
          <div className="row wrap">
            {moves.length ? (
              moves.map((id) => (
                <button key={id} type="button" className="btn btn-primary" onClick={() => onStartSet(id)}>开始记组 · {movementName(id, document.movements)}</button>
              ))
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => onStartSet(movementForEquipment(item.id))}>开始记组</button>
            )}
            {pendingMoveId && <button type="button" className="btn btn-ghost" onClick={() => onUseAsReplacement(item.id)}>设为当前替换器械</button>}
          </div>
        )}
      </div>
    </section>
  )
}
