// 全部选项使用真实按钮：短标签紧凑排列、长标签自动换行，无横滑或隐藏选项。
export default function ChipGroup({ label, items, value, onPick, variant = 'wrap' }) {
  if (!items.length) return null
  const count = items.length
  const columns = variant === 'parts'
    ? { '--chip-cols': Math.min(count, count > 6 ? 4 : 6), '--chip-wide-cols': count }
    : variant === 'metrics'
      ? { '--chip-cols': Math.min(count, 3), '--chip-wide-cols': count }
      : undefined
  return (
    <div className={`chips chips--${variant}`} role="group" aria-label={label} style={columns}>
      {items.map((item) => {
        const active = item.value === value
        return (
          <button
            key={item.value}
            type="button"
            className={active ? 'chip is-active' : 'chip'}
            aria-label={item.label}
            aria-pressed={active}
            onClick={() => onPick(item.value)}
          >{item.shortLabel || item.label}</button>
        )
      })}
    </div>
  )
}
