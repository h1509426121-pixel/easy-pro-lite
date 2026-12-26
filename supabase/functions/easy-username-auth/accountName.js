// A memorable permanent login name; never use this as a training owner ID.
// The same implementation is shared verbatim with the server-side handler.
export function normalizeAccountName(value) {
  if (typeof value !== 'string' || value.length > 160 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) return null
  const normalized = value.normalize('NFKC').trim().toLowerCase()
  const length = Array.from(normalized).length
  if (length < 2 || length > 20) return null
  // Require at least one Latin letter or Han character, keeping numeric V2
  // accounts in their existing namespace and avoiding phone-like ambiguity.
  if (!/^[a-z0-9_\-\p{Script=Han}]+$/u.test(normalized) || !/[a-z\p{Script=Han}]/u.test(normalized)) return null
  return normalized
}
export const accountNameValid = value => normalizeAccountName(value) !== null
