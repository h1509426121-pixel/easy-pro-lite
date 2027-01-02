import Icon from './Icon.jsx'

// Present the same native-style field used by the existing training forms;
// its choices go through App's shared modal stack, never a platform-specific menu.
export function ChoiceField({ label, value, display, className = '', disabled, onClick }) {
  return <button type="button" className={'picker-btn inline-choice '+className}
    aria-label={label+'，'+display} aria-haspopup="dialog" data-choice-value={value??''}
    disabled={disabled} onClick={onClick}>
    <span className="picker-label">{display}</span>
    <Icon name="chevronDown" size={14}/>
  </button>
}

export function Checkmark({ checked, className = '' }) {
  return <span className={'secondary-checkmark '+className} aria-hidden="true">
    {checked && <Icon name="check" size={16}/>}
  </span>
}

export function CheckRow({ label, checked, onChange, disabled }) {
  return <label className="check secondary-check-row">
    <span>{label}</span>
    <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange}/>
    <Checkmark checked={checked}/>
  </label>
}
