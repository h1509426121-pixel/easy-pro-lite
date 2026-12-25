import Icon from './Icon.jsx'
import { Sheet } from './Sheet.jsx'
import TrainingBuddies from './TrainingBuddies.jsx'

export const TRAINING_BUDDY_SELECTOR_LAYER = 'training-buddy-selector'

/**
 * Standalone selector for the future authenticated training-buddy flow.
 * The parent owns layer mounting, authenticated service, and local profile writes.
 * A remote buddy action never calls onSelect; no peer record is added to profiles.
 * onSelect may return false if a local profile change could not be persisted.
 */
export default function TrainingBuddySelector({
  profiles = [], currentId, onSelect, service, open, onClose, layers,
  layerId = TRAINING_BUDDY_SELECTOR_LAYER,
}) {
  const visible = open ?? layers?.isOpen?.(layerId)
  const close = onClose || (() => layers?.close?.(layerId))
  const local = Array.isArray(profiles)
    ? profiles.filter(person => typeof person?.id === 'string' && person.id && typeof person.name === 'string')
    : []
  const select = id => {
    if (visible === false || !local.some(person => person.id === id)) return
    if (id === currentId || onSelect?.(id) !== false) close()
  }
  return (
    <Sheet open={visible} onClose={close} label="选择训练人">
      <header className="sheet-head">
        <h2 className="t-head">选择训练人</h2>
        <button type="button" className="icon-btn" onClick={close} aria-label="关闭"><Icon name="close" size={18} /></button>
      </header>
      <div className="sheet-body stack">
        <section className="group">
          <h3 className="t-sub group-title">本机训练人</h3>
          <ul className="list-group">
            {local.map(person => (
              <li key={person.id}>
                <button type="button" className="list-row" onClick={() => select(person.id)} disabled={person.id !== currentId && !onSelect}
                  aria-label={'切换训练人：' + (person.name || '未命名')} aria-current={person.id === currentId ? 'true' : undefined}>
                  <span className="avatar" aria-hidden="true">{[...(person.name || '?')][0]}</span>
                  <span className="list-main"><span className="list-title">{person.name || '未命名'}</span></span>
                  {person.id === currentId && <><span className="list-side">当前</span><Icon name="check" size={18} className="is-picked" /></>}
                </button>
              </li>
            ))}
            {!local.length && <li><p className="list-row t-sub">暂无本机训练人</p></li>}
          </ul>
        </section>
        <TrainingBuddies service={service} />
      </div>
    </Sheet>
  )
}
