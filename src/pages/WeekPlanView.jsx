import { useMemo, useState } from 'react'

import Icon from '../components/Icon.jsx'
import { movementPickerOptions } from '../components/movementPicker.js'
import PickerSheet from '../components/PickerSheet.jsx'
import { DAY_NAMES } from '../core/date.js'
import { movementOptions } from '../core/movements.js'
import { activeScheme, addScheme, dayOfWeek, renameScheme, saveSchemeDay, schemesOf } from '../core/plans.js'
import { templateList } from '../data/planTemplates.js'
import { usePicker } from '../hooks/usePicker.js'
import { removeScheme, switchScheme } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7]

/** 目标组数与文字说明保持一致：改了组数，文字开头的「N 组」跟着变。 */
function withTargetSets(move, count) {
  const text = String(move.target ?? '')
  const next = count ? text.replace(/^(\d+)(\s*组)/, `${count}$2`) : text
  return { targetSets: count ?? undefined, target: next || (count ? `${count} 组` : '') }
}

/** 展示层轻量解析：「3 组 × 10–12 次（保留约 3 次余力）」→ { meta: '3组 · 10–12次', note: '保留约 3 次余力' }。 */
function parseTarget(move) {
  const [main, ...rest] = String(move.target ?? '').split('（')
  const note = rest.join('（').replace(/）$/, '').trim()
  const [sets, reps] = main.split('×').map((part) => part.trim().replace(/\s+/g, ''))
  const fallback = Number.isInteger(move.targetSets) ? `${move.targetSets}组` : ''
  return { meta: [sets || fallback, reps].filter(Boolean).join(' · '), note }
}

/** 每周计划：方案栏（切换 / 重命名 / 新建 / 删除）+ 7 天结构化动作行；点某天直接编辑。 */
export default function WeekPlanView({ openPicker }) {
  const { document, profile, commit } = useStore()
  const picker = usePicker(openPicker)
  const schemes = schemesOf(document, profile.id)
  const scheme = activeScheme(document, profile.id)
  const moveOptions = useMemo(() => movementOptions(document.movements), [document.movements])
  const addOptions = useMemo(() => movementPickerOptions(moveOptions), [moveOptions])
  const [editing, setEditing] = useState(null)
  const [nameDraft, setNameDraft] = useState(null)
  const [confirm, setConfirm] = useState(false)

  const reset = () => {
    setEditing(null)
    setConfirm(false)
    setNameDraft(null)
  }

  const switchTo = (id) => {
    reset()
    commit(switchScheme(document, id))
  }

  const create = (templateKey) => {
    const { document: next, scheme: created } = addScheme(document, profile.id, templateKey)
    reset()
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
    reset()
    commit(removeScheme(document, scheme.id))
  }

  const patchDay = (fields) => setEditing((current) => ({ ...current, day: { ...current.day, ...fields } }))
  const patchMove = (index, fields) =>
    setEditing((current) => ({ ...current, day: { ...current.day, moves: current.day.moves.map((move, i) => (i === index ? { ...move, ...fields } : move)) } }))
  const dropMove = (index) => setEditing((current) => ({ ...current, day: { ...current.day, moves: current.day.moves.filter((_, i) => i !== index) } }))
  const addMove = (id) => {
    const option = moveOptions.find((entry) => entry.id === id)
    if (option) patchDay({ moves: [...editing.day.moves, { id: option.id, name: option.name, targetSets: 3, target: '3 组 × 10–12 次' }] })
  }
  const saveDay = () => {
    if (commit(saveSchemeDay(document, scheme.id, editing.weekday, editing.day))) setEditing(null)
  }

  const pickScheme = () =>
    picker.open({
      title: '切换方案',
      value: scheme?.id || '',
      options: schemes.map((entry) => ({ value: entry.id, label: entry.name, badge: entry.active ? '生效中' : '' })),
      onPick: switchTo,
    })
  const pickTemplate = () =>
    picker.open({
      title: '从模板新建方案',
      options: templateList().map((template) => ({ value: template.key, label: template.name, sub: template.description })),
      onPick: create,
    })
  const pickMove = () =>
    picker.open({
      title: '添加动作',
      options: addOptions.items,
      filters: addOptions.filters,
      searchPlaceholder: '搜索动作',
      onPick: addMove,
    })

  return (
    <div className="stack" data-editing={editing ? 'true' : undefined}>
      <section className="card">
        <h3 className="t-head">当前方案</h3>
        <div className="row">
          <button type="button" className="picker-btn" onClick={pickScheme} aria-label="当前生效方案">
            <span className="picker-label">{scheme?.name || '无方案'}</span>
            <Icon name="chevron" size={16} />
          </button>
        </div>
        {nameDraft === null ? (
          <div className="row wrap">
            <button type="button" className="text-btn" onClick={() => setNameDraft(scheme.name)}>重命名</button>
            <button type="button" className="text-btn" onClick={pickTemplate}>新建</button>
            <button type="button" className={confirm ? 'text-btn is-confirm' : 'text-btn is-danger'} disabled={schemes.length < 2} onClick={remove}>{confirm ? '确认删除' : '删除方案'}</button>
          </div>
        ) : (
          <div className="row">
            <input className="input" value={nameDraft} aria-label="方案名称" onChange={(event) => setNameDraft(event.target.value)} />
            <button type="button" className="btn btn-sm btn-primary" onClick={saveName}>保存名称</button>
            <button type="button" className="text-btn" onClick={() => setNameDraft(null)}>取消</button>
          </div>
        )}
      </section>

      {editing && (
        <section className="card editor">
          <h3 className="t-head">{DAY_NAMES[editing.weekday]} · 编辑</h3>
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
                <button type="button" className="picker-btn" onClick={pickMove} aria-label="添加动作">
                  <span className="picker-label picker-placeholder"><Icon name="plus" size={16} /> 添加动作</span>
                  <Icon name="chevron" size={16} />
                </button>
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
              <h3 className="t-head">{DAY_NAMES[weekday]} · {day.isFreeDay ? '自由日' : day.title}</h3>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setConfirm(false); setNameDraft(null); setEditing({ weekday, day: structuredClone(day) }) }}>编辑</button>
            </div>
            {day.isFreeDay ? (
              <p className="t-sub">今天休息，想练就自由加练。</p>
            ) : day.moves.length === 0 ? (
              <p className="t-sub">还没有动作</p>
            ) : (
              <ul className="plan-rows">
                {day.moves.map((move, index) => {
                  const { meta, note } = parseTarget(move)
                  return (
                    <li key={`${move.id}-${index}`}>
                      {index > 0 && <div className="line" aria-hidden="true" />}
                      <div className="plan-row">
                        <div className="plan-line">
                          <span className="plan-name">{move.name}</span>
                          {meta && <span className="plan-meta">{meta}</span>}
                        </div>
                        {note && <p className="t-cap plan-note">{note}</p>}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )
      })}

      {picker.current && <PickerSheet {...picker.current} onClose={picker.close} />}
    </div>
  )
}
