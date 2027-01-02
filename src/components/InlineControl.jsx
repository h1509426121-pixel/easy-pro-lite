import Icon from './Icon.jsx'

// Keep the native select for WebView, accessibility and the existing change
// handler; align its presentation with the app's normal form fields.
export function InlineSelect({ children, className = '', ...props }) {
  return <span className={'inline-select ' + className}>
    <select className="input" {...props}>{children}</select>
    <Icon name="chevronDown" size={14} />
  </span>
}

// Same visible check indicator for a row button and a native checkbox.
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
