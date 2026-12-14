import { shortDate } from '../core/date.js'
import Icon from './Icon.jsx'
import { alternatives, categoryLabel, categoryOf, displayName, locationText } from '../core/equipment.js'
import { EQUIPMENT_BY_ID, canonicalMovementId, describeSet } from '../core/movements.js'
import { useKeyboardInset } from '../hooks/useKeyboardInset.js'
import { useStore } from '../state/StoreContext.jsx'

/** 器材被占时的一键替换：同动作 > 同部位 > 同肌群，带位置编码与该人上次记录。 */
export default function ReplaceSheet({ ctx, onClose, onPick }) {
  const { document, profile } = useStore()
  const inset = useKeyboardInset()
  const current = EQUIPMENT_BY_ID[ctx.equipmentId]
  const list = alternatives(document.sets, { profileId: profile.id, movementId: ctx.movementId, equipmentId: ctx.equipmentId, mode: ctx.mode })
  const movement = canonicalMovementId(ctx.movementId)
  // 「上次」只认同一动作、同一计重方式的记录：候选器械上别的动作的成绩摆在这里会误导人。
  const sameMove = (set) => canonicalMovementId(set.movementId) === movement && (!ctx.mode || set.mode === ctx.mode)

  return (
    <div className="sheet-backdrop">
      <section className="sheet" style={{ '--kb': `${inset}px` }} role="dialog" aria-modal="true" aria-label="换器械">
        <header className="sheet-head">
          <h2 className="t-head">换器械</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
        </header>
        <div className="sheet-body">
          <p className="t-sub">当前：{current ? `${current.displayCode} ${displayName(current)}` : '未指定器械'}</p>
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
                      {last && sameMove(last) && <small>{`上次 ${shortDate(last.day)}：${describeSet(last)}`}</small>}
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
