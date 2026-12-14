import { useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { useKeyboardInset } from '../hooks/useKeyboardInset.js'
import Icon from './Icon.jsx'

/**
 * 通用底部选择器：全站不再用原生 <select>。
 * options: [{ value, label, sub?, badge?, category? }]；选项超过 8 条自动出搜索框；
 * filters 传入部位筛选胶囊；没有筛选胶囊但选项带 category 时按分组渲染。
 * 先关弹层再回调，保证弹层栈不会把后开的弹层一起关掉。
 */
export default function PickerSheet({ title, options = [], value, onPick, onClose, filters = [], searchPlaceholder = '搜索', search }) {
  const inset = useKeyboardInset()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const searchRef = useRef(null)
  const showSearch = search ?? options.length > 8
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

  const sheet = (
    <div className="sheet-backdrop">
      <section className="sheet" style={{ '--kb': `${inset}px` }} role="dialog" aria-modal="true" aria-label={title}>
        <header className="sheet-head">
          <h2 className="t-head">{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
        </header>
        <div className="sheet-body">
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
          {visible.length === 0 ? (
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
          )}
        </div>
      </section>
    </div>
  )
  // 挂到 body：弹层是 position: fixed，落在带 transform 的轨道里会被甩出视口。
  return typeof document === 'undefined' ? sheet : createPortal(sheet, document.body)
}
