const baseName = peer => typeof peer?.name === 'string' && peer.name.trim() ? peer.name.trim() : '训练搭子'

/** Only add a visible distinguishing suffix for same-name authorized peers.
 * Account ID remains the authority; the suffix is just a label, never a lookup. */
export function buddyDisplayLabel(peer, peers = []) {
  const name = baseName(peer)
  const id = peer?.id
  if (typeof id !== 'string' || !id) return name
  const matching = [...new Set([id, ...(Array.isArray(peers) ? peers : [])
    .filter(p => (p?.allow === true || p?.allowForMe === true) && baseName(p) === name && typeof p.id === 'string' && p.id)
    .map(p => p.id)])].sort()
  if (matching.length === 1) return name
  let suffix = id.slice(-6)
  // Extremely rare equal suffixes: use a stable per-list distinction without
  // printing the complete account identifier or conflating two identities.
  if (matching.some(other => other !== id && other.slice(-6) === suffix)) suffix += `-${matching.indexOf(id) + 1}`
  return `${name}（编号 ${suffix}）`
}
