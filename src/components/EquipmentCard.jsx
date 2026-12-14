import { useMemo } from 'react'

import { shortDate } from '../core/date.js'
import { categoryLabel, categoryOf, displayName, hintsFor, hintsForMove, lastRecordOn, locationText } from '../core/equipment.js'
import { canonicalMovementId, describeSet, equipmentMoves, movementForEquipment, movementName } from '../core/movements.js'
import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'

/**
 * 地图上的器械详情卡：编码、位置、动作要点、该人上次记录。
 * 多动作器械按「最近练过」排序：最近那个是主动作（主按钮 + 它的要点），其余动作降为只写动作名的小胶囊，
 * 免得 10 个动作的器械摆出一整面一模一样的「开始记组 · X」。
 * 主按钮钉在卡片底部：要点再长也不用滚动就能直接开记。
 */
export default function EquipmentCard({ item, pendingMoveId, onClose, onStartSet, onUseAsReplacement }) {
  const { document, profile } = useStore()
  const storage = categoryOf(item) === '收纳'
  const moves = useMemo(() => {
    const ids = equipmentMoves(item.id)
    if (ids.length < 2) return ids
    const lastDay = new Map()
    for (const set of document.sets) {
      if (set.profileId !== profile.id || set.equipmentId !== item.id) continue
      const key = canonicalMovementId(set.movementId)
      if (!lastDay.has(key) || set.day > lastDay.get(key)) lastDay.set(key, set.day)
    }
    // 都没练过就保持器械自带顺序（sort 是稳定排序）。
    return [...ids].sort((a, b) => (lastDay.get(canonicalMovementId(b)) || '').localeCompare(lastDay.get(canonicalMovementId(a)) || ''))
  }, [document.sets, profile.id, item.id])
  // 部位、要点、上次记录都跟着主动作走，别让多动作器械只显示第一个动作的要点。
  const primary = moves[0] || ''
  const hints = (primary && hintsForMove(primary)) || hintsFor(item)
  // 多动作器械不标单个部位：主动作的部位（肩部）和器械自己的肌群说明（全身多肌群）摆在一起既重复又打架。
  const parts = [moves.length < 2 ? categoryLabel(hints.category) : '', item.muscleNote, locationText(item)].filter(Boolean)
  const last = lastRecordOn(document.sets, { profileId: profile.id, equipmentId: item.id })
  const primaryName = primary ? movementName(primary, document.movements) : ''

  return (
    <section className="eq-card" role="dialog" aria-label={`${item.displayCode} ${item.name}`}>
      <header className="eq-card-head">
        <span className="code">{item.displayCode}</span>
        <h3 className="t-head">{displayName(item)}</h3>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      <div className="eq-card-body">
        <p className="t-sub">{parts.join(' · ')}</p>
        {hints.lines.length > 0 && <ul className="hints">{hints.lines.map((line) => <li key={line}>{line}</li>)}</ul>}
        {last && (
          <p className="last-line">
            {`上次 ${shortDate(last.day)}：${movementName(last.movementId, document.movements)} ${describeSet(last)}`}
          </p>
        )}
        {moves.length > 1 && (
          <div className="eq-moves">
            {moves.slice(1).map((id) => {
              const name = movementName(id, document.movements)
              return (
                <button key={id} type="button" className="btn btn-sm btn-ghost" onClick={() => onStartSet(id)} aria-label={`开始记组 · ${name}`}>{name}</button>
              )
            })}
          </div>
        )}
      </div>
      {!storage && (
        <footer className="eq-card-foot">
          <button type="button" className="btn btn-primary" onClick={() => onStartSet(primary || movementForEquipment(item.id))}>{primaryName ? `开始记组 · ${primaryName}` : '开始记组'}</button>
          {pendingMoveId && <button type="button" className="btn btn-ghost" onClick={() => onUseAsReplacement(item.id)}>设为当前替换器械</button>}
        </footer>
      )}
    </section>
  )
}
