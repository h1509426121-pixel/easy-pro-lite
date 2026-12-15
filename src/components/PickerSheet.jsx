import { useMemo, useRef, useState } from 'react'

import Icon from './Icon.jsx'
import { Sheet } from './Sheet.jsx'

/**
 * 能不能拿这个词新建一个动作：非空、且选项里没有同名项（避免重名）。
 * 返回要新建的名字；不该新建时返回空串。
 */
export function createCandidate(query, options = []) {
  const name = String(query ?? '').trim()
  if (!name) return ''
  const clash = options.some((option) => String(option.label ?? '').trim().toLowerCase() === name.toLowerCase())
  return clash ? '' : name
}

/**
 * 通用底部选择器：全站不再用原生 <select>。
 * options: [{ value, label, sub?, badge?, category? }]；选项超过 8 条自动出搜索框；
 * filters 传入部位筛选胶囊；没有筛选胶囊但选项带 category 时按分组渲染。
 * 传入 onCreate 时支持新建：搜索框里打了没有同名项的名字，就出现一键「新增并选择 “xxx”」。
 * 先关弹层再回调，保证弹层栈不会把后开的弹层一起关掉。
 */
export default function PickerSheet({ title, options = [], value, onPick, onClose, open, filters = [], searchPlaceholder = '搜索', search, onCreate }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const searchRef = useRef(null)
  // 能新建时搜索框必须一直在：它就是新动作名字的输入框。
  const showSearch = onCreate ? true : (search ?? options.length > 8)
  const candidate = onCreate ? createCandidate(query, options) : ''
  const visible = useMemo(() => {
    const text = query.trim().toLowerCase()
    return options.filter((option) => (!filter || option.category === filter) && (!text || `${option.label} ${option.sub || ''}`.toLowerCase().includes(text)))
  }, [options, query, filter])
  const groups = useMemo(() => {
    if (filters.length) return [['', visible]]
    const map = new Map()
    for (const option of visible) {
      const key = option.category || ''
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(option)
    }
    return [...map]
  }, [visible, filters.length])
  const choose = (picked) => {
    onClose()
    onPick(picked)
  }
  const create = () => {
    if (!candidate) return
    onClose()
    onCreate(candidate)
  }

  // 带搜索或部位筛选的选择器固定成三段（顶部工具区 / 中间滚动区 / 底部操作栏）：
  // 切任何部位，弹窗、胶囊条与「新增动作」都纹丝不动，不会随列表条数上下跳。
  const tall = showSearch || filters.length > 0
  const list = visible.length === 0 ? (
    <p className="empty">没有匹配的选项</p>
  ) : (
    groups.map(([category, items]) => (
      <div key={category || 'all'}>
        {category && <p className="t-cap picker-group">{category}</p>}
        <ul className="list-group picker-list">
          {items.map((option) => (
            <li key={option.value}>
              <button type="button" className="list-row" onClick={() => choose(option.value)}>
                <span className="list-main">
                  <span className="list-title">{option.label}</span>
                  {option.sub && <span className="t-sub">{option.sub}</span>}
                </span>
                {option.badge && <span className="tag">{option.badge}</span>}
                {option.value === value && <Icon name="check" size={18} className="is-picked" />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    ))
  )
  // 新建入口常驻在底部操作栏：没打字时把焦点送进搜索框；打了没有同名项的名字就直接一键新建并选中。
  const createButton = !onCreate ? null : candidate ? (
    <button type="button" className="btn btn-ghost picker-create" onClick={create}>{`新增并选择 “${candidate}”`}</button>
  ) : (
    <button type="button" className="btn btn-ghost picker-create" onClick={() => searchRef.current?.focus()}><Icon name="plus" size={16} /> 新增动作</button>
  )

  return (
    <Sheet open={open} onClose={onClose} label={title} className={tall ? 'sheet-tall' : ''}>
      <header className="sheet-head">
        <h2 className="t-head">{title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      {tall ? (
        <>
          {/* 顶部固定工具区：不随列表滚动，搜索框与胶囊之间留出清楚的一档。 */}
          <div className="sheet-tools">
            {showSearch && (
              <label className="picker-search">
                <Icon name="search" size={16} />
                <input ref={searchRef} className="input" type="search" value={query} placeholder={searchPlaceholder} aria-label={searchPlaceholder} onChange={(event) => setQuery(event.target.value)} />
                {/* 清空后把焦点还给输入框：软键盘不收起，可以接着打下一个词。 */}
                {query && (
                  <button type="button" className="icon-btn is-quiet" onClick={() => { setQuery(''); searchRef.current?.focus() }} aria-label="清空搜索">
                    <Icon name="close" size={16} />
                  </button>
                )}
              </label>
            )}
            {filters.length > 0 && (
              <div className="chips">
                <button type="button" className={filter ? 'chip' : 'chip is-active'} onClick={() => setFilter('')}>全部</button>
                {filters.map((entry) => (
                  <button key={entry} type="button" className={filter === entry ? 'chip is-active' : 'chip'} onClick={() => setFilter(filter === entry ? '' : entry)}>{entry}</button>
                ))}
              </div>
            )}
          </div>
          <div className="sheet-body">{list}</div>
          {createButton && <div className="sheet-foot">{createButton}</div>}
        </>
      ) : (
        <div className="sheet-body">{list}</div>
      )}
    </Sheet>
  )
}
