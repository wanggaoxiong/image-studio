import { createPublicKey, randomUUID, verify } from 'node:crypto'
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
  if (product !== 'image-studio' || !['pro', 'enterprise'].includes(edition) || typeof subject !== 'string' || !subject.trim() ||
      (expiresAt !== null && (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))))) deny('授权内容不完整')
  return { edition, expiresAt, status: expiresAt === null || Date.parse(expiresAt) > now ? 'active' : 'expired' }
}
export function desktopLicense(root, publicKey) {
  const file = path.join(root, 'studio-license.json')
  if (!fs.existsSync(file)) return { status: 'community' }
  if (!publicKey) return { status: 'unconfigured' }
  try { return inspectLicense(JSON.parse(fs.readFileSync(file, 'utf8')), publicKey) }
  catch { return { status: 'invalid' } }
}

// Validate before replacing the prior license. Never import a public key from the license file.
export function prepareLicense(file, publicKey) {
  if (!publicKey) deny('当前构建未配置授权验证公钥。')
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.size > 65536) deny('请选择不超过 64 KB 的授权文件。')
  let envelope
  try { envelope = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { deny('无法读取授权文件。') }
  const license = inspectLicense(envelope, publicKey)
  if (license.status !== 'active') deny('授权已到期，未替换现有授权。')
  return { payload: envelope.payload, signature: envelope.signature }
}

export function installLicense(root, envelope, publicKey) {
  const license = inspectLicense(envelope, publicKey)
  if (license.status !== 'active') deny('授权已到期，未替换现有授权。')
  const tmp = path.join(root, `.license-${randomUUID()}.tmp`)
  try {
    fs.writeFileSync(tmp, JSON.stringify({ payload: envelope.payload, signature: envelope.signature }), { flag:'wx', mode:0o600, flush:true })
    fs.renameSync(tmp, path.join(root, 'studio-license.json'))
  } finally { fs.rmSync(tmp, { force:true }) }
  return license
}

export function importLicense(root, file, publicKey) {
  return installLicense(root, prepareLicense(file, publicKey), publicKey)
}

export function subscription(db, workspaceId, now = Date.now()) {
  const row = db.prepare('SELECT ends_at AS endsAt, grace_until AS graceUntil FROM service_periods WHERE workspace_id=? ORDER BY id DESC LIMIT 1').get(workspaceId)
  if (!row) return { status: 'unmanaged' } // No automatic expiry for existing accounts.
  return { ...row, status: now < row.endsAt ? 'active' : now < row.graceUntil ? 'grace' : 'read_only' }
}
export function renew(db, { workspaceId, orderId, days, graceDays = 7 }, actor, now = Date.now()) {
  if (actor !== 'payment_webhook' && String(orderId).startsWith('paid:')) deny('此订单前缀为支付系统保留')
  if (!workspaceId || typeof orderId !== 'string' || !/^[a-zA-Z0-9._:-]{6,100}$/.test(orderId) ||
      !Number.isInteger(days) || days < 1 || days > 3660 || !Number.isInteger(graceDays) || graceDays < 0 || graceDays > 90) deny('请核对订单编号、天数和宽限期')
  db.exec('SAVEPOINT studio_renew')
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
    db.exec('RELEASE studio_renew')
    return { ...result, duplicate: Boolean(prior) }
  } catch (error) { db.exec('ROLLBACK TO studio_renew; RELEASE studio_renew'); throw error }
}
export function enforcePeriod(period, method, route) {
  if (period.status !== 'read_only' || method === 'GET' || (method === 'POST' && route === '/api/web-projects/search')) return
  if (route === '/api/jobs' || route === '/api/commerce/batches' || route === '/api/commerce/catalog' || route.startsWith('/api/images/') || route.startsWith('/api/web-projects') ||
    ['/api/project-files', '/api/user/templates', '/api/shares', '/api/shares/lock', '/api/audio/transcribe', '/api/layers/plan'].includes(route)) {
    deny('云端创作订阅已到期，仍可读取和导出原有作品。请联系管理员续期。', 403)
  }
}
