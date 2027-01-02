import { useMemo, useRef, useState } from 'react'
import '../ux-today.css'

import { exactChoice, movementFamilies, visibleMovementChoice } from '../core/movementPresentation.js'
import { EQUIPMENT_BY_ID } from '../core/movements.js'
import { equipmentLabel } from '../core/equipment.js'
import { normalizeMovementSearchText } from '../core/movementAliases.js'
import { commonMovementRank, trainingSearchRank } from './movementPicker.js'
import { bodyCategoryShortLabel } from '../data/catalog.js'
import ChipGroup from './ChipGroup.jsx'
import Icon from './Icon.jsx'
import { Sheet } from './Sheet.jsx'

/**
 * 能不能拿这个词新建一个动作：非空、且选项里没有同名项（避免重名）。
 * 返回要新建的名字；不该新建时返回空串。
 */
export function createCandidate(query, options = []) {
  const name = String(query ?? '').trim()
  if (!name) return ''
  const clash = options.some((option) => [option.label, ...(option.aliases || [])].some(label => normalizeMovementSearchText(label) === normalizeMovementSearchText(name)))
  return clash ? '' : name
}

/** 通用目录可按部位/模糊词发现额外动作，旧地图的精确搜索规则保持不变。 */
export function filterPickerOptions(options, { query = '', filter = '', movementList = false, enabledArchives, value } = {}) {
  const text = query.trim().toLowerCase()
  const training = movementList && options.some(option=>option.trainingChoice)
  const matches = options.filter(option => {
    const discovering = option.genericDiscovery && Boolean(text || filter)
    return (!movementList || discovering || visibleMovementChoice(option, query, enabledArchives, value))
      && (!filter || option.category === filter || (movementList && exactChoice(option, text)))
      && (!text || (training ? trainingSearchRank(option,text)>0 : [option.label, option.sub, ...(option.aliases || []), ...(option.searchTerms || [])].filter(Boolean).join(' ').toLowerCase().includes(text)))
  })
  const recent = option => option.badge === '近期使用' || option.recentlyUsed === true ? 1 : 0
  if (training && text) return matches.sort((a,b)=>trainingSearchRank(b,text)-trainingSearchRank(a,text) || recent(b)-recent(a) || commonMovementRank(a)-commonMovementRank(b))
  if (training && filter) return matches.sort((a,b)=>recent(b)-recent(a) || commonMovementRank(a)-commonMovementRank(b))
  if (!text || !movementList) return matches
  return matches.sort((a, b) => Number(exactChoice(b, text)) - Number(exactChoice(a, text)))
}

/** For the shared training catalogue, prefer known actions over lookalike
 * custom rows without blocking an intentionally distinct new action. */
export function createPickerAction(query, options, { filter = '', movementList = false, enabledArchives, value } = {}) {
  const name = createCandidate(query, options)
  if (!String(query ?? '').trim()) return {name:'',kind:'none'}
  if (!movementList || !options.some(option => option.trainingChoice)) return {name,kind:name ? 'primary' : 'none'}
  const all = filterPickerOptions(options, {query,movementList,enabledArchives,value})
  const current = filter ? filterPickerOptions(options,{query,filter,movementList,enabledArchives,value}) : all
  if (all.length && !current.length) return {name:'',kind:'show-all'}
  if (!name) return {name:'',kind:'none'}
  return {name,kind:all.length ? 'secondary' : 'primary'}
}

/**
 * 通用底部选择器：全站不再用原生 <select>。
 * options: [{ value, label, sub?, badge?, category? }]；选项超过 8 条自动出搜索框；
 * filters 传入部位筛选胶囊；没有筛选胶囊但选项带 category 时按分组渲染。
 * 传入 onCreate 时支持新建：搜索框里打了没有同名项的名字，就出现一键「新建并选择」。
 * 先关弹层再回调，保证弹层栈不会把后开的弹层一起关掉。
 */
export default function PickerSheet({ title, options = [], value, onPick, onClose, open, filters = [], searchPlaceholder = '搜索', search, onCreate, movementList = false, enabledArchives }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [openedFamilies, setOpenedFamilies] = useState({})
  const searchRef = useRef(null)
  // 能新建时搜索框必须一直在：它就是新动作名字的输入框。
  const showSearch = onCreate ? true : (search ?? options.length > 8)
  const visible = useMemo(
    () => filterPickerOptions(options, {query, filter, movementList, enabledArchives, value}),
    [options, query, filter, movementList, enabledArchives, value],
  )
  const creation = onCreate ? createPickerAction(query, options, {filter,movementList,enabledArchives,value}) : {name:'',kind:'none'}
  const candidate = creation.name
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
  // Training and plan editors always use the established sheet/chips. Search
  // metadata is independent of the visual layout. Other consumers are unchanged.
  const trainingPicker = movementList && options.some(option => option.trainingChoice)
  const genericPicker = movementList && options.some(option => option.genericDiscovery && !option.trainingChoice)
  // When the search and action list already explain the task, use one toolbar.
  // Sheet still retains its accessible dialog name. Existing legacy sheets keep their header.
  const compactActionPicker = genericPicker && showSearch && title === '选择动作'
  const partItems = [{ value: '', label: '全部' }, ...filters.map((entry) => ({ value: entry, label: entry, shortLabel: bodyCategoryShortLabel(entry) }))]
  const pickPart = entry => setFilter(filter === entry ? '' : entry)
  // Preserve every option ID; disclose the equipment identity when otherwise
  // indistinguishable rows happen to share the same display label.
  const names = new Map()
  for (const option of options) {
    const key = normalizeMovementSearchText(option.label)
    names.set(key, (names.get(key) || 0) + 1)
  }
  const displaySub = option => {
    if (option.sub) return option.sub
    if (names.get(normalizeMovementSearchText(option.label)) < 2) return ''
    const itemId=option.equipmentId || (option.value?.startsWith('equipment:') ? option.value.slice(10) : '')
    const item=EQUIPMENT_BY_ID[itemId]
    return item ? equipmentLabel(item) : option.value?.startsWith('custom:') ? '自定义动作' : option.category || '独立动作'
  }
  const row = option => (
    <button type="button" className="list-row" disabled={option.disabled} onClick={() => { if (!option.disabled) choose(option.value) }}>
      <span className={"list-main" + (option.inline ? " picker-inline-option" : "")}>
        <span className={option.danger ? "list-title picker-danger" : "list-title"}>{option.label}</span>
        {displaySub(option) && <span className="t-sub">{displaySub(option)}</span>}
      </span>
      {option.badge && option.badge !== '近期使用' && <span className="tag">{option.badge}</span>}
      {option.value === value && <Icon name="check" size={18} className="is-picked" />}
    </button>
  )
  const list = visible.length === 0 ? (
    <p className="empty">{trainingPicker ? '没有找到匹配动作' : '没有匹配的选项'}</p>
  ) : (
    groups.map(([category, items]) => {
      const grouped = movementList && !query.trim() && !(filter && items.some(option => option.genericDiscovery))
      const families = grouped ? movementFamilies(items, { preferred: value, enabled: enabledArchives }) : items.map(primary => ({ key: primary.value, primary, variants: [] }))
      const main = families.filter(family => !family.additional)
      const renderFamily = family => {
        const expanded = Boolean(openedFamilies[family.key])
        if (!family.variants.length) return <li key={family.key}>{row(family.primary)}</li>
        return <li key={family.key}>
          <div className="movement-family-row">
            {row(family.primary)}
            {family.variants.length > 0 && <button type="button" className="text-btn movement-family-toggle" aria-expanded={expanded}
              aria-label={family.primary.label + '的动作变式'} onClick={() => setOpenedFamilies(prev => ({ ...prev, [family.key]: !expanded }))}>
              变式 <Icon name="chevronDown" size={14} />
            </button>}
          </div>
          {expanded && family.variants.length > 0 && <ul className="movement-variants">{family.variants.map(option => <li key={option.value}>{row(option)}</li>)}</ul>}
        </li>
      }
      return <div key={category || 'all'}>
        {category && <p className="t-cap picker-group">{category}</p>}
        <ul className="list-group picker-list sheet-flat-list">{main.map(renderFamily)}</ul>
      </div>
    })
  )
  // If a selected muscle hides known matches, offer those before making a duplicate.
  const createButton = creation.kind === 'show-all' ? (
    <button type="button" className="btn btn-primary picker-create" onClick={() => setFilter('')}>查看全部匹配动作</button>
  ) : candidate ? (
    <button type="button" className={creation.kind === 'secondary' ? 'btn text-btn picker-create' : 'btn btn-primary picker-create'} onClick={create}>
      {creation.kind === 'secondary' ? '新建动作' : '新建并选择'}
    </button>
  ) : null

  return (
    <Sheet open={open} onClose={onClose} label={title} className={[tall ? 'sheet-tall' : '', genericPicker ? 'ux-generic-picker' : '', trainingPicker ? 'ux-training-picker' : '', compactActionPicker ? 'ux-compact-action-picker' : ''].filter(Boolean).join(' ')}>
      {!compactActionPicker && <header className="sheet-head">
        <h2 className="t-head">{title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>}
      {tall ? (
        <>
          {/* 顶部固定工具区：不随列表滚动，搜索框与胶囊之间留出清楚的一档。 */}
          <div className="sheet-tools">
            {showSearch && (
              <div className={compactActionPicker ? "picker-search-row" : "picker-search-wrap"}><label className="picker-search">
                <Icon name="search" size={16} />
                <input ref={searchRef} className="input" type="search" value={query} placeholder={movementList && onCreate ? '搜索动作' : searchPlaceholder} aria-label={searchPlaceholder} onChange={(event) => setQuery(event.target.value)} />
                {/* 清空后把焦点还给输入框：软键盘不收起，可以接着打下一个词。 */}
                {query && (
                  <button type="button" className="icon-btn is-quiet" onClick={() => { setQuery(''); searchRef.current?.focus() }} aria-label="清空搜索">
                    <Icon name="close" size={16} />
                  </button>
                )}
              </label>{compactActionPicker && <button type="button" className="icon-btn picker-close" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>}</div>
            )}
            {filters.length > 0 && (
              genericPicker ? <div className="picker-parts-rail" role="group" aria-label="动作训练部位">
                {partItems.map(item => <button type="button" key={item.value} aria-label={item.label} aria-pressed={filter===item.value} onClick={() => pickPart(item.value)}>{item.shortLabel || item.label}</button>)}
              </div> : <ChipGroup label="动作训练部位" variant="parts" value={filter} onPick={pickPart} items={partItems} />
            )}
          </div>
          <div className={movementList ? "sheet-body movement-picker-body" : "sheet-body"}>{list}</div>
          {createButton && <div className="sheet-foot">{createButton}</div>}
        </>
      ) : (
        <div className={movementList ? "sheet-body movement-picker-body" : "sheet-body"}>{list}</div>
      )}
    </Sheet>
  )
}
