import { useLayoutEffect, useMemo, useRef, useState } from 'react'

import { shortDate } from '../core/date.js'
import { categoryLabel, categoryOf, displayName, equipmentSupports, hintsFor, hintsForMove, lastRecordOn, locationText, targetMusclesText } from '../core/equipment.js'
import { canonicalMovementId, describeSet, equipmentMoves, movementForEquipment, movementName } from '../core/movements.js'
import { equipmentStations, movementFamilies } from '../core/movementPresentation.js'
import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'
import ChipGroup from './ChipGroup.jsx'

/** 选中的动作还在这台器械的动作表里才算数；换了器械 / 换了人就回到排第一的那个（最近练过）。 */
export const activeMove = (moves, picked) => (picked && moves.includes(picked) ? picked : moves[0] || '')

/**
 * 地图上的器械详情卡：名称、位置、默认收起的动作要点、该人上次记录。
 * 常用动作、变式和其他动作分层展示（默认选中最近练过的那个）：
 * 点胶囊只切换卡片里选中的动作，部位说明、动作要点与上次记录都跟着换，不用跳走重找。
 * 主按钮钉在卡片底部：要点再长也不用滚动就能直接开记。
 */
export default function EquipmentCard({ item, pendingMoveId, preferredMoveId, pendingEdit = false, onClose, onStartSet, onUseAsReplacement, onSelectStation }) {
  const { document, profile } = useStore()
  const storage = categoryOf(item) === '收纳'
  const { moves, recent } = useMemo(() => {
    const ids = equipmentMoves(item.id)
    if (ids.length < 2) return { moves: ids, recent: new Set() }
    const lastDay = new Map()
    for (const set of document.sets) {
      if (set.profileId !== profile.id || set.equipmentId !== item.id) continue
      const key = canonicalMovementId(set.movementId)
      if (!lastDay.has(key) || set.day > lastDay.get(key)) lastDay.set(key, set.day)
    }
    // 都没练过就保持器械自带顺序（sort 是稳定排序）。
    const moves = [...ids].sort((a, b) => (lastDay.get(canonicalMovementId(b)) || '').localeCompare(lastDay.get(canonicalMovementId(a)) || ''))
    return { moves, recent: new Set(moves.filter(id => lastDay.has(id)).slice(0, 6)) }
  }, [document.sets, profile.id, item.id])
  const bodyRef = useRef(null)
  const [picked, setPicked] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [extra, setExtra] = useState(false)
  const [variantsOpen, setVariantsOpen] = useState(false)
  const stations = equipmentStations(item.id)
  const preferred = moves.find(id => canonicalMovementId(id) === canonicalMovementId(preferredMoveId || pendingMoveId))
  const selected = activeMove(moves, picked || preferred)
  const choose = id => { setPicked(id); setVariantsOpen(false) }
  const families = movementFamilies(moves.map(id => ({ value: id, label: movementName(id, document.movements), badge: recent.has(id) || id === preferred ? '近期使用' : '' })), { preferred: selected, revealPreferred: false })
  const main = families.filter(family => !family.additional)
  const additional = families.filter(family => family.additional)
  const activeFamily = families.find(family => family.entries.some(entry => entry.value === selected))
  const manyMoves = main.length > 6 || additional.length > 0
  const preview = main.slice(0, 6)
  if (activeFamily && !preview.includes(activeFamily)) preview.splice(Math.min(preview.length, 5), 1, activeFamily)
  const visibleFamilies = !manyMoves || expanded ? [...main] : preview
  if (expanded && !extra && activeFamily && !visibleFamilies.includes(activeFamily)) visibleFamilies.push(activeFamily)
  // 折叠其他动作时所选项仍在主列表；展开时保留在原位，不重复、不跳行。
  const otherFamilies = extra ? additional.filter(family => !visibleFamilies.includes(family)) : additional
  const variantEntries = activeFamily?.entries || []
  const showVariants = variantEntries.length > 1 && variantsOpen
  useLayoutEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0 }, [expanded, showVariants])
  const hints = (selected && hintsForMove(selected)) || hintsFor(item)
  const parts = [categoryLabel(hints.category), targetMusclesText(item, selected), locationText(item)].filter(Boolean)
  const last = lastRecordOn(document.sets, { profileId: profile.id, equipmentId: item.id, movementId: selected })
  const recordMove = selected || movementForEquipment(item.id)
  const selectedIsSame = canonicalMovementId(recordMove) === canonicalMovementId(pendingMoveId)
  const canReplace = pendingMoveId && selectedIsSame && equipmentSupports(item.id, pendingMoveId)
  const lastOtherMove = last && canonicalMovementId(last.movementId) !== canonicalMovementId(recordMove)

  // 综合训练器是地图位置组，不是另一台独立器械。先选实际训练站，再继续原记组流程。
  if (stations.length) return (
    <section className="eq-card" role="dialog" aria-label={displayName(item)}>
      <header className="eq-card-head">
        <h3 className="t-head">{displayName(item)}</h3>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      <div className="eq-card-body" ref={bodyRef}>
        <ul className="list-group picker-list">
          {stations.map(station => <li key={station.id}><button type="button" className="list-row" onClick={() => onSelectStation?.(station.id)}>
            <span className="list-main"><span className="list-title">{station.name}</span>{locationText(station) && <span className="t-sub">{locationText(station)}</span>}</span>
            <Icon name="chevron" size={16} />
          </button></li>)}
        </ul>
      </div>
    </section>
  )
  return (
    <section className="eq-card" data-long={manyMoves || undefined} data-expanded={expanded || showVariants || undefined} role="dialog" aria-label={displayName(item)}>
      <header className="eq-card-head">
        <h3 className="t-head">{displayName(item)}</h3>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      <div className="eq-card-body" ref={bodyRef}>
        {moves.length > 1 && (
          <>
            {showVariants
              ? <ChipGroup scrollFirst label="动作变式" variant="actions" value={selected} items={variantEntries} onPick={setPicked} />
              : <ChipGroup scrollFirst={manyMoves ? true : "auto"} label="这台器械可做的动作" variant="actions" value={selected} onPick={choose} items={visibleFamilies.map(family => family.primary)} />}
            {!showVariants && expanded && additional.length > 0 && (
              <>
                <button type="button" className="text-btn eq-moves-toggle" aria-expanded={extra} onClick={() => setExtra(!extra)}>
                  {extra ? '收起其他动作' : '其他动作'} <Icon name="chevronDown" size={14} />
                </button>
                {extra && <ChipGroup scrollFirst label="其他动作" variant="actions" value={selected} onPick={choose} items={otherFamilies.map(family => family.primary)} />}
              </>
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
      {(manyMoves || variantEntries.length > 1) && (
        <div className="eq-moves-controls">
          {variantEntries.length > 1 && <button type="button" className="text-btn eq-moves-toggle" aria-expanded={showVariants} onClick={() => setVariantsOpen(!showVariants)}>
            {showVariants ? '返回动作列表' : '动作变式'} <Icon name="chevronDown" size={14} />
          </button>}
          {manyMoves && !showVariants && <button type="button" className="text-btn eq-moves-toggle eq-moves-more" aria-expanded={expanded} onClick={() => { setExtra(false); setVariantsOpen(false); setExpanded(!expanded) }}>
            {expanded ? '收起动作' : '更多动作'} <Icon name="chevronDown" size={14} />
          </button>}
        </div>
      )}
      {!storage && (
        <footer className="eq-card-foot">
          <button type="button" className="btn btn-primary" disabled={pendingEdit && !selectedIsSame} onClick={() => onStartSet(recordMove)}>{pendingMoveId && !selectedIsSame ? '改练此动作' : '开始记组'}</button>
          {canReplace && <button type="button" className="btn btn-ghost" onClick={() => onUseAsReplacement(item.id)}>设为当前替换器械</button>}
        </footer>
      )}
    </section>
  )
}
