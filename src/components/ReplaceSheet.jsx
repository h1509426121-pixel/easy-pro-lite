import { shortDate } from '../core/date.js'
import Icon from './Icon.jsx'
import { alternatives, categoryLabel, categoryOf, displayName, locationText } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, describeSet, movementName } from '../core/movements.js'
import { useKeyboardInset } from '../hooks/useKeyboardInset.js'
import { useStore } from '../state/StoreContext.jsx'

/** 器材被占时的一键替换：同动作 > 同部位 > 同肌群，带位置编码与该人上次记录。 */
export default function ReplaceSheet({ ctx, onClose, onPick }) {
  const { document, profile } = useStore()
  const inset = useKeyboardInset()
  const current = EQUIPMENT_BY_ID[ctx.equipmentId]
  const list = alternatives(document.sets, { profileId: profile.id, movementId: ctx.movementId, equipmentId: ctx.equipmentId, mode: ctx.mode })

  return (
    <div className="sheet-backdrop">
      <section className="sheet" style={{ '--kb': `${inset}px` }} role="dialog" aria-modal="true" aria-label="换器械">
        <header className="sheet-head">
          <h2>换器械</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
        </header>
        <div className="sheet-body">
          <p className="muted">
            {ctx.title || movementName(ctx.movementId, document.movements)}：
            {current ? `${current.displayCode} ${displayName(current)}` : '当前未指定器械'} 有人占用时，选一台替代器械接着记。
          </p>
          {list.length === 0 ? (
            <p className="empty">没有找到可替代的器械</p>
          ) : (
            <ul className="option-list">
              {list.map(({ item, reason, last }) => (
                <li key={item.id}>
                  <button type="button" className="option" onClick={() => onPick(item.id)}>
                    <span className="code">{item.displayCode}</span>
                    <span className="option-main">
                      <strong>{displayName(item)}</strong>
                      <small>{reason} · {locationText(item) || categoryLabel(categoryOf(item))}</small>
                      <small>{last ? `上次 ${shortDate(last.day)}：${describeSet(last)}` : '该人暂无记录'}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}
