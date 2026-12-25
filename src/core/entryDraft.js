// Native number fields can report value === '' both for an intentional clear and
// for an unfinished token ("-", "e"). Keep the latter distinct until corrected.
const INVALID_INPUT = '__invalid_numeric_input__'
export const inputDraftValue = input => input.validity?.badInput ? INVALID_INPUT : input.value
export const displayedInput = draft => draft === INVALID_INPUT ? '' : draft

/** null = intentionally blank; NaN = entered but invalid. Never round or truncate. */
export function parseEntryNumber(raw, integer = false) {
  if (raw == null || String(raw).trim() === '') return null
  const text = String(raw).trim()
  if (!(integer ? /^-?\d+$/ : /^-?(?:\d+(?:\.\d*)?|\.\d+)$/).test(text)) return NaN
  const value = Number(text)
  return (integer ? Number.isSafeInteger(value) : Number.isFinite(value)) ? value : NaN
}

// Records in the document are immutable JSON. Compare values rather than object
// identity/timestamps: a no-op pull recreates objects, and not all backups have clocks.
export function sameEntry(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameEntry(a[key], b[key]))
}
export const conflictMessage = '这条记录已在其他位置更改或删除，未保存。请关闭后重新打开。'
