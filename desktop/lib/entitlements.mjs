import { createPublicKey, verify } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const DAY = 86_400_000
function deny(message, status = 400) { throw Object.assign(new Error(message), { status }) }

// Signed envelopes are issued outside Studio. No signing key is distributed to customers.
export function inspectLicense(envelope, publicKey, now = Date.now()) {
  const key = createPublicKey(publicKey)
  if (key.asymmetricKeyType !== 'ed25519' || typeof envelope?.payload !== 'string' ||
      !verify(null, Buffer.from(envelope.payload), key, Buffer.from(envelope.signature || '', 'base64'))) deny('授权签名无效')
  const { product, edition, expiresAt, subject } = JSON.parse(envelope.payload)
  if (product !== 'image-studio' || !['pro', 'enterprise'].includes(edition) || !subject ||
      (expiresAt !== null && !Number.isFinite(Date.parse(expiresAt)))) deny('授权内容不完整')
  return { edition, expiresAt, status: expiresAt === null || Date.parse(expiresAt) > now ? 'active' : 'expired' }
}
export function desktopLicense(root, publicKey) {
  if (!publicKey) return { status: 'community' }
  try { return inspectLicense(JSON.parse(fs.readFileSync(path.join(root, 'studio-license.json'), 'utf8')), publicKey) }
  catch { return { status: 'invalid' } }
}

export function subscription(db, workspaceId, now = Date.now()) {
  const row = db.prepare('SELECT ends_at AS endsAt, grace_until AS graceUntil FROM service_periods WHERE workspace_id=? ORDER BY id DESC LIMIT 1').get(workspaceId)
  if (!row) return { status: 'unmanaged' } // No automatic expiry for existing accounts.
  return { ...row, status: now < row.endsAt ? 'active' : now < row.graceUntil ? 'grace' : 'read_only' }
}
export function renew(db, { workspaceId, orderId, days, graceDays = 7 }, actor, now = Date.now()) {
  if (!workspaceId || typeof orderId !== 'string' || !/^[a-zA-Z0-9._:-]{6,100}$/.test(orderId) ||
      !Number.isInteger(days) || days < 1 || days > 3660 || !Number.isInteger(graceDays) || graceDays < 0 || graceDays > 90) deny('请核对订单编号、天数和宽限期')
  db.exec('BEGIN IMMEDIATE')
  try {
    const prior = db.prepare('SELECT * FROM service_periods WHERE order_id=?').get(orderId)
    if (prior && (prior.workspace_id !== workspaceId || prior.days !== days || prior.grace_days !== graceDays)) deny('订单已用于其他续期', 409)
    if (!prior) {
      if (!db.prepare("SELECT id FROM workspaces WHERE id=? AND status='active'").get(workspaceId)) deny('空间未激活', 409)
      const endsAt = Math.max(now, subscription(db, workspaceId, now).endsAt || 0) + days * DAY
      db.prepare(`INSERT INTO service_periods (workspace_id, order_id, days, grace_days, ends_at, grace_until, actor, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(workspaceId, orderId, days, graceDays, endsAt, endsAt + graceDays * DAY, actor, now)
    }
    const result = subscription(db, workspaceId, now)
    db.exec('COMMIT')
    return { ...result, duplicate: Boolean(prior) }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
export function enforcePeriod(period, method, route) {
  if (period.status !== 'read_only' || method === 'GET') return
  if (route === '/api/jobs' || route.startsWith('/api/images/') || route.startsWith('/api/web-projects') ||
    ['/api/user/templates', '/api/shares', '/api/shares/lock', '/api/audio/transcribe', '/api/layers/plan'].includes(route)) {
    deny('云端创作订阅已到期，仍可读取和导出原有作品。请联系管理员续期。', 403)
  }
}
