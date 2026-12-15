import { useMemo, useState } from 'react'

import { shortDate } from '../core/date.js'
import { categoryLabel, categoryOf, displayName, hintsFor, hintsForMove, lastRecordOn, locationText } from '../core/equipment.js'
import { canonicalMovementId, describeSet, equipmentMoves, movementForEquipment, movementName } from '../core/movements.js'
import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'

/** 选中的动作还在这台器械的动作表里才算数；换了器械 / 换了人就回到排第一的那个（最近练过）。 */
export const activeMove = (moves, picked) => (picked && moves.includes(picked) ? picked : moves[0] || '')

/**
 * 地图上的器械详情卡：编码、位置、动作要点、该人上次记录。
 * 多动作器械把全部动作放在内容区顶部的横向胶囊里（默认选中最近练过的那个）：
 * 点胶囊只切换卡片里选中的动作，部位说明、动作要点与上次记录都跟着换，不用跳走重找。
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
  const [picked, setPicked] = useState('')
  // 部位、要点、上次记录都跟着选中的动作走，别让多动作器械只显示第一个动作的要点。
  const selected = activeMove(moves, picked)
  const hints = (selected && hintsForMove(selected)) || hintsFor(item)
  const parts = [categoryLabel(hints.category), item.muscleNote, locationText(item)].filter(Boolean)
  const last = lastRecordOn(document.sets, { profileId: profile.id, equipmentId: item.id, movementId: selected })
  const selectedName = selected ? movementName(selected, document.movements) : ''

  return (
    <section className="eq-card" role="dialog" aria-label={`${item.displayCode} ${item.name}`}>
      <header className="eq-card-head">
        <span className="code">{item.displayCode}</span>
        <h3 className="t-head">{displayName(item)}</h3>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      <div className="eq-card-body">
        {moves.length > 1 && (
          <div className="chips" role="tablist" aria-label="这台器械可做的动作">
            {moves.map((id) => (
              <button key={id} type="button" role="tab" aria-selected={id === selected} className={id === selected ? 'chip is-active' : 'chip'} onClick={() => setPicked(id)}>
                {movementName(id, document.movements)}
              </button>
            ))}
          </div>
        )}
        <p className="t-sub">{parts.join(' · ')}</p>
        {hints.lines.length > 0 && <ul className="hints">{hints.lines.map((line) => <li key={line}>{line}</li>)}</ul>}
        {last && (
          <p className="last-line">
            {`上次 ${shortDate(last.day)}：${movementName(last.movementId, document.movements)} ${describeSet(last)}`}
          </p>
        )}
      </div>
      {!storage && (
        <footer className="eq-card-foot">
          <button type="button" className="btn btn-primary" onClick={() => onStartSet(selected || movementForEquipment(item.id))}>{selectedName ? `开始记组 · ${selectedName}` : '开始记组'}</button>
          {pendingMoveId && <button type="button" className="btn btn-ghost" onClick={() => onUseAsReplacement(item.id)}>设为当前替换器械</button>}
        </footer>
      )}
    </section>
  )
}
