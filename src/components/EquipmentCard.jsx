import { useMemo, useState } from 'react'

import { shortDate } from '../core/date.js'
import { categoryLabel, categoryOf, displayName, equipmentSupports, hintsFor, hintsForMove, lastRecordOn, locationText, targetMusclesText } from '../core/equipment.js'
import { canonicalMovementId, describeSet, equipmentMoves, movementForEquipment, movementName } from '../core/movements.js'
import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'
import ChipGroup from './ChipGroup.jsx'

/** 选中的动作还在这台器械的动作表里才算数；换了器械 / 换了人就回到排第一的那个（最近练过）。 */
export const activeMove = (moves, picked) => (picked && moves.includes(picked) ? picked : moves[0] || '')

/**
 * 地图上的器械详情卡：名称、位置、默认收起的动作要点、该人上次记录。
 * 多动作器械把全部动作放在内容区顶部自适应的胶囊里（默认选中最近练过的那个）：
 * 点胶囊只切换卡片里选中的动作，部位说明、动作要点与上次记录都跟着换，不用跳走重找。
 * 主按钮钉在卡片底部：要点再长也不用滚动就能直接开记。
 */
export default function EquipmentCard({ item, pendingMoveId, pendingEdit = false, onClose, onStartSet, onUseAsReplacement }) {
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
  const [expandedFor, setExpandedFor] = useState('')
  // 部位、要点、上次记录都跟着选中的动作走，别让多动作器械只显示第一个动作的要点。
  const preferred = moves.find(id => canonicalMovementId(id) === canonicalMovementId(pendingMoveId))
  const selected = activeMove(moves, picked || preferred)
  const manyMoves = moves.length > 6
  const expanded = expandedFor === item.id
  // 超长列表只露出常用的四项，始终包含当前动作；明确显示总数并允许展开，避免不可发现的横滑。
  const preview = moves.slice(0, 4)
  if (selected && !preview.includes(selected)) preview[preview.length - 1] = selected
  const [part, setPart] = useState('')
  const category = id => hintsForMove(id)?.category || '其他'
  const groups = [...new Set(moves.map(category))]
  const filtering = expanded && moves.length > 10 && groups.length > 1
  const visibleMoves = manyMoves && !expanded ? preview : filtering && groups.includes(part) ? moves.filter(id => category(id) === part) : moves
  const hints = (selected && hintsForMove(selected)) || hintsFor(item)
  const parts = [categoryLabel(hints.category), targetMusclesText(item, selected), locationText(item)].filter(Boolean)
  const last = lastRecordOn(document.sets, { profileId: profile.id, equipmentId: item.id, movementId: selected })
  const recordMove = selected || movementForEquipment(item.id)
  const canReplace = pendingMoveId && equipmentSupports(item.id, pendingMoveId)
  const selectedIsSame = canonicalMovementId(recordMove) === canonicalMovementId(pendingMoveId)
  const lastOtherMove = last && canonicalMovementId(last.movementId) !== canonicalMovementId(recordMove)

  return (
    <section className="eq-card" role="dialog" aria-label={displayName(item)}>
      <header className="eq-card-head">
        <h3 className="t-head">{displayName(item)}</h3>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      <div className="eq-card-body">
        {moves.length > 1 && (
          <>
            {filtering && <ChipGroup scrollFirst label="筛选动作部位" value={part} items={['', ...groups].map(value => ({ value, label: value || '全部' }))}
              onPick={value => {
                setPart(value)
                if (value && category(selected) !== value) setPicked(moves.find(id => category(id) === value))
              }} />}
            <ChipGroup scrollFirst={expanded} label="这台器械可做的动作" variant="actions" value={selected} onPick={setPicked}
              items={visibleMoves.map((id) => ({ value: id, label: movementName(id, document.movements) }))} />
            {manyMoves && (
              <button type="button" className="text-btn eq-moves-toggle" aria-expanded={expanded} onClick={() => { setPart(''); setExpandedFor(expanded ? '' : item.id) }}>
                {expanded ? '收起动作' : `全部动作（${moves.length}）`} <Icon name="chevronDown" size={14} />
              </button>
            )}
          </>
        )}
        <p className="t-sub">{parts.join(' · ')}</p>
        {hints.lines.length > 0 && (
          <details className="eq-guide" key={`${item.id}:${selected}`}>
            <summary><span>动作指导</span><Icon name="chevronDown" size={16} /></summary>
            <ul className="hints">{hints.lines.map((line) => <li key={line}>{line}</li>)}</ul>
          </details>
        )}
        {last && !lastOtherMove && (
          <p className="last-line">
            <span className="t-sub">{`上次 · ${shortDate(last.day)}`}{lastOtherMove && ` · ${movementName(last.movementId, document.movements)}`}</span>
            <strong>{describeSet(last)}</strong>
          </p>
        )}
      </div>
      {!storage && (
        <footer className="eq-card-foot">
          <button type="button" className="btn btn-primary" disabled={pendingEdit && !selectedIsSame} onClick={() => onStartSet(recordMove)}>{pendingMoveId && !selectedIsSame ? '改练此动作' : '开始记组'}</button>
          {canReplace && <button type="button" className="btn btn-ghost" onClick={() => onUseAsReplacement(item.id)}>设为当前替换器械</button>}
        </footer>
      )}
    </section>
  )
}
