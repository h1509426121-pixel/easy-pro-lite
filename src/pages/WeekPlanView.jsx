import { useEffect, useMemo, useRef, useState } from 'react'

import Icon from '../components/Icon.jsx'
import { createCustomMovement } from '../components/createMovement.js'
import { movementPickerOptions } from '../components/movementPicker.js'
import PickerSheet from '../components/PickerSheet.jsx'
import { showToast } from '../components/toast.js'
import { DAY_NAMES, listDate, localDate, shortDate, weekDates, weekdayNumber } from '../core/date.js'
import { canonicalMovementId, movementOptions } from '../core/movements.js'
import { activeScheme, addScheme, dayOfWeek, renameScheme, saveSchemeDay, schemesOf, targetSets, uniqueDayMoves } from '../core/plans.js'
import { NO_RECOMMENDATION_TEXT, recommendationText } from '../data/movementRecommendations.js'
import { displayPlanNote, templateList } from '../data/planTemplates.js'
import { usePicker } from '../hooks/usePicker.js'
import { removeScheme, switchScheme, uniqueSchemeName } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7]

/** 目标组数与文字说明保持一致：改了组数，文字开头的「N 组」跟着变。 */
export function withTargetSets(move, count) {
  // 组数没有负的：数字键盘上误触「−」打出的负数直接忽略，保持原来的值。
  if (count < 0) return move
  const text = String(move.target ?? '')
  // 上限跟着输入框的 max 收口：超出 1–99 的组数会被判成无效而清空，说明里却还写着「100 组」。
  const valid = count ? Math.min(99, count) : 0
  const next = valid ? text.replace(/^(-?\d+)(\s*组)/, `${valid}$2`) : text
  return { targetSets: valid || undefined, target: next || (valid ? `${valid} 组` : '') }
}

/** 展示层轻量解析：「3 组 × 10–12 次（保留约 3 次余力）」→ { meta: '3 组 × 10–12 次', note: '保留约 3 次余力' }。 */
function parseTarget(move) {
  const [main, ...rest] = String(move.target ?? '').split('（')
  const note = rest.join('（').replace(/）$/, '').trim()
  const text = main.trim()
  const count = targetSets(move)
  if (!count) return { meta: text, note }
  const reps = text.replace(/^\d+\s*组\s*(?:×\s*)?/, '').trim()
  return { meta: [`${count} 组`, reps].filter(Boolean).join(' × '), note }
}

/** 每周计划：轻量方案头 + 7 天日历条 + 单日计划卡；点铅笔进入该日编辑（编辑时锁定横向切页）。 */
export default function WeekPlanView({ openPicker, openPlanImport }) {
  const { document, profile, commit, touch } = useStore()
  const picker = usePicker(openPicker)
  const schemes = schemesOf(document, profile.id)
  const scheme = activeScheme(document, profile.id)
  const moveOptions = useMemo(() => movementOptions(document.movements), [document.movements])
  const addOptions = useMemo(() => movementPickerOptions(moveOptions), [moveOptions])
  const today = localDate()
  const week = useMemo(() => weekDates(today), [today])
  const [weekday, setWeekday] = useState(() => weekdayNumber(today))
  const [editing, setEditing] = useState(null)
  const noteRef = useRef(null)
  const [nameDraft, setNameDraft] = useState(null)
  const [confirm, setConfirm] = useState(false)
  // 编辑态里有未保存改动时，切天 / 切方案 / 新建方案先停下来问一句，别把改动悄悄丢掉。
  const [pending, setPending] = useState(null)
  // AI 模板导入（整周 / 单日共用一个弹层）由 App 统一挂载并走弹层栈：返回键先关它，横滑也由 anyOpen 锁住。
  // 导入成功后退出编辑态：草稿是按旧方案那一天建的，留着的话「保存」会把旧内容写进刚换上的方案里。
  const openExchange = (config) =>
    openPlanImport?.({
      ...config,
      scheme,
      onImported: () => {
        setEditing(null)
        setPending(null)
      },
    })

  const rawDay = dayOfWeek(scheme, weekday)
  const moves = uniqueDayMoves(rawDay.moves)
  const day = { ...rawDay, moves }
  const visibleNote = displayPlanNote(day.note)
  const groupTotal = day.isFreeDay ? 0 : moves.reduce((sum, move) => sum + (targetSets(move) || 0), 0)
  // 编辑页顶部的「总组数」跟草稿走：加减组数时立刻更新，不等保存。
  const draftTotal = editing?.day.isFreeDay ? 0 : (editing?.day.moves || []).reduce((sum, move) => sum + (targetSets(move) || 0), 0)
  const dirty = editing ? JSON.stringify(editing.day) !== JSON.stringify(day) : false

  const reset = () => {
    setEditing(null)
    setConfirm(false)
    setNameDraft(null)
    setPending(null)
  }

  // 换了训练人就是另一套方案：编辑到一半的草稿、删除确认都不能带过去，否则「保存」会把旧档案的改动写进新档案。
  useEffect(() => {
    reset()
  }, [profile.id])

  // 日说明按内容自己长高：iOS Safari 不认 field-sizing: content，只能按 scrollHeight 手动同步。
  useEffect(() => {
    const node = noteRef.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${node.scrollHeight}px`
  }, [editing?.day.note, editing?.day.isFreeDay])

  const run = (action) => {
    setPending(null)
    if (action.type === 'close') { setEditing(null); return }
    if (action.type === 'exchange') { openExchange({ mode: 'day', weekday: editing.weekday }); return }
    if (action.type === 'day') {
      setEditing(null)
      setWeekday(action.index)
      return
    }
    if (action.type === 'scheme') {
      reset()
      commit(switchScheme(document, action.id))
      return
    }
    const { document: next, scheme: created } = addScheme(document, profile.id, action.key)
    // 与已有方案同名时自动加序号，否则下次启动会被「重复副本去重」删掉一套。
    const name = uniqueSchemeName(schemes, created.name)
    const named = name === created.name ? next : { ...next, plans: next.plans.map((plan) => (plan.id === created.id ? { ...plan, name } : plan)) }
    reset()
    commit(switchScheme(named, created.id))
  }

  const leave = (action) => {
    if (editing && dirty) setPending(action)
    else run(action)
  }

  const switchTo = (id) => leave({ type: 'scheme', id })

  const create = (templateKey) => leave({ type: 'template', key: templateKey })

  const saveName = () => {
    if (commit(renameScheme(document, scheme.id, nameDraft))) setNameDraft(null)
  }

  const remove = () => {
    reset()
    commit(removeScheme(document, scheme.id))
  }

  const patchDay = (fields) => setEditing((current) => ({ ...current, day: { ...current.day, ...fields } }))
  const patchMove = (index, fields) =>
    setEditing((current) => ({ ...current, day: { ...current.day, moves: current.day.moves.map((move, i) => (i === index ? { ...move, ...fields } : move)) } }))
  const dropMove = (index) => setEditing((current) => ({ ...current, day: { ...current.day, moves: current.day.moves.filter((_, i) => i !== index) } }))
  // 新建的动作此刻还不在 moveOptions 里（档案刚写入，下一帧才有），所以名字可以由调用方直接带上。
  // 组数沿用现有默认逻辑；推荐次数只在编辑行里展示，不写进计划数据，也不替用户编造目标文本。
  const addMove = (id, name = '') => {
    if (editing.day.moves.some((move) => canonicalMovementId(move.id) === canonicalMovementId(id))) {
      showToast('这个动作已在当天计划中，可直接调整组数')
      return
    }
    const option = moveOptions.find((entry) => entry.id === id)
    const label = option?.name || name
    if (label) patchDay({ moves: [...editing.day.moves, { id, name: label, targetSets: 3 }] })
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
      searchPlaceholder: '搜索动作，或输入新动作名称',
      onPick: addMove,
      // 新建自定义动作：写进档案并给云同步记一笔，然后直接加进当天计划。
      onCreate: (name) => {
        const created = createCustomMovement({ document, name, commit, touch })
        if (created) addMove(created.id, created.name)
      },
    })
  // 低频管理操作全部收进「更多」菜单。
  const openMenu = () => {
    const options = [
      { value: 'rename', label: '重命名方案' },
      { value: 'new', label: '从模板新建方案' },
      { value: 'ai', label: 'AI 模板导入', sub: '复制模板给 AI，再粘贴回来' },
    ]
    if (schemes.length > 1) options.push({ value: 'delete', label: '删除方案', sub: '删除后无法恢复' })
    picker.open({
      title: '方案管理',
      options,
      onPick: (action) => {
        if (action === 'rename') setNameDraft(scheme.name)
        else if (action === 'new') pickTemplate()
        else if (action === 'ai') openExchange({ mode: 'week', weekday })
        else setConfirm(true)
      },
    })
  }

  return (
    <div className="stack" data-editing={editing ? 'true' : undefined}>
      {/* 编辑当天时整页只留编辑内容：顶部就是「编辑计划」，方案头与日历条让位。 */}
      {!editing && (
        <>
          <section className="card">
            <div className="card-head">
              {schemes.length > 1 ? <button type="button" className="day-date" onClick={pickScheme} aria-label="当前生效方案">
                <span className="t-head">{scheme?.name || '无方案'}</span>
                <Icon name="chevronDown" size={14} />
              </button> : <span className="t-head">{scheme?.name || '无方案'}</span>}
              <span className="card-head-actions">
                {/* AI 模板导入只留在 ···（方案管理）菜单里：卡片头再放一个文字按钮是重复入口。 */}
                <button type="button" className="icon-btn is-quiet" onClick={openMenu} aria-label="方案管理"><Icon name="more" size={18} /></button>
              </span>
            </div>
            <p className="t-sub">{shortDate(week[1])} – {shortDate(week[7])}</p>
            {nameDraft !== null && (
              <div className="row">
                <input className="input" value={nameDraft} aria-label="方案名称" onChange={(event) => setNameDraft(event.target.value)} />
                <button type="button" className="btn btn-sm btn-primary" onClick={saveName}>保存名称</button>
                <button type="button" className="text-btn" onClick={() => setNameDraft(null)}>取消</button>
              </div>
            )}
            {confirm && (
              <div className="row wrap">
                <span className="t-sub">删除后无法恢复</span>
                <button type="button" className="text-btn is-danger is-confirm" onClick={remove}>确认删除</button>
                <button type="button" className="text-btn" onClick={() => setConfirm(false)}>取消</button>
              </div>
            )}
          </section>

          <div className="week-strip" role="tablist" aria-label="本周">
            {WEEKDAYS.map((index) => {
              const iso = week[index]
              const entry = dayOfWeek(scheme, index)
              const classes = ['week-day', entry.isFreeDay ? 'is-rest' : '', index === weekday ? 'is-active' : '', iso === today ? 'is-today' : ''].filter(Boolean).join(' ')
              return (
                <button key={index} type="button" role="tab" aria-selected={index === weekday} className={classes} onClick={() => leave({ type: 'day', index })}>
                  <span>{DAY_NAMES[index]}</span>
                  <strong>{Number(iso.slice(8))}</strong>
                  <i className="day-dot" aria-hidden="true" />
                </button>
              )
            })}
          </div>
        </>
      )}

      {editing ? (
        <>
          {/* 顶部：编辑计划 + 日期 + 关闭；方案头与日历条在编辑态让位。 */}
          <div className="editor-head">
            <div className="editor-head-text">
              <h3 className="t-title">编辑计划</h3>
              <p className="t-sub">{listDate(week[editing.weekday])} · {DAY_NAMES[editing.weekday]}</p>
            </div>
            <button type="button" className="icon-btn" onClick={() => leave({ type: 'close' })} aria-label="关闭编辑"><Icon name="close" size={18} /></button>
          </div>
          {/* 提示放在最上面：用户刚点的是日历条，视线就在这儿，放底部会被长表单挤出屏幕。 */}
          {pending && (
            <div className="row wrap">
              <span className="t-sub">当前修改未保存</span>
              <button type="button" className="text-btn is-danger is-confirm" onClick={() => run(pending)}>{pending.type === 'exchange' ? '继续导入' : '放弃修改'}</button>
              <button type="button" className="text-btn" onClick={() => setPending(null)}>继续编辑</button>
            </div>
          )}
          {/* 摘要卡：训练名称与动作数量在左，总组数在右；组数跟草稿走，加减时立刻更新。 */}
          {!editing.day.isFreeDay && <section className="card editor-summary">
            <div className="editor-summary-main">
              <strong className="t-head">{editing.day.title}</strong>
              <p className="day-meta">{editing.day.moves.length} 个动作</p>
            </div>
            <div className="editor-summary-total">
              <strong className="t-display">{draftTotal}</strong>
              <span className="t-cap">总组数</span>
            </div>
          </section>}

          {!editing.day.isFreeDay && (
            <section className="card">
              {/* 栏目标题与每一行共用同一套三栏网格：名称列、组数列、删除列上下对齐。 */}
              <div className="plan-cols">
                <span>训练动作</span>
                <span>组数</span>
              </div>
              <ul className="plan-moves">
                {editing.day.moves.map((move, index) => {
                  const sets = targetSets(move) ?? 0
                  const recommended = recommendationText(move.id)
                  return (
                    <li key={`${move.id}-${index}`}>
                      <div className="plan-move">
                        {/* 左：名称在上、推荐次数在下，同一左边缘；推荐值只是参考，不写进计划数据，也不改已有目标。 */}
                        <div className="plan-move-info">
                          <strong className="plan-edit-name">{move.name}</strong>
                          {recommended !== NO_RECOMMENDATION_TEXT && <span className="plan-recommend">{recommended}</span>}
                        </div>
                        {/* 中：减号 / 数字 / 加号合成一个等宽控件，各行左右边缘一致。 */}
                        <div className="sets-stepper">
                          <button type="button" className="step-btn" aria-label={`减少 ${move.name} 组数`} disabled={sets <= 1} onClick={() => patchMove(index, withTargetSets(move, sets - 1))}><Icon name="minus" size={18} /></button>
                          <input
                            className="input sets-input"
                            type="number"
                            inputMode="numeric"
                            min="1"
                            max="99"
                            value={targetSets(move) ?? ''}
                            aria-label={`${move.name} 目标组数`}
                            placeholder="组数"
                            onChange={(event) => patchMove(index, withTargetSets(move, Number.parseInt(event.target.value, 10) || 0))}
                          />
                          <button type="button" className="step-btn" aria-label={`增加 ${move.name} 组数`} disabled={sets >= 99} onClick={() => patchMove(index, withTargetSets(move, sets + 1))}><Icon name="plus" size={18} /></button>
                        </div>
                        {/* 右：删除固定在每行最右。 */}
                        <button type="button" className="icon-btn plan-drop" onClick={() => dropMove(index)} aria-label={`删除 ${move.name}`}><Icon name="close" size={16} /></button>
                      </div>
                    </li>
                  )
                })}
              </ul>
              <button type="button" className="text-btn plan-add" onClick={pickMove} aria-label="添加动作"><Icon name="plus" size={16} /> 添加动作</button>
            </section>
          )}

          {/* 标题 / 自由日 / 说明：留在列表卡下方、导入导出上方，不另起卡片。 */}
          <div className="editor-fields">
            {!editing.day.isFreeDay && <label className="field">
              <span>标题</span>
              <input className="input" value={editing.day.title} onChange={(event) => patchDay({ title: event.target.value })} />
            </label>}
            <label className="check">
              <input type="checkbox" checked={Boolean(editing.day.isFreeDay)} onChange={(event) => patchDay({ isFreeDay: event.target.checked })} />
              设为自由日
            </label>
            {!editing.day.isFreeDay && (
              <label className="field">
                <span>说明</span>
                {/* 多行自适应：说明常有一两句话，单行输入框会把后半句横向截掉。 */}
                <textarea ref={noteRef} className="input" rows={2} value={displayPlanNote(editing.day.note)} placeholder="可不填" onChange={(event) => patchDay({ note: event.target.value })} />
              </label>
            )}
          </div>

          {/* 单日 AI 模板只在周计划编辑里使用，替换每周对应的计划。 */}
          {!editing.day.isFreeDay && (
            <button type="button" className="text-btn editor-exchange" onClick={() => leave({ type: 'exchange' })} aria-label="导入/导出这一天">导入 / 导出</button>
          )}

          {/* 保存栏吸在面板底部：动作一多，滚到卡片底才看得到保存就太远了。 */}
          <div className="row editor-actions">
            <button type="button" className="btn btn-primary" onClick={saveDay}>保存计划</button>
          </div>
        </>
      ) : (
        <section key={weekday} className="card week-day-content">
          <div className="card-head">
            <div>
              <h3 className="t-head">{DAY_NAMES[weekday]} · {day.isFreeDay ? '自由日' : day.title}</h3>
              {!day.isFreeDay && <p className="day-meta">{moves.length} 个动作 · {groupTotal} 组</p>}
            </div>
            <button type="button" className="icon-btn is-quiet" onClick={() => setEditing({ weekday, day: structuredClone(day) })} aria-label={`编辑 ${DAY_NAMES[weekday]}`}>
              <Icon name="edit" size={18} />
            </button>
          </div>
          {visibleNote.trim() && <p className="t-sub day-plan-note">{visibleNote}</p>}
          {!day.isFreeDay && moves.length === 0 && <p className="t-sub">还没有动作</p>}
          {!day.isFreeDay && moves.length > 0 && (
            <ul className="plan-rows">
              {moves.map((move, index) => {
                const { meta, note } = parseTarget(move)
                return (
                  <li key={`${move.id}-${index}`}>
                    {index > 0 && <div className="line" aria-hidden="true" />}
                    <div className="plan-row">
                      <div className="plan-line">
                        <span className="plan-name">{move.name}</span>
                        <span className="plan-meta">{meta}</span>
                      </div>
                      {note && <p className="t-cap plan-note">{note}</p>}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {picker.current && <PickerSheet {...picker.current} open={picker.isOpen} onClose={picker.close} />}
    </div>
  )
}
