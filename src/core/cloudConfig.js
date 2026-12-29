// Do not reflect invalid input in these helpers or errors: callers may have
// accidentally pasted a server credential instead of a public client key.
export function safeCloudEndpoint(value) {
  if (typeof value !== 'string' || !/^https:\/\/[^/\\]/i.test(value) || /[\s\u0000-\u001f\u007f\\?#]/u.test(value)) return ''
  try {
    const url = new URL(value)
    const authority = value.match(/^https:\/\/([^/]+)/i)?.[1]
    return url.protocol === 'https:' && url.hostname && !url.username && !url.password && !authority?.includes('@') ? value : ''
  } catch { return '' }
}

export const normalizeCloudEndpoint = value =>
  typeof value === 'string' ? value.trim().replace(/\/+$/, '') : ''


function isServerKey(value) {
  // Modern Supabase server credentials and legacy privileged JWTs are not
  // client keys. Decoding a JWT is only a local rejection check, not auth.
  if (/^sb_secret_/i.test(value)) return true
  const parts = value.split('.')
  if (parts.length !== 3) return false
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
    return typeof payload?.role === 'string' && payload.role.toLowerCase() === 'service_role'
  } catch { return false }
}

export function safePublicKey(value) {
  // Preserve previously supported opaque/custom public-client keys. Require a
  // legal visible-ASCII header value, not a specific key-generation format.
  return typeof value === 'string' && /^[\x21-\x7e]+$/.test(value) && !isServerKey(value) ? value : ''
}

export function validateCloudConfig({ endpoint, anonKey } = {}) {
  if (!safeCloudEndpoint(endpoint)) return '同步地址须使用有效的 HTTPS 地址，不含账号、密码、查询参数或片段'
  if (!safePublicKey(anonKey)) return '请填写公开客户端密钥（匿名或 Publishable），不要使用服务器私密密钥'
  return ''
}
