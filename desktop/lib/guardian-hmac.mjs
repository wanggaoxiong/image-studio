import crypto from 'node:crypto'

export function signGuardianRequest(secret, timestamp, method, pathname, bodyText = '') {
  const payload = `${timestamp}.${String(method || 'GET').toUpperCase()}.${pathname}.${bodyText}`
  return crypto.createHmac('sha256', String(secret || '')).update(payload).digest('hex')
}

export function verifyGuardianSignature(secret, timestamp, signature, method, pathname, bodyText = '', nowMs = Date.now()) {
  if (!secret || !timestamp || !signature) return false
  const ts = Number(timestamp)
  if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > 300_000) return false
  const expected = Buffer.from(signGuardianRequest(secret, String(timestamp), method, pathname, bodyText), 'utf8')
  const actual = Buffer.from(String(signature), 'utf8')
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
}
