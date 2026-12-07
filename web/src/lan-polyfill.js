// Polyfill `crypto.randomUUID()` on non-HTTPS LAN origins (e.g. http://192.168.x.x:8798)
// where browsers restrict `[SecureContext]` randomUUID while still providing `crypto.getRandomValues`.
if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID !== 'function' && typeof globalThis.crypto.getRandomValues === 'function') {
  globalThis.crypto.randomUUID = function randomUUIDPolyfill() {
    const bytes = new Uint8Array(16)
    globalThis.crypto.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
  }
}
