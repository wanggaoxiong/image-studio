// Prefix/suffix fingerprints can collide for two PNGs with identical headers and lengths.
// On an insecure LAN without Web Crypto, resend full bytes rather than guessing a pointer.
export async function imageIdentity(value) {
  if (!globalThis.crypto?.subtle) return null
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

export async function deflateKnownServerBlobs(node, blobMap) {
  if (!blobMap?.size) return node
  if (typeof node === 'string' && node.startsWith('data:image/')) {
    return blobMap.get(await imageIdentity(node)) || node
  }
  if (Array.isArray(node)) return Promise.all(node.map(item => deflateKnownServerBlobs(item, blobMap)))
  if (node && typeof node === 'object') {
    const entries = await Promise.all(Object.entries(node).map(async ([key, item]) => [key, await deflateKnownServerBlobs(item, blobMap)]))
    return Object.fromEntries(entries)
  }
  return node
}
