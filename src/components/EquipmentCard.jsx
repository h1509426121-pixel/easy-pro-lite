import { useLayoutEffect, useMemo, useRef, useState } from 'react'

import { shortDate } from '../core/date.js'
import { categoryLabel, categoryOf, displayName, equipmentSupports, hintsFor, hintsForMove, lastRecordOn, targetMusclesText } from '../core/equipment.js'
import { canonicalMovementId, describeSet, equipmentMoves, movementForEquipment, movementName, isTrainingStation } from '../core/movements.js'
import { compactPreviewLimit, enabledArchiveIds, movementFamilies, previewFamilies } from '../core/movementPresentation.js'
import { bodyCategoryShortLabel, INCLINE_PLATE_PRESS_GUIDE } from '../data/catalog.js'
import { listEquipmentSpecs, saveEquipmentSpec } from '../core/healthStore.js'
import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'
import ChipGroup from './ChipGroup.jsx'
import '../ux-equipment-guide.css'

export const activeMove = (moves, picked) => (picked && moves.includes(picked) ? picked : moves[0] || '')

/** 默认详情完整露出动作、肌群、记录和指导；全量浏览、变式均为同一张卡片的子状态。
 * 短网格使用可拖选的浮片，长列表使用原生滚动，始终按所选的真实动作 ID 记组。
 */
export default function EquipmentCard({ item, choiceLabel = '', day, pendingMoveId, preferredMoveId, pendingEdit = false, allowReplacement = true, registerBackGuard, onClose, onStartSet, onUseAsReplacement }) {
  const { document, profile } = useStore()
  const stationLabel = choiceLabel || displayName(item)
  const storage = categoryOf(item) === '收纳'
  const enabled = useMemo(() => enabledArchiveIds(document, profile.id), [document.sets, document.plans, profile.id])
  const { moves, recent } = useMemo(() => {
    const ids = equipmentMoves(item.id)
    if (ids.length < 2) return { moves: ids, recent: new Set() }
    const lastDay = new Map()
    for (const set of document.sets) {
      if (set.profileId !== profile.id || set.equipmentId !== item.id || (day && set.day > day)) continue
      const key = canonicalMovementId(set.movementId)
      if (!lastDay.has(key) || set.day > lastDay.get(key)) lastDay.set(key, set.day)
    }
    const moves = [...ids].sort((a, b) => (lastDay.get(canonicalMovementId(b)) || '').localeCompare(lastDay.get(canonicalMovementId(a)) || ''))
    return { moves, recent: new Set(moves.filter(id => lastDay.has(id)).slice(0, 6)) }
  }, [document.sets, profile.id, item.id, day])
  const cardRef = useRef(null)
  const bodyRef = useRef(null)
  const returnMode = useRef('default')
  const fullScroll = useRef(0)
  const [picked, setPicked] = useState('')
  const [mode, setMode] = useState('default')
  const [part, setPart] = useState('')
  const [limit, setLimit] = useState(4)
  const preferred = moves.find(id => canonicalMovementId(id) === canonicalMovementId(preferredMoveId || pendingMoveId))
  const selected = activeMove(moves, picked || preferred)
  const families = movementFamilies(moves.map(id => ({ value: id, label: movementName(id, document.movements), badge: recent.has(id) ? '近期使用' : '' })), { preferred: selected, enabled })
  const main = families.filter(family => !family.additional)
  const activeFamily = main.find(family => family.entries.some(entry => entry.value === selected))
  const manyMoves = main.length > limit
  const preview = previewFamilies(main, activeFamily?.key, limit)
  const category = family => categoryLabel(hintsForMove(family.primary.value)?.category || categoryOf(item))
  const categories = [...new Set(main.map(category))].filter(Boolean)
  const fullFamilies = part ? main.filter(family => category(family) === part) : main
  const visibleFamilies = mode === 'full' ? fullFamilies : preview
  const variantEntries = activeFamily?.entries || []
  const hints = (moves.length === 1 && item.actionName ? hintsFor(item) : null) || (selected && hintsForMove(selected)) || hintsFor(item)
  const briefGuide = moves.length === 1 && item.actionName === '挂片上斜推胸' ? INCLINE_PLATE_PRESS_GUIDE : null
  const parts = [targetMusclesText(item, selected) || categoryLabel(hints.category)].filter(Boolean)
  const last = lastRecordOn(document.sets, { profileId: profile.id, equipmentId: item.id, movementId: selected || movementForEquipment(item.id), day })
  const recordMove = selected || movementForEquipment(item.id)
  const selectedIsSame = canonicalMovementId(recordMove) === canonicalMovementId(pendingMoveId)
  const canReplace = allowReplacement && pendingMoveId && selectedIsSame && equipmentSupports(item.id, pendingMoveId)
  const exactLast = last && canonicalMovementId(last.movementId) === canonicalMovementId(recordMove)

  // 实际可用高度而非固定的地图占比：完整显示两行或一行，避免切掉最后一排。
  useLayoutEffect(() => {
    const overlay = cardRef.current?.parentElement
    if (!overlay) return undefined
    const measure = () => setLimit(compactPreviewLimit(overlay.clientHeight, Boolean(canReplace)))
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(overlay)
    return () => observer.disconnect()
  }, [canReplace])
  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = mode === 'full' ? fullScroll.current : 0
  }, [mode, part])

  const openAll = () => {
    fullScroll.current = 0
    setPart('')
    setMode('full')
  }
  const goBack = () => setMode(mode === 'variants' ? returnMode.current : 'default')
  const backGuard = useRef(null)
  backGuard.current = () => {
    if (mode === 'default') return true
    goBack()
    return false
  }
  useLayoutEffect(() => registerBackGuard?.('equipment', () => backGuard.current()), [registerBackGuard])
  const chooseFamily = key => {
    const family = main.find(group => group.key === key)
    if (!family) return
    if (family.key === activeFamily?.key && family.variants.length) {
      if (mode === 'full') fullScroll.current = bodyRef.current?.scrollTop || 0
      returnMode.current = mode
      setMode('variants')
      return
    }
    setPicked(family.primary.value)
  }
  const chooseVariant = id => {
    setPicked(id)
    setMode(returnMode.current)
  }
  const familyItems = visibleFamilies.map(family => ({
    value: family.key, label: family.primary.label, variantMenu: family.variants.length > 0,
  }))
  const [specBar, setSpecBar] = useState('')
  const [specLoaded, setSpecLoaded] = useState(false)
  const [specSaved, setSpecSaved] = useState('')
  const loadSpec = () => {
    if (specLoaded) return
    setSpecLoaded(true)
    listEquipmentSpecs(profile.id).then(map => {
      const s = map[item.id]
      if (s && Number.isFinite(s.barWeightKg)) setSpecBar(String(s.barWeightKg))
      else if (s && Number.isFinite(s.baseWeightKg)) setSpecBar(String(s.baseWeightKg))
    }).catch(() => {})
  }
  const saveSpec = async () => {
    const num = specBar.trim() === '' ? null : Number(specBar)
    if (num === null || !Number.isFinite(num) || num < 0) { setSpecSaved('请输入有效公斤数'); return }
    const field = /杠铃/.test(item.name || '') ? 'barWeightKg' : 'baseWeightKg'
    await saveEquipmentSpec(profile.id, item.id, { [field]: num, weightUnit: 'kg', loadVerified: true })
    setSpecSaved(`已确认 ${num} kg（仅影响后续记录）`)
  }
  const details = (
    <>
      <div className="eq-detail-top">
        <p className="t-sub">{parts.join(' · ')}</p>
        {mode === 'default' && manyMoves && (
          <button type="button" className="text-btn eq-detail-link" aria-expanded="false" onClick={openAll}>
            全部动作 <Icon name="chevron" size={14} />
          </button>
        )}
      </div>
      <div className="eq-info-row" data-guide-only={!exactLast && moves.length <= 1}>
        {exactLast ? (
          <p className="last-line"><span className="t-sub">{`上次 · ${shortDate(last.day)}`}</span><strong>{describeSet(last)}</strong></p>
        ) : <span />}
        {hints.lines.length > 0 && (
          <details className="eq-guide" key={`${item.id}:${selected}`}>
            <summary><span>动作指导</span><Icon name="chevronDown" size={14} /></summary>
            <ul className="hints">{(briefGuide?.brief || hints.lines).map(line => <li key={line}>{line}</li>)}</ul>
            {briefGuide && <details className="eq-guide-depth">
              <summary>姿势细节<Icon name="chevronDown" size={14}/></summary>
              <ul className="hints">{briefGuide.detail.map(line => <li key={line}>{line}</li>)}</ul>
            </details>}
          </details>
        )}
        {!storage && (
          <details className="eq-guide" onToggle={e => { if (e.currentTarget.open) loadSpec() }}>
            <summary><span>器械参数</span><Icon name="chevronDown" size={14} /></summary>
            <div className="stack" style={{ paddingTop: 6, gap: 6 }}>
              <label className="field" style={{ marginTop: 0 }}>
                <span className="t-cap">空杆/起始阻力（kg，选填）</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="input" type="number" inputMode="decimal" min="0" step="0.5" value={specBar} onChange={e => { setSpecBar(e.target.value); setSpecSaved('') }} placeholder="不确定可留空" />
                  <button type="button" className="btn btn-sm" onClick={saveSpec}>保存</button>
                </div>
              </label>
              {specSaved && <p className="t-cap" role="status">{specSaved}</p>}
            </div>
          </details>
        )}
      </div>
    </>
  )

  if (!storage && !isTrainingStation(item.id)) return null

  return (
    <section ref={cardRef} className="eq-card" data-mode={mode} role="dialog" aria-label={stationLabel}>
      <header className="eq-card-head">
        {mode !== 'default' && <button type="button" className="icon-btn eq-back" onClick={goBack} aria-label="返回动作列表"><Icon name="back" size={19} /></button>}
        <h3 className="t-head">{mode === 'variants' ? movementName(activeFamily?.family || selected, document.movements) : stationLabel}</h3>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      {mode === 'full' && categories.length > 1 && <div className="eq-part-tools">
        <ChipGroup label="筛选动作部位" variant="parts" value={part} onPick={value => { fullScroll.current = 0; setPart(value) }}
          items={[{value:'',label:'全部'},...categories.map(value => ({value,label:value,shortLabel:bodyCategoryShortLabel(value)}))]} />
      </div>}
      <div className="eq-card-body" ref={bodyRef}>
        {mode === 'variants' ? (
          <div className="eq-variant-list">
            <ChipGroup scrollFirst="auto" variant="tiles" label="动作变式" value={selected} items={variantEntries} onPick={chooseVariant} />
          </div>
        ) : moves.length > 1 && main.length > 0 && (
          <ChipGroup scrollFirst={mode === 'full' ? true : 'auto'} label="这台器械可做的动作" variant="tiles" value={activeFamily?.key} items={familyItems} onPick={chooseFamily} />
        )}
        {mode !== 'full' && details}
      </div>
      {mode === 'full' && <div className="eq-selected-line"><span><strong>{movementName(recordMove, document.movements)}</strong></span>
        <button type="button" className="text-btn eq-detail-link" onClick={goBack}>返回详情 <Icon name="chevron" size={14} /></button>
      </div>}
      {!storage && (
        <footer className="eq-card-foot">
          <button type="button" className="btn btn-primary" disabled={pendingEdit && !selectedIsSame} onClick={() => onStartSet(recordMove)}>{pendingMoveId && !selectedIsSame ? '改练此动作' : '开始记组'}</button>
          {canReplace && <button type="button" className="btn btn-ghost" onClick={() => onUseAsReplacement(item.id)}>设为当前替换器械</button>}
        </footer>
      )}
    </section>
  )
}
