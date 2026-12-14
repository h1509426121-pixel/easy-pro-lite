import { useMemo, useState } from 'react'

import Icon from '../components/Icon.jsx'
import { DAY_NAMES } from '../core/date.js'
import { movementOptions } from '../core/movements.js'
import { activeScheme, addScheme, dayOfWeek, renameScheme, saveSchemeDay, schemesOf } from '../core/plans.js'
import { TEMPLATES, templateList } from '../data/planTemplates.js'
import { removeScheme, switchScheme } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7]

/** 目标组数与文字说明保持一致：改了组数，文字开头的「N 组」跟着变。 */
function withTargetSets(move, count) {
  const text = String(move.target ?? '')
  const next = count ? text.replace(/^(\d+)(\s*组)/, `${count}$2`) : text
  return { targetSets: count ?? undefined, target: next || (count ? `${count} 组` : '') }
}

/** 每周计划：多套方案管理 + 一键切换；点某天直接编辑标题、自由日、动作与目标组数。 */
export default function WeekPlanView() {
  const { document, profile, commit } = useStore()
  const schemes = schemesOf(document, profile.id)
  const scheme = activeScheme(document, profile.id)
  const options = useMemo(() => movementOptions(document.movements), [document.movements])
  const [templateKey, setTemplateKey] = useState('balanced')
  const [newMove, setNewMove] = useState('')
  const [editing, setEditing] = useState(null)
  const [nameDraft, setNameDraft] = useState(null)
  const [confirm, setConfirm] = useState(false)

  const switchTo = (id) => {
    setEditing(null)
    setConfirm(false)
    setNameDraft(null)
    commit(switchScheme(document, id))
  }

  const create = () => {
    const { document: next, scheme: created } = addScheme(document, profile.id, templateKey)
    setEditing(null)
    setConfirm(false)
    setNameDraft(null)
    commit(switchScheme(next, created.id))
  }

  const saveName = () => {
    if (commit(renameScheme(document, scheme.id, nameDraft))) setNameDraft(null)
  }

  const remove = () => {
    if (!confirm) {
      setConfirm(true)
      return
    }
    setConfirm(false)
    setEditing(null)
    setNameDraft(null)
    commit(removeScheme(document, scheme.id))
  }

  const patchDay = (fields) => setEditing((current) => ({ ...current, day: { ...current.day, ...fields } }))
  const patchMove = (index, fields) =>
    setEditing((current) => ({ ...current, day: { ...current.day, moves: current.day.moves.map((move, i) => (i === index ? { ...move, ...fields } : move)) } }))
  const dropMove = (index) => setEditing((current) => ({ ...current, day: { ...current.day, moves: current.day.moves.filter((_, i) => i !== index) } }))
  const addMove = () => {
    const option = options.find((entry) => entry.id === newMove)
    if (!option) return
    patchDay({ moves: [...editing.day.moves, { id: option.id, name: option.name, targetSets: 3, target: '3 组 × 10–12 次' }] })
    setNewMove('')
  }
  const saveDay = () => {
    if (commit(saveSchemeDay(document, scheme.id, editing.weekday, editing.day))) setEditing(null)
  }

  return (
    <div className="stack">
      <section className="card">
        <h3>当前方案</h3>
        <select className="input" value={scheme?.id || ''} aria-label="当前生效方案" onChange={(event) => switchTo(event.target.value)}>
          {schemes.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{entry.active ? '（生效中）' : ''}</option>)}
        </select>
        <div className="row wrap">
          {nameDraft === null ? (
            <button type="button" className="btn btn-ghost" onClick={() => setNameDraft(scheme.name)}>重命名</button>
          ) : (
            <>
              <input className="input" value={nameDraft} aria-label="方案名称" onChange={(event) => setNameDraft(event.target.value)} />
              <button type="button" className="btn btn-primary" onClick={saveName}>保存名称</button>
            </>
          )}
          <button type="button" className="btn btn-danger" disabled={schemes.length < 2} onClick={remove}>{confirm ? '确认删除' : '删除方案'}</button>
        </div>
        <div className="row">
          <select className="input" value={templateKey} aria-label="从模板新建方案" onChange={(event) => setTemplateKey(event.target.value)}>
            {templateList().map((template) => <option key={template.key} value={template.key}>{template.name}</option>)}
          </select>
          <button type="button" className="btn btn-ghost" onClick={create}>新建并切换</button>
        </div>
        <p className="muted">{TEMPLATES[templateKey].description}</p>
      </section>

      {editing && (
        <section className="card editor">
          <h3>{DAY_NAMES[editing.weekday]} · 编辑</h3>
          <label className="field">
            <span>标题</span>
            <input className="input" value={editing.day.title} onChange={(event) => patchDay({ title: event.target.value })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={Boolean(editing.day.isFreeDay)} onChange={(event) => patchDay({ isFreeDay: event.target.checked })} />
            设为自由日
          </label>
          {!editing.day.isFreeDay && (
            <>
              <label className="field">
                <span>说明</span>
                <input className="input" value={editing.day.note || ''} onChange={(event) => patchDay({ note: event.target.value })} />
              </label>
              <ul className="plan-moves">
                {editing.day.moves.map((move, index) => (
                  <li key={`${move.id}-${index}`}>
                    <strong>{move.name}</strong>
                    <div className="row">
                      <input
                        className="input sets-input"
                        type="number"
                        inputMode="numeric"
                        min="1"
                        max="99"
                        value={move.targetSets ?? ''}
                        aria-label={`${move.name} 目标组数`}
                        placeholder="组数"
                        onChange={(event) => patchMove(index, withTargetSets(move, Number.parseInt(event.target.value, 10) || 0))}
                      />
                      <input className="input" value={move.target ?? ''} aria-label={`${move.name} 目标说明`} placeholder="目标说明" onChange={(event) => patchMove(index, { target: event.target.value })} />
                      <button type="button" className="icon-btn" onClick={() => dropMove(index)} aria-label={`删除 ${move.name}`}><Icon name="close" size={18} /></button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="row">
                <select className="input" value={newMove} aria-label="添加动作" onChange={(event) => setNewMove(event.target.value)}>
                  <option value="">添加动作…</option>
                  {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                </select>
                <button type="button" className="btn btn-ghost" disabled={!newMove} onClick={addMove}>添加</button>
              </div>
            </>
          )}
          <div className="row">
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>取消</button>
            <button type="button" className="btn btn-primary" onClick={saveDay}>保存</button>
          </div>
        </section>
      )}

      {WEEKDAYS.map((weekday) => {
        const day = dayOfWeek(scheme, weekday)
        return (
          <section className="card" key={weekday}>
            <div className="card-head">
              <h3>{DAY_NAMES[weekday]} · {day.title}</h3>
              <button type="button" className="btn btn-ghost" onClick={() => setEditing({ weekday, day: structuredClone(day) })}>编辑</button>
            </div>
            {day.isFreeDay ? (
              <p className="muted">自由日</p>
            ) : (
              <p className="muted">{day.moves.map((move) => `${move.name}${move.target ? `（${move.target}）` : ''}`).join('、') || '还没有动作'}</p>
            )}
          </section>
        )
      })}
    </div>
  )
}
