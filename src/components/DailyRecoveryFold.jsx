// Quiet, optional, collapsed daily recovery check-in for TodayView.
// Stored strictly per-profile inside private IndexedDB (easy-pro-health-v1),
// never forced, never popped up, and never synced into the dual-user room.
import { useEffect, useState } from 'react'
import { listDailyRecovery, saveDailyRecovery } from '../core/healthStore.js'
import { JOINT_AREAS, RECOVERY_TAGS } from '../core/healthDataSchema.js'
import { MUSCLE_REGION, musclesForMovements } from '../core/muscleMap.js'
import Icon from './Icon.jsx'
import './health-data.css'

const ENERGY_LABELS = ['很差', '较差', '一般', '不错', '很好']
const SORE_LABELS = ['不酸', '轻微', '明显', '影响']

export default function DailyRecoveryFold({ profileId, day, plannedMovementIds = [] }) {
  const [open, setOpen] = useState(false)
  const [entry, setEntry] = useState(null)
  const [joint, setJoint] = useState('')
  const [jointScore, setJointScore] = useState(null)

  useEffect(() => {
    let alive = true
    setEntry(null)
    setJoint('')
    setJointScore(null)
    listDailyRecovery(profileId)
      .then(list => {
        if (!alive) return
        const found = list.find(r => r.day === day) || null
        setEntry(found)
      })
      .catch(() => {})
    return () => { alive = false }
  }, [profileId, day])

  const targetRegions = [...new Set(
    musclesForMovements(plannedMovementIds)
      .map(m => MUSCLE_REGION[m] || '')
      .filter(r => r && r !== '其他'),
  )]

  const persist = async (patch) => {
    const next = await saveDailyRecovery(profileId, day, patch)
    if (next) setEntry(next)
  }

  const toggleEnergy = (val) => persist({ energy: entry?.energy === val ? null : val })
  const toggleFatigue = (val) => persist({ postFatigue: entry?.postFatigue === val ? null : val })
  const toggleSoreness = (region, val) => {
    const cur = { ...(entry?.soreness || {}) }
    if (cur[region] === val) delete cur[region]
    else cur[region] = val
    void persist({ soreness: cur })
  }
  const toggleTag = (tag) => {
    const cur = new Set(entry?.tags || [])
    if (cur.has(tag)) cur.delete(tag)
    else cur.add(tag)
    void persist({ tags: [...cur] })
  }
  const addJointPain = () => {
    if (!joint || jointScore === null) return
    const cur = (entry?.jointPain || []).filter(j => j.joint !== joint)
    if (jointScore > 0) cur.push({ joint, score: jointScore })
    void persist({ jointPain: cur })
    setJoint('')
    setJointScore(null)
  }

  const filledCount = (entry?.energy ? 1 : 0) + (entry?.postFatigue ? 1 : 0) + Object.keys(entry?.soreness || {}).length + (entry?.tags?.length || 0)

  return (
    <details className="more today-recovery-fold" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>
        <span>{filledCount > 0 ? `今日状态 · 已记 ${filledCount} 项` : '今日状态（选填）'}</span>
        <Icon name="chevronDown" size={16} />
      </summary>
      {open && (
        <div className="today-recovery-body">
          <div className="recovery-line">
            <span>训前精力</span>
            <div className="recovery-pills" role="group" aria-label="训前精力">
              {[1, 2, 3, 4, 5].map(v => (
                <button key={v} type="button" className="recovery-pill" aria-pressed={entry?.energy === v} aria-label={`${v}分 ${ENERGY_LABELS[v - 1]}`} onClick={() => toggleEnergy(v)}>{v}</button>
              ))}
            </div>
          </div>

          {targetRegions.map(region => (
            <div className="recovery-line" key={region}>
              <span>{region}酸痛</span>
              <div className="recovery-pills" role="group" aria-label={`${region}酸痛`}>
                {SORE_LABELS.map((label, idx) => (
                  <button key={label} type="button" className="recovery-pill" aria-pressed={entry?.soreness?.[region] === idx} onClick={() => toggleSoreness(region, idx)}>{label}</button>
                ))}
              </div>
            </div>
          ))}

          <div className="recovery-line">
            <span>训后疲劳</span>
            <div className="recovery-pills" role="group" aria-label="训后疲劳">
              {[1, 2, 3, 4, 5].map(v => (
                <button key={v} type="button" className="recovery-pill" aria-pressed={entry?.postFatigue === v} onClick={() => toggleFatigue(v)}>{v}</button>
              ))}
            </div>
          </div>

          <div className="recovery-line">
            <span>特殊状态</span>
            <div className="recovery-pills" role="group" aria-label="特殊状态">
              {RECOVERY_TAGS.map(tag => (
                <button key={tag} type="button" className="recovery-pill" aria-pressed={(entry?.tags || []).includes(tag)} onClick={() => toggleTag(tag)}>{tag}</button>
              ))}
            </div>
          </div>

          <div className="recovery-line">
            <span>关节不适</span>
            <div className="recovery-pills">
              <select className="input" style={{ width: 'auto', minHeight: 34, padding: '2px 8px' }} aria-label="选择关节" value={joint} onChange={e => setJoint(e.target.value)}>
                <option value="">部位</option>
                {JOINT_AREAS.map(j => <option key={j} value={j}>{j}</option>)}
              </select>
              {joint && (
                <select className="input" style={{ width: 'auto', minHeight: 34, padding: '2px 8px' }} aria-label="疼痛强度" value={jointScore ?? ''} onChange={e => setJointScore(e.target.value === '' ? null : Number(e.target.value))}>
                  <option value="">强度0-10</option>
                  {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              )}
              {joint && jointScore !== null && <button type="button" className="recovery-pill" onClick={addJointPain}>记录</button>}
            </div>
          </div>
          {(entry?.jointPain || []).length > 0 && (
            <p className="t-cap">已记不适：{entry.jointPain.map(j => `${j.joint} ${j.score}/10`).join(' · ')}</p>
          )}
        </div>
      )}
    </details>
  )
}
