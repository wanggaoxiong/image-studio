import {boardChanges} from './board-approval.mjs'
import {assertStoredFiles} from './project-files.mjs'
import { reviewChanges } from './commerce-approval.mjs'
import crypto from 'node:crypto'
import { generateHighEntropyToken, generateSortableId } from './db-core.mjs'
import {
  createTenantDek,
  generateOneTimePasscode,
  maskSecret,
  openSecret,
  openWithTenantDek,
  sealSecret,
  sealWithTenantDek,
} from './secret-vault.mjs'
import { assertSafeEndpointUrl } from './ssrf-guard.mjs'
import { createAuthRateLimiter } from './auth-rate-limiter.mjs'
import {
  createOtpDeliveryAdapter,
  generateSixDigitOtp,
  hashOtpCode,
  normalizeContactTarget,
} from './otp-delivery.mjs'

export const SESSION_COOKIE_NAME = '__studio_sid'

export const ROLE_PERMISSIONS = Object.freeze({
  owner: new Set(['read', 'project:write', 'image:generate', 'share:write', 'users:manage', 'keys:manage', 'admin:console', 'system:control']),
  admin: new Set(['read', 'project:write', 'image:generate', 'share:write', 'users:manage']),
  creator: new Set(['read', 'project:write', 'image:generate', 'share:write']),
  viewer: new Set(['read']),
})

export function hashPassword(password) {
  const plain = String(password || '')
  if (plain.length < 8) {
    throw Object.assign(new Error('密码长度至少需要 8 位字符。'), { status: 400 })
  }
  const salt = crypto.randomBytes(16)
  const derived = crypto.scryptSync(plain, salt, 64, { N: 16384, r: 8, p: 1 })
  return `scrypt$16384$8$1$${salt.toString('base64url')}$${derived.toString('base64url')}`
}

export function verifyPassword(password, storedHash) {
  const parts = String(storedHash || '').split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [, nStr, rStr, pStr, saltB64, hashB64] = parts
  const salt = Buffer.from(saltB64, 'base64url')
  const expected = Buffer.from(hashB64, 'base64url')
  const actual = crypto.scryptSync(String(password || ''), salt, expected.length, {
    N: Number(nStr) || 16384,
    r: Number(rStr) || 8,
    p: Number(pStr) || 1,
  })
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex')
}

export function parseCookies(cookieHeader = '') {
  const out = {}
  for (const part of String(cookieHeader || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) out[k] = decodeURIComponent(v)
  }
  return out
}

export function formatSessionCookie(rawToken, { secure = false, maxAgeSeconds = 7 * 86400 } = {}) {
  const directives = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.round(maxAgeSeconds))}`,
  ]
  if (secure) directives.push('Secure')
  return directives.join('; ')
}

export function createAuthRbacController(studioDb, vaultOptions = {}, authOptions = {}) {
  const { coreDb } = studioDb
  const rateLimiter = authOptions.rateLimiter || createAuthRateLimiter({ db: coreDb, ...(authOptions.rateLimitOptions || {}) })

  function resolveDecryptedOtpRuntime() {
    const raw = studioDb.getRawOtpConfig()
    let emailApiKey = ''
    let smsAccessKeySecret = ''
    try { if (raw.email.encryptedApiKey) emailApiKey = openSecret(raw.email.encryptedApiKey, vaultOptions) } catch {}
    try { if (raw.sms.encryptedAccessKeySecret) smsAccessKeySecret = openSecret(raw.sms.encryptedAccessKeySecret, vaultOptions) } catch {}
    return {
      sandboxMode: raw.sandboxMode,
      emailEnabled: raw.emailEnabled,
      smsEnabled: raw.smsEnabled,
      dailySmsCap: raw.dailySmsCap,
      email: {
        provider: raw.email.provider,
        fromName: raw.email.fromName,
        fromEmail: raw.email.fromEmail,
        endpoint: raw.email.endpoint,
        apiKey: emailApiKey,
      },
      sms: {
        provider: raw.sms.provider,
        accessKeyId: raw.sms.accessKeyId,
        accessKeySecret: smsAccessKeySecret,
        sdkAppId: raw.sms.sdkAppId,
        region: raw.sms.region,
        signName: raw.sms.signName,
        templateCode: raw.sms.templateCode,
        fromNumber: raw.sms.fromNumber,
        endpoint: raw.sms.endpoint,
      },
    }
  }

  const otpDelivery = authOptions.otpDelivery || createOtpDeliveryAdapter({
    getRuntimeConfig: resolveDecryptedOtpRuntime,
    ...(authOptions.otpOptions || {}),
  })

  function slugifyWorkspace(raw = '') {
    const base = String(raw || '')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28)
    return base ? `${base}-${generateHighEntropyToken(5).toLowerCase()}` : `ws-${generateHighEntropyToken(8).toLowerCase()}`
  }

  function sanitizeUser(row) {
    if (!row) return null
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      email: row.email || '',
      phone: row.phone || '',
      role: row.role,
      isPlatformSuperadmin: Boolean(row.is_platform_superadmin || row.role === 'owner'),
      mustChangePassword: Boolean(row.must_change_password),
      defaultWorkspaceId: row.default_workspace_id || '',
      status: row.status,
      monthlyQuotaMicros: Number(row.monthly_quota_usd_micros || 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  function sanitizeWorkspace(wsRow, memberRole = 'creator', memberMonthlyLimitMicros = 0) {
    if (!wsRow) return null
    const hasTenantByok = Boolean(
      coreDb.prepare('SELECT 1 FROM tenant_byok_vault WHERE workspace_id = ?').get(wsRow.id),
    )
    let brandSettings = null
    try { brandSettings = JSON.parse(wsRow.brand_json || 'null') } catch { brandSettings = null }
    const creditBalanceMicros = Number(wsRow.credit_balance_micros || 0)
    const promoCreditsMicros = Number(wsRow.promo_credits_micros || 0)
    const monthlyCreditsMicros = Number(wsRow.monthly_credits_micros || 0)
    const topupCreditsMicros = Number(wsRow.topup_credits_micros || 0)
    const totalRechargedMicros = Number(wsRow.total_recharged_micros || 0)
    const totalPromoGrantedMicros = Number(wsRow.total_promo_granted_micros || 0)
    const totalConsumedMicros = Number(wsRow.total_consumed_micros || 0)
    const totalInflow = Math.max(creditBalanceMicros, totalRechargedMicros + totalPromoGrantedMicros)
    const lowThreshold = totalInflow > 0 ? Math.max(200_000, Math.round(totalInflow * 0.15)) : 200_000

    return {
      id: wsRow.id,
      slug: wsRow.slug,
      name: wsRow.name,
      kind: wsRow.kind,
      planTier: wsRow.plan_tier,
      creditBalanceMicros,
      promoCreditsMicros,
      monthlyCreditsMicros,
      topupCreditsMicros,
      totalRechargedMicros,
      totalPromoGrantedMicros,
      totalConsumedMicros,
      lowBalanceAlert: creditBalanceMicros <= lowThreshold,
      seedExpiresAt: wsRow.seed_expires_at || null,
      monthlyLimitMicros: Number(wsRow.monthly_limit_micros || 0),
      allowPlatformPool: Boolean(wsRow.allow_platform_pool),
      allowTenantByok: Boolean(wsRow.allow_tenant_byok),
      allowPersonalByok: Boolean(wsRow.allow_personal_byok),
      whiteLabelEnabled: Boolean(wsRow.white_label_enabled),
      ssoEnforced: Boolean(wsRow.sso_enforced),
      hasTenantByok,
      brandSettings,
      status: wsRow.status,
      memberRole,
      memberMonthlyLimitMicros: Number(memberMonthlyLimitMicros || 0),
      createdAt: wsRow.created_at,
      updatedAt: wsRow.updated_at,
    }
  }

  function ensurePrimaryWorkspaceForOwner(ownerUserId, displayTitle = '默认团队空间') {
    const existing = coreDb.prepare(`
      SELECT w.* FROM workspaces w
      JOIN workspace_members wm ON wm.workspace_id = w.id
      WHERE wm.user_id = ? AND wm.status = 'active' AND w.status = 'active'
      ORDER BY w.created_at ASC LIMIT 1
    `).get(ownerUserId)
    if (existing) return existing

    const now = new Date().toISOString()
    const wsId = generateSortableId('ws')
    const dek = createTenantDek(vaultOptions)
    const initCredits = 100_000_000
    coreDb.prepare(`
      INSERT INTO workspaces (
        id, slug, name, kind, plan_tier, credit_balance_micros, topup_credits_micros, total_recharged_micros,
        monthly_limit_micros, allow_platform_pool, allow_tenant_byok, allow_personal_byok, white_label_enabled,
        encrypted_tenant_dek, status, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'team', 'enterprise', ?, ?, ?, 0, 1, 1, 1, 1, ?, 'active', ?, ?, ?)
    `).run(wsId, slugifyWorkspace('main-team'), String(displayTitle || '默认团队空间').slice(0, 60), initCredits, initCredits, initCredits, dek, ownerUserId, now, now)

    coreDb.prepare(`
      INSERT INTO credit_transactions (
        id, workspace_id, user_id, kind, bucket, delta_micros, balance_after_micros, plan_tier_after, title, ref_id, created_at
      ) VALUES (?, ?, ?, 'founder_grant', 'topup', ?, ?, 'enterprise', '创始旗舰空间初始算力池', '', ?)
    `).run(generateSortableId('ctx'), wsId, ownerUserId, initCredits, initCredits, now)

    coreDb.prepare(`
      INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, member_monthly_limit_micros, status, joined_at, updated_at)
      VALUES (?, ?, 'owner', 0, 'active', ?, ?)
    `).run(wsId, ownerUserId, now, now)

    coreDb.prepare('UPDATE users SET default_workspace_id = ? WHERE id = ? AND default_workspace_id = \'\'').run(wsId, ownerUserId)
    coreDb.prepare("UPDATE web_projects SET workspace_id = ? WHERE workspace_id = ''").run(wsId)
    coreDb.prepare("UPDATE share_links SET workspace_id = ? WHERE workspace_id = ''").run(wsId)
    return coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(wsId)
  }

  function createPersonalSeedWorkspace(userId, displayName = '个人创作空间') {
    const settings = studioDb.getSystemSettings()
    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()
    const seedCredits = Math.max(0, Number(settings.seedTrialCreditsMicros || 0))
    const seedDays = Math.max(1, Number(settings.seedTrialValidDays || 30))
    const seedExpiresAt = seedCredits > 0 ? new Date(nowMs + seedDays * 86400_000).toISOString() : null
    const wsId = generateSortableId('ws')
    const dek = createTenantDek(vaultOptions)

    coreDb.prepare(`
      INSERT INTO workspaces (
        id, slug, name, kind, plan_tier, credit_balance_micros, promo_credits_micros, total_promo_granted_micros,
        seed_expires_at, monthly_limit_micros, allow_platform_pool, allow_tenant_byok, allow_personal_byok, white_label_enabled,
        encrypted_tenant_dek, status, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'personal', 'seed', ?, ?, ?, ?, 0, 1, 0, 1, 0, ?, 'active', ?, ?, ?)
    `).run(
      wsId,
      slugifyWorkspace(displayName || 'studio'),
      `${String(displayName || '创作者').slice(0, 36)} 的个人空间`,
      seedCredits,
      seedCredits,
      seedCredits,
      seedExpiresAt,
      dek,
      userId,
      nowIso,
      nowIso,
    )

    if (seedCredits > 0) {
      coreDb.prepare(`
        INSERT INTO credit_transactions (
          id, workspace_id, user_id, kind, bucket, delta_micros, balance_after_micros, plan_tier_after, title, ref_id, created_at
        ) VALUES (?, ?, ?, 'seed_gift', 'promo', ?, ?, 'seed', '新用户注册 · 创世体验算力礼包', '', ?)
      `).run(generateSortableId('ctx'), wsId, userId, seedCredits, seedCredits, nowIso)
    }

    coreDb.prepare(`
      INSERT INTO workspace_members (workspace_id, user_id, role, member_monthly_limit_micros, status, joined_at, updated_at)
      VALUES (?, ?, 'owner', 0, 'active', ?, ?)
    `).run(wsId, userId, nowIso, nowIso)
    coreDb.prepare('UPDATE users SET default_workspace_id = ? WHERE id = ?').run(wsId, userId)
    return coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(wsId)
  }

  function listUserWorkspaces(userId) {
    if (!userId) return []
    const rows = coreDb.prepare(`
      SELECT w.*, wm.role AS member_role, wm.member_monthly_limit_micros
      FROM workspace_members wm
      JOIN workspaces w ON w.id = wm.workspace_id
      WHERE wm.user_id = ? AND wm.status = 'active' AND w.status = 'active'
      ORDER BY CASE WHEN w.kind = 'team' THEN 0 ELSE 1 END, wm.joined_at ASC
    `).all(userId)
    return rows.map((r) => sanitizeWorkspace(r, r.member_role, r.member_monthly_limit_micros))
  }

  function resolveActiveWorkspaceForUser(userRow, requestedWorkspaceId = '', sessionWorkspaceId = '') {
    if (!userRow) return null
    const candidates = [
      String(requestedWorkspaceId || '').trim(),
      String(sessionWorkspaceId || '').trim(),
      String(userRow.default_workspace_id || '').trim(),
    ].filter(Boolean)

    for (const wsId of candidates) {
      const hit = coreDb.prepare(`
        SELECT w.*, wm.role AS member_role, wm.member_monthly_limit_micros
        FROM workspace_members wm
        JOIN workspaces w ON w.id = wm.workspace_id
        WHERE wm.workspace_id = ? AND wm.user_id = ? AND wm.status = 'active' AND w.status = 'active'
      `).get(wsId, userRow.id)
      if (hit) return sanitizeWorkspace(hit, hit.member_role, hit.member_monthly_limit_micros)
    }

    const first = coreDb.prepare(`
      SELECT w.*, wm.role AS member_role, wm.member_monthly_limit_micros
      FROM workspace_members wm
      JOIN workspaces w ON w.id = wm.workspace_id
      WHERE wm.user_id = ? AND wm.status = 'active' AND w.status = 'active'
      ORDER BY wm.joined_at ASC LIMIT 1
    `).get(userRow.id)
    if (first) return sanitizeWorkspace(first, first.member_role, first.member_monthly_limit_micros)

    if (userRow.role === 'owner') {
      const created = ensurePrimaryWorkspaceForOwner(userRow.id)
      return sanitizeWorkspace(created, 'owner', 0)
    }
    return null
  }

  function hasOwnerInitialized() {
    const row = coreDb.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'owner'").get()
    return Number(row?.cnt || 0) > 0
  }

  function createSessionForUser(userRow, { ipHint = '', userAgent = '', activeWorkspaceId = '', ttlSeconds = 7 * 86400 } = {}) {
    const rawSessionToken = generateHighEntropyToken(32)
    const csrfToken = generateHighEntropyToken(24)
    const tokenHash = sha256Hex(rawSessionToken)
    const now = Date.now()
    const expiresAt = new Date(now + ttlSeconds * 1000).toISOString()
    const resolvedWs = resolveActiveWorkspaceForUser(userRow, activeWorkspaceId)
    const wsId = resolvedWs?.id || ''
    coreDb.prepare(`
      INSERT INTO user_sessions (
        id, user_id, token_hash, session_epoch, csrf_token, active_workspace_id, expires_at, ip_hint, user_agent, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      generateSortableId('ses'),
      userRow.id,
      tokenHash,
      userRow.session_epoch,
      csrfToken,
      wsId,
      expiresAt,
      String(ipHint || '').slice(0, 64),
      String(userAgent || '').slice(0, 160),
      new Date(now).toISOString(),
    )
    return {
      rawSessionToken,
      csrfToken,
      expiresAt,
      user: sanitizeUser(userRow),
      activeWorkspace: resolvedWs,
      workspaces: listUserWorkspaces(userRow.id),
    }
  }

  function bootstrapOwner({ username, displayName = '', password }, meta = {}) {
    const cleanUsername = String(username || '').trim().toLowerCase()
    if (!/^[a-z0-9_.-]{3,40}$/.test(cleanUsername)) {
      throw Object.assign(new Error('Owner 用户名需为 3~40 位字母、数字、点、横线或下划线。'), { status: 400 })
    }
    const pwdHash = hashPassword(password)

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      if (hasOwnerInitialized()) {
        throw Object.assign(new Error('系统已完成 Owner 初始化，禁止重复创建。'), { status: 403 })
      }
      const now = new Date().toISOString()
      const id = generateSortableId('usr')
      coreDb.prepare(`
        INSERT INTO users (
          id, username, display_name, password_hash, role, is_platform_superadmin, must_change_password,
          status, monthly_quota_usd_micros, session_epoch, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'owner', 1, 0, 'active', 0, 1, ?, ?)
      `).run(id, cleanUsername, String(displayName || cleanUsername).trim().slice(0, 60), pwdHash, now, now)
      ensurePrimaryWorkspaceForOwner(id, `${displayName || cleanUsername} 主空间`)
      const userRow = coreDb.prepare('SELECT * FROM users WHERE id = ?').get(id)
      const session = createSessionForUser(userRow, meta)
      coreDb.exec('COMMIT')
      return session
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function login({ username, password, inviteToken = '' }, meta = {}) {
    const cleanUsername = String(username || '').trim().toLowerCase()
    const ipHint = String(meta.ipHint || '')
    rateLimiter.assertAllowed(ipHint, cleanUsername)

    const userRow = coreDb.prepare('SELECT * FROM users WHERE username = ? OR (email != \'\' AND email = ?) OR (phone != \'\' AND phone = ?)').get(cleanUsername, cleanUsername, cleanUsername)
    if (!userRow || !userRow.password_hash || !verifyPassword(password, userRow.password_hash)) {
      rateLimiter.recordFailure(ipHint, cleanUsername)
      throw Object.assign(new Error('账号或口令不正确。'), { status: 401 })
    }
    if (userRow.status !== 'active') {
      throw Object.assign(new Error('该账号已被冻结，请联系空间或平台管理员。'), { status: 403 })
    }
    rateLimiter.recordSuccess(ipHint, cleanUsername)

    let targetWsId = ''
    if (inviteToken) {
      const joined = acceptWorkspaceInvite(userRow.id, inviteToken)
      targetWsId = joined.workspace.id
    }
    return createSessionForUser(userRow, { ...meta, activeWorkspaceId: targetWsId })
  }

  function changeOwnPassword(userId, { currentPassword = '', newPassword = '' }, meta = {}) {
    const userRow = coreDb.prepare('SELECT * FROM users WHERE id = ?').get(String(userId || ''))
    if (!userRow || userRow.status !== 'active') {
      throw Object.assign(new Error('账号状态异常，请重新登录。'), { status: 401 })
    }
    if (userRow.password_hash && currentPassword) {
      if (!verifyPassword(currentPassword, userRow.password_hash)) {
        rateLimiter.recordFailure(meta.ipHint || '', userRow.username)
        throw Object.assign(new Error('当前口令校验未通过。'), { status: 401 })
      }
    } else if (userRow.must_change_password && !currentPassword) {
      // Allow immediate forced password rotation inside an already-authenticated session,
      // but reject reusing the identical temporary password!
      if (userRow.password_hash && verifyPassword(newPassword, userRow.password_hash)) {
        throw Object.assign(new Error('新口令不能与一次性临时口令相同。'), { status: 400 })
      }
    }
    if (userRow.password_hash && verifyPassword(newPassword, userRow.password_hash)) {
      throw Object.assign(new Error('新口令不能与旧口令相同。'), { status: 400 })
    }
    const nextHash = hashPassword(newPassword)
    const now = new Date().toISOString()

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      coreDb.prepare(`
        UPDATE users
        SET password_hash = ?, must_change_password = 0, session_epoch = session_epoch + 1, updated_at = ?
        WHERE id = ?
      `).run(nextHash, now, userRow.id)
      coreDb.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, userRow.id)
      const freshUser = coreDb.prepare('SELECT * FROM users WHERE id = ?').get(userRow.id)
      const session = createSessionForUser(freshUser, meta)
      coreDb.exec('COMMIT')
      return session
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function logout(rawSessionToken) {
    if (!rawSessionToken) return
    coreDb.prepare('UPDATE user_sessions SET revoked_at = ? WHERE token_hash = ?')
      .run(new Date().toISOString(), sha256Hex(rawSessionToken))
  }

  function authenticateRequest(request) {
    const cookies = parseCookies(request.headers.cookie || '')
    const bearerHeader = String(request.headers.authorization || '').startsWith('Bearer ')
      ? String(request.headers.authorization).slice(7).trim()
      : ''
    const rawToken = cookies[SESSION_COOKIE_NAME] || bearerHeader
    if (!rawToken) return null

    const row = coreDb.prepare(`
      SELECT
        s.id AS session_id,
        s.csrf_token,
        s.active_workspace_id,
        s.expires_at,
        s.revoked_at,
        s.session_epoch AS token_epoch,
        u.*
      FROM user_sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `).get(sha256Hex(rawToken))

    if (!row || row.revoked_at) return null
    if (Date.parse(row.expires_at) <= Date.now()) return null
    // Instant freeze penetration: frozen status OR epoch mismatch invalidates immediately!
    if (row.status !== 'active' || row.token_epoch !== row.session_epoch) return null

    const requestedWsHeader = String(request.headers['x-workspace-id'] || '').trim()
    let activeWorkspace = null
    if (requestedWsHeader) {
      // Strict cross-tenant check when an explicit X-Workspace-Id header is sent!
      const explicitHit = coreDb.prepare(`
        SELECT w.*, wm.role AS member_role, wm.member_monthly_limit_micros
        FROM workspace_members wm
        JOIN workspaces w ON w.id = wm.workspace_id
        WHERE wm.workspace_id = ? AND wm.user_id = ? AND wm.status = 'active' AND w.status = 'active'
      `).get(requestedWsHeader, row.id)
      if (!explicitHit) {
        throw Object.assign(new Error('无权访问该工作空间或空间已被冻结。'), { status: 403 })
      }
      activeWorkspace = sanitizeWorkspace(explicitHit, explicitHit.member_role, explicitHit.member_monthly_limit_micros)
    } else {
      activeWorkspace = resolveActiveWorkspaceForUser(row, '', row.active_workspace_id)
    }

    const user = sanitizeUser(row)
    const effectiveRole = activeWorkspace?.memberRole || user.role
    return {
      sessionId: row.session_id,
      csrfToken: row.csrf_token,
      user,
      activeWorkspace,
      effectiveRole,
    }
  }

  function assertPermission(authContext, permission, { requirePlatformSuperadmin = false } = {}) {
    if (!authContext?.user) {
      throw Object.assign(new Error('请先登录工作台。'), { status: 401 })
    }
    if (authContext.user.mustChangePassword) {
      throw Object.assign(
        new Error('首次使用一次性临时口令登录，请先设置您的新口令后再执行操作。'),
        { status: 403, requiresPasswordChange: true },
      )
    }
    if (requirePlatformSuperadmin && !authContext.user.isPlatformSuperadmin) {
      throw Object.assign(new Error('仅平台超级管理员可执行此全局治理操作。'), { status: 403 })
    }
    const roleToCheck = (permission === 'admin:console' || permission === 'system:control')
      ? (authContext.user.isPlatformSuperadmin ? 'owner' : authContext.effectiveRole)
      : (authContext.effectiveRole || authContext.user.role)
    const allowed = ROLE_PERMISSIONS[roleToCheck]
    if (!allowed || !allowed.has(permission)) {
      throw Object.assign(new Error(`当前角色 (${roleToCheck}) 无权执行此操作 (${permission})。`), { status: 403 })
    }
  }

  // --- Admin / Owner User Management ---
  function listUsers({ search = '', offset = 0, paged = false } = {}) {
    const mStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString()
    // The private-server member picker still expects the complete, unpaged directory.
    const term = String(search).trim().slice(0, 160)
    const where = term ? `WHERE instr(lower(username),lower(?)) OR instr(lower(display_name),lower(?))
      OR instr(lower(email),lower(?)) OR instr(phone,?)` : ''
    const params = term ? Array(4).fill(term) : []
    if (paged) params.push(Math.max(0, Math.floor(Number(offset) || 0)))
    const users = coreDb.prepare(`SELECT * FROM users ${where} ORDER BY created_at ASC, id
      ${paged ? 'LIMIT 21 OFFSET ?' : ''}`).all(...params)
    const usageStmt = coreDb.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'settled' THEN settled_usd_micros WHEN status = 'reserved' THEN reserved_usd_micros ELSE 0 END), 0) AS usedMicros,
        COUNT(*) FILTER (WHERE status = 'reserved') AS inFlightCount
      FROM usage_ledger
      WHERE user_id = ? AND billing_source = 'platform' AND created_at >= ?
    `)
    return users.map((u) => {
      const usage = usageStmt.get(u.id, mStart)
      return {
        ...sanitizeUser(u),
        monthlyUsedMicros: Number(usage?.usedMicros || 0),
        inFlightCount: Number(usage?.inFlightCount || 0),
      }
    })
  }

  function issueFirstLoginTokenInternal(targetUserId, actorId = 'system', workspaceId = '', ttlHours = 24) {
    const now = Date.now()
    const nowIso = new Date(now).toISOString()
    const hours = Math.max(1, Math.min(168, Number(ttlHours) || 24))
    const expiresAt = new Date(now + hours * 3600_000).toISOString()
    const rawToken = generateHighEntropyToken(22)
    const tokenHash = sha256Hex(rawToken)

    coreDb.prepare('UPDATE user_onboarding_tokens SET revoked_at = ? WHERE user_id = ? AND consumed_at IS NULL AND revoked_at IS NULL')
      .run(nowIso, targetUserId)
    coreDb.prepare(`
      INSERT INTO user_onboarding_tokens (token_hash, user_id, workspace_id, expires_at, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(tokenHash, targetUserId, String(workspaceId || ''), expiresAt, String(actorId || 'system'), nowIso)

    return { rawToken, expiresAt }
  }

  function issueFirstLoginLink(actorUser, targetUserId, { ttlHours = 24 } = {}) {
    if (!['owner', 'admin'].includes(actorUser?.role) && !actorUser?.isPlatformSuperadmin) {
      throw Object.assign(new Error('无权生成成员首次登录链接。'), { status: 403 })
    }
    const target = coreDb.prepare('SELECT * FROM users WHERE id = ?').get(String(targetUserId || '').trim())
    if (!target) throw Object.assign(new Error('目标成员不存在。'), { status: 404 })
    if (target.role === 'owner' && actorUser.id !== target.id) {
      throw Object.assign(new Error('禁止重置 Owner 账号的登录链接。'), { status: 403 })
    }
    if (actorUser.role === 'admin' && !actorUser.isPlatformSuperadmin && target.role === 'admin') {
      throw Object.assign(new Error('Admin 仅可为普通成员生成首次登录链接。'), { status: 403 })
    }
    const nowIso = new Date().toISOString()
    coreDb.exec('BEGIN IMMEDIATE')
    try {
      coreDb.prepare('UPDATE users SET must_change_password = 1, updated_at = ? WHERE id = ?').run(nowIso, target.id)
      const issued = issueFirstLoginTokenInternal(target.id, actorUser.id, target.default_workspace_id || '', ttlHours)
      coreDb.exec('COMMIT')
      return {
        rawToken: issued.rawToken,
        expiresAt: issued.expiresAt,
        user: sanitizeUser(coreDb.prepare('SELECT * FROM users WHERE id = ?').get(target.id)),
      }
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function inspectFirstLoginToken(rawToken) {
    const clean = String(rawToken || '').trim()
    if (!/^[1-9A-HJ-NP-Za-km-z]{16,36}$/.test(clean)) return null
    const row = coreDb.prepare(`
      SELECT t.*, u.username, u.display_name, u.role, u.status AS user_status
      FROM user_onboarding_tokens t
      JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ?
    `).get(sha256Hex(clean))
    if (!row || row.consumed_at || row.revoked_at || row.user_status !== 'active') return null
    if (Date.parse(row.expires_at) <= Date.now()) return null
    return {
      userId: row.user_id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      workspaceId: row.workspace_id || '',
      expiresAt: row.expires_at,
    }
  }

  function completeFirstLoginWithToken(rawToken, { newPassword = '' }, meta = {}) {
    const clean = String(rawToken || '').trim()
    rateLimiter.assertAllowed(meta.ipHint || '', `firstlogin:${clean.slice(0, 8)}`)
    const info = inspectFirstLoginToken(clean)
    if (!info) {
      rateLimiter.recordFailure(meta.ipHint || '', `firstlogin:${clean.slice(0, 8)}`)
      throw Object.assign(new Error('首次登录激活链接已失效或已使用，请联系管理员重新发送。'), { status: 400 })
    }
    const nextHash = hashPassword(newPassword)
    const nowIso = new Date().toISOString()

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      const updated = coreDb.prepare(`
        UPDATE user_onboarding_tokens
        SET consumed_at = ?
        WHERE token_hash = ? AND consumed_at IS NULL AND revoked_at IS NULL
      `).run(nowIso, sha256Hex(clean))
      if (!updated.changes) {
        throw Object.assign(new Error('该首次登录链接已被使用。'), { status: 400 })
      }
      coreDb.prepare(`
        UPDATE users
        SET password_hash = ?, must_change_password = 0, session_epoch = session_epoch + 1, updated_at = ?
        WHERE id = ?
      `).run(nextHash, nowIso, info.userId)
      coreDb.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso, info.userId)
      const freshUser = coreDb.prepare('SELECT * FROM users WHERE id = ?').get(info.userId)
      const session = createSessionForUser(freshUser, { ...meta, activeWorkspaceId: info.workspaceId })
      coreDb.exec('COMMIT')
      rateLimiter.recordSuccess(meta.ipHint || '', `firstlogin:${clean.slice(0, 8)}`)
      return session
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function createUser(actorUser, { username, displayName = '', password = '', generateTempPassword = false, role = 'creator', monthlyQuotaMicros, workspaceId = '' }) {
    if (!['owner', 'admin'].includes(actorUser?.role)) {
      throw Object.assign(new Error('无权创建成员账号。'), { status: 403 })
    }
    if (role === 'owner') {
      throw Object.assign(new Error('系统仅允许唯一 Owner 账号。'), { status: 403 })
    }
    if (actorUser.role === 'admin' && role === 'admin') {
      throw Object.assign(new Error('仅 Owner 可任命 Admin 管理员角色。'), { status: 403 })
    }
    if (!['admin', 'creator', 'viewer'].includes(role)) {
      throw Object.assign(new Error('无效的角色类型。'), { status: 400 })
    }
    const cleanUsername = String(username || '').trim().toLowerCase()
    if (!/^[a-z0-9_.-]{3,40}$/.test(cleanUsername)) {
      throw Object.assign(new Error('用户名需为 3~40 位字母、数字、点、横线或下划线。'), { status: 400 })
    }
    if (coreDb.prepare('SELECT 1 FROM users WHERE username = ?').get(cleanUsername)) {
      throw Object.assign(new Error('该用户名已存在。'), { status: 409 })
    }

    const oneTimePasscode = generateTempPassword ? generateOneTimePasscode(12) : ''
    const effectivePlainPassword = oneTimePasscode || password
    const pwdHash = hashPassword(effectivePlainPassword)
    const mustChange = generateTempPassword ? 1 : 0
    const defaultQuota = studioDb.getSystemSettings().defaultUserQuotaMicros
    const quota = monthlyQuotaMicros !== undefined ? Math.max(0, Math.round(Number(monthlyQuotaMicros) || 0)) : defaultQuota
    const now = new Date().toISOString()
    const id = generateSortableId('usr')

    // Resolve target workspace to enroll member into
    let targetWsId = String(workspaceId || '').trim()
    if (!targetWsId) {
      const firstWs = coreDb.prepare("SELECT id FROM workspaces WHERE status = 'active' ORDER BY created_at ASC LIMIT 1").get()
      targetWsId = firstWs?.id || ''
    }

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      coreDb.prepare(`
        INSERT INTO users (
          id, username, display_name, password_hash, role, must_change_password, default_workspace_id,
          status, monthly_quota_usd_micros, session_epoch, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, 1, ?, ?)
      `).run(id, cleanUsername, String(displayName || cleanUsername).trim().slice(0, 60), pwdHash, role, mustChange, targetWsId, quota, now, now)

      if (targetWsId) {
        coreDb.prepare(`
          INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, member_monthly_limit_micros, status, joined_at, updated_at)
          VALUES (?, ?, ?, ?, 'active', ?, ?)
        `).run(targetWsId, id, role, quota, now, now)
      }
      const onboarding = generateTempPassword
        ? issueFirstLoginTokenInternal(id, actorUser.id || 'owner', targetWsId, 48)
        : null
      coreDb.exec('COMMIT')
      const created = sanitizeUser(coreDb.prepare('SELECT * FROM users WHERE id = ?').get(id))
      return oneTimePasscode
        ? { ...created, oneTimePasscode, firstLoginToken: onboarding?.rawToken || '', firstLoginExpiresAt: onboarding?.expiresAt || '' }
        : created
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function updateUser(actorUser, targetUserId, patch = {}) {
    if (!['owner', 'admin'].includes(actorUser?.role)) {
      throw Object.assign(new Error('无权管理成员账号。'), { status: 403 })
    }
    const target = coreDb.prepare('SELECT * FROM users WHERE id = ?').get(String(targetUserId || '').trim())
    if (!target) throw Object.assign(new Error('目标用户不存在。'), { status: 404 })
    if (target.role === 'owner' && actorUser.id !== target.id) {
      throw Object.assign(new Error('无权修改 Owner 账号。'), { status: 403 })
    }
    if (actorUser.role === 'admin' && (target.role === 'admin' || patch.role === 'admin' || patch.role === 'owner')) {
      throw Object.assign(new Error('Admin 仅可管理 Creator 与 Viewer 成员。'), { status: 403 })
    }

    let nextRole = target.role
    if (patch.role !== undefined && target.role !== 'owner') {
      if (!['admin', 'creator', 'viewer'].includes(patch.role)) throw Object.assign(new Error('无效角色。'), { status: 400 })
      nextRole = patch.role
    }
    let nextStatus = target.status
    let bumpEpoch = false
    if (patch.status !== undefined) {
      if (target.role === 'owner' && patch.status !== 'active') {
        throw Object.assign(new Error('禁止冻结系统唯一 Owner 账号。'), { status: 400 })
      }
      if (!['active', 'frozen'].includes(patch.status)) throw Object.assign(new Error('无效状态。'), { status: 400 })
      if (patch.status !== target.status) bumpEpoch = true
      nextStatus = patch.status
    }
    const nextQuota = patch.monthlyQuotaMicros !== undefined
      ? Math.max(0, Math.round(Number(patch.monthlyQuotaMicros) || 0))
      : target.monthly_quota_usd_micros
    const nextDisplay = patch.displayName !== undefined
      ? String(patch.displayName || target.username).trim().slice(0, 60)
      : target.display_name
    const nextPwdHash = patch.password ? hashPassword(patch.password) : target.password_hash
    if (patch.password) bumpEpoch = true

    const now = new Date().toISOString()
    coreDb.exec('BEGIN IMMEDIATE')
    try {
      coreDb.prepare(`
        UPDATE users
        SET display_name = ?, role = ?, status = ?, monthly_quota_usd_micros = ?,
            password_hash = ?, session_epoch = session_epoch + ?, updated_at = ?
        WHERE id = ?
      `).run(nextDisplay, nextRole, nextStatus, nextQuota, nextPwdHash, bumpEpoch ? 1 : 0, now, target.id)
      if (nextStatus === 'frozen' || bumpEpoch) {
        coreDb.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, target.id)
      }
      coreDb.exec('COMMIT')
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
    return sanitizeUser(coreDb.prepare('SELECT * FROM users WHERE id = ?').get(target.id))
  }

  function deleteUser(actorUser, targetUserId) {
    if (!['owner', 'admin'].includes(actorUser?.role)) {
      throw Object.assign(new Error('无权删除成员账号。'), { status: 403 })
    }
    const target = coreDb.prepare('SELECT * FROM users WHERE id = ?').get(String(targetUserId || '').trim())
    if (!target) throw Object.assign(new Error('目标用户不存在。'), { status: 404 })
    if (target.role === 'owner') {
      throw Object.assign(new Error('禁止物理删除 Owner 账号。'), { status: 403 })
    }
    if (actorUser.role === 'admin' && target.role === 'admin') {
      throw Object.assign(new Error('Admin 无权删除同级管理员账号。'), { status: 403 })
    }

    // Prod-Council Redline #8: Block physical deletion when in-flight / unsettled ledger entries exist!
    const inFlight = coreDb.prepare(`
      SELECT COUNT(*) AS cnt FROM usage_ledger WHERE user_id = ? AND status = 'reserved'
    `).get(target.id)
    if (Number(inFlight?.cnt || 0) > 0) {
      throw Object.assign(
        new Error('该账号存在在途生成任务或未结算预扣记录，禁止物理删除；请先冻结账号并等待在途流水闭环。'),
        { status: 409 },
      )
    }

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      // Preserve Enterprise Shared Projects (`visibility = 'workspace'`) by transferring ownership to the workspace owner!
      const fallbackOwner = coreDb.prepare("SELECT id FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1").get()
      if (fallbackOwner?.id) {
        coreDb.prepare("UPDATE web_projects SET owner_user_id = ? WHERE owner_user_id = ? AND visibility = 'workspace'")
          .run(fallbackOwner.id, target.id)
      }
      coreDb.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(target.id)
      coreDb.prepare('DELETE FROM user_onboarding_tokens WHERE user_id = ?').run(target.id)
      coreDb.prepare('DELETE FROM user_identities WHERE user_id = ?').run(target.id)
      coreDb.prepare('DELETE FROM workspace_members WHERE user_id = ?').run(target.id)
      coreDb.prepare('DELETE FROM user_byok_vault WHERE user_id = ?').run(target.id)
      coreDb.prepare("DELETE FROM web_projects WHERE owner_user_id = ? AND visibility != 'workspace'").run(target.id)
      coreDb.prepare('DELETE FROM users WHERE id = ?').run(target.id)
      coreDb.exec('COMMIT')
      return { ok: true, deletedId: target.id }
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  // --- Encrypted User BYOK Vault (Web Team Mode) ---
  function getUserByokSummary(userId) {
    const row = coreDb.prepare('SELECT * FROM user_byok_vault WHERE user_id = ?').get(userId)
    if (!row) return null
    let plainKey = ''
    try { plainKey = openSecret(row.encrypted_api_key, vaultOptions) } catch { plainKey = '' }
    return {
      configured: Boolean(plainKey),
      provider: row.provider,
      baseUrl: row.base_url,
      model: row.model,
      capabilityModel: row.capability_model,
      apiVersion: row.api_version,
      authHeader: row.auth_header,
      maskedApiKey: maskSecret(plainKey),
      updatedAt: row.updated_at,
    }
  }

  function resolveUserByokRuntime(userId) {
    const row = coreDb.prepare('SELECT * FROM user_byok_vault WHERE user_id = ?').get(userId)
    if (!row) return null
    const apiKey = openSecret(row.encrypted_api_key, vaultOptions)
    if (!apiKey || !row.base_url) return null
    assertSafeEndpointUrl(row.base_url)
    let extraParams = {}
    try { extraParams = JSON.parse(row.extra_params_json || '{}') } catch { extraParams = {} }
    return {
      provider: row.provider || 'azure-openai',
      baseUrl: row.base_url,
      apiKey,
      model: row.model,
      capabilityModel: row.capability_model,
      apiVersion: row.api_version,
      authHeader: row.auth_header,
      extraParams,
      source: 'user-byok-vault',
    }
  }

  function saveUserByok(userId, input = {}) {
    if (!studioDb.getSystemSettings().allowByok) {
      throw Object.assign(new Error('管理员当前已关闭个人自定义密钥（BYOK）开关。'), { status: 403 })
    }
    const baseUrl = String(input.baseUrl || '').trim().replace(/\/+$/, '')
    assertSafeEndpointUrl(baseUrl)
    const existing = coreDb.prepare('SELECT * FROM user_byok_vault WHERE user_id = ?').get(userId)
    const rawKey = String(input.apiKey || '').trim() || (existing ? openSecret(existing.encrypted_api_key, vaultOptions) : '')
    if (!rawKey) throw Object.assign(new Error('请输入个人 BYOK API Key。'), { status: 400 })
    const encrypted = sealSecret(rawKey, vaultOptions)
    const model = String(input.model || 'gpt-image-2.5-flare').trim()
    const provider = String(input.provider || 'azure-openai').trim()
    const now = new Date().toISOString()

    coreDb.prepare(`
      INSERT INTO user_byok_vault (
        user_id, provider, base_url, model, capability_model, api_version, auth_header, encrypted_api_key, extra_params_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        provider = excluded.provider,
        base_url = excluded.base_url,
        model = excluded.model,
        capability_model = excluded.capability_model,
        api_version = excluded.api_version,
        auth_header = excluded.auth_header,
        encrypted_api_key = excluded.encrypted_api_key,
        extra_params_json = excluded.extra_params_json,
        updated_at = excluded.updated_at
    `).run(
      userId,
      provider,
      baseUrl,
      model,
      String(input.capabilityModel || '').trim(),
      String(input.apiVersion || '').trim(),
      String(input.authHeader || '').trim(),
      encrypted,
      JSON.stringify(input.extraParams && typeof input.extraParams === 'object' ? input.extraParams : {}),
      now,
    )
    return getUserByokSummary(userId)
  }

  function clearUserByok(userId) {
    coreDb.prepare('DELETE FROM user_byok_vault WHERE user_id = ?').run(userId)
    return { ok: true }
  }

  // --- Tenant-Isolated Web Projects (Private Drafts + Enterprise Shared Project Library) ---
  function listWebProjects(userId, includeBytes = false, workspaceId = '') {
    const rows = workspaceId
      ? coreDb.prepare(`
          SELECT id, name, visibility, owner_user_id, revision, deleted_at, asset_count, result_count, bytes, updated_at
          FROM web_projects
          WHERE workspace_id = ? AND (owner_user_id = ? OR visibility = 'workspace')
          ORDER BY updated_at DESC
        `).all(workspaceId, userId)
      : coreDb.prepare(`
          SELECT id, name, visibility, owner_user_id, revision, deleted_at, asset_count, result_count, bytes, updated_at
          FROM web_projects
          WHERE owner_user_id = ? OR visibility = 'workspace'
          ORDER BY updated_at DESC
        `).all(userId)
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      visibility: r.visibility || 'private',
      ownerUserId: r.owner_user_id,
      revision: r.revision,
      deletedAt: r.deleted_at || null,
      assetCount: r.asset_count,
      resultCount: r.result_count,
      ...(includeBytes ? { bytes: r.bytes } : {}),
      updatedAt: r.updated_at,
    }))
  }

  function loadWebProject(userId, projectId, workspaceId = '') {
    const row = workspaceId
      ? coreDb.prepare("SELECT * FROM web_projects WHERE id = ? AND workspace_id = ? AND (owner_user_id = ? OR visibility = 'workspace')").get(String(projectId || ''), workspaceId, userId)
      : coreDb.prepare("SELECT * FROM web_projects WHERE id = ? AND (owner_user_id = ? OR visibility = 'workspace')").get(String(projectId || ''), userId)
    if (!row) throw Object.assign(new Error('项目不存在或无权访问。'), { status: 404 })
    return {
      id: row.id,
      name: row.name,
      visibility: row.visibility || 'private',
      ownerUserId: row.owner_user_id,
      version: 1,
      revision: row.revision,
      deletedAt: row.deleted_at || null,
      updatedAt: row.updated_at,
      workspace: JSON.parse(row.workspace_json || '{"schemaVersion":1}'),
    }
  }

  function saveWebProject(userId, input = {}, sanitizeWorkspaceFn = (x) => x, workspaceId = '', access = {}) {
    const id = String(input.id || '').trim()
    if (!id) throw Object.assign(new Error('项目 ID 不能为空。'), { status: 400 })
    const existing = coreDb.prepare('SELECT * FROM web_projects WHERE id = ?').get(id)
    if (existing && workspaceId && existing.workspace_id !== workspaceId) {
      throw Object.assign(new Error('禁止跨工作空间覆盖项目数据。'), { status: 403 })
    }
    if (existing && existing.owner_user_id !== userId && existing.visibility !== 'workspace') {
      throw Object.assign(new Error('无权修改其他成员的私有项目。'), { status: 403 })
    }
    if (existing?.deleted_at) {
      throw Object.assign(new Error('项目已移入回收站，请先恢复。'), { status: 409 })
    }
    if (existing && Number(existing.revision) !== Number(input.revision || 0)) {
      throw Object.assign(new Error('项目已被更新，请刷新后重试。'), { status: 409 })
    }
    const workspace = sanitizeWorkspaceFn(input.workspace || { schemaVersion: 1 })
    const workspaceJson = JSON.stringify(workspace)
    const bytes = Buffer.byteLength(workspaceJson, 'utf8')
    const name = String(input.name || '未命名项目').trim().slice(0, 80) || '未命名项目'
    const visibility = input.visibility === 'workspace' ? 'workspace' : (existing?.visibility || 'private')
    const previous=existing?JSON.parse(existing.workspace_json):{}
    const events = visibility === 'workspace' ? reviewChanges(previous.commerce,
      workspace.commerce, {role:access.role, sharing:existing?.visibility !== 'workspace'}) : []
    if (visibility !== 'workspace' && (previous.commerce?.recycle?.length || workspace.commerce?.recycle?.length || previous.commerce?.deliveryHistory?.length))
      reviewChanges(previous.commerce, workspace.commerce, { role: 'owner', privateProject: true })
    events.push(...boardChanges(previous,workspace,{role:access.role,actor:access.actor,shared:visibility==='workspace',sharing:existing?.visibility!=='workspace'}))
    assertStoredFiles(coreDb,id,workspace)
    const nextRev = (existing?.revision || 0) + 1
    const now = new Date().toISOString()
    const commerceItems = [workspace.commerce,...(workspace.commerce?.orders||[])].flatMap(c=>c?.items||[])
    const boardCount=(workspace.boards||[]).reduce((n,b)=>n+b.versions.length,0)
    const assetCount = boardCount + (workspace.batchFiles?.length || 0) + commerceItems.reduce((n,p)=>n+p.photos.length,0)
    const resultCount = boardCount + (workspace.history?.length || 0) + commerceItems.reduce((n,p)=>n+Object.values(p.results).filter(r=>r.src).length,0)

    if (existing) {
      coreDb.prepare(`
        UPDATE web_projects
        SET name = ?, visibility = ?, last_edited_by = ?, revision = ?, workspace_json = ?, asset_count = ?, result_count = ?, bytes = ?, updated_at = ?
        WHERE id = ?
      `).run(name, visibility, userId, nextRev, workspaceJson, assetCount, resultCount, bytes, now, id)
    } else {
      coreDb.prepare(`
        INSERT INTO web_projects (id, owner_user_id, workspace_id, name, visibility, last_edited_by, revision, is_demo, workspace_json, asset_count, result_count, bytes, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
      `).run(id, userId, String(workspaceId || ''), name, visibility, userId, nextRev, workspaceJson, assetCount, resultCount, bytes, now)
    }
    for (const event of events) access.audit?.(id,event)
    return { id, name, visibility, revision: nextRev, updatedAt: now, deletedAt: null, assetCount, resultCount, bytes }
  }

  function mutateWebProject(userId, input = {}, workspaceId = '', access = {}) {
    const id = String(input.id || '').trim()
    const row = workspaceId
      ? coreDb.prepare("SELECT * FROM web_projects WHERE id = ? AND workspace_id = ? AND (owner_user_id = ? OR visibility = 'workspace')").get(id, workspaceId, userId)
      : coreDb.prepare("SELECT * FROM web_projects WHERE id = ? AND (owner_user_id = ? OR visibility = 'workspace')").get(id, userId)
    if (!row) throw Object.assign(new Error('项目不存在或无权访问。'), { status: 404 })
    if (Number(row.revision) !== Number(input.revision)) {
      throw Object.assign(new Error('项目已被更新，请刷新列表后重试。'), { status: 409 })
    }
    if (row.visibility === 'workspace' && !['owner', 'admin'].includes(access.role) &&
        ['trash', 'restore', 'purge', 'set-visibility'].includes(input.action)) {
      throw Object.assign(new Error('共享项目仅管理员可删除、恢复或调整共享范围。'), { status: 403 })
    }
    const now = new Date().toISOString()
    if (input.action === 'purge') {
      if (!row.deleted_at) throw Object.assign(new Error('请先移入最近删除。'), { status: 400 })
      if (input.confirmName !== row.name) throw Object.assign(new Error('确认名称不匹配，未删除。'), { status: 400 })
      coreDb.prepare('DELETE FROM web_projects WHERE id = ?').run(id)
      return { id, purged: true }
    }
    const nextRev = row.revision + 1
    if (input.action === 'set-visibility') {
      const nextVis = input.visibility === 'workspace' ? 'workspace' : 'private'
      const previous=JSON.parse(row.workspace_json),commerce=previous.commerce
      if(nextVis!==row.visibility)boardChanges(previous,previous,{role:access.role,shared:true,sharing:true})
      if (commerce && nextVis !== row.visibility) reviewChanges(commerce,commerce,{role:access.role,sharing:true})
      coreDb.prepare('UPDATE web_projects SET visibility = ?, revision = ?, updated_at = ? WHERE id = ?').run(nextVis, nextRev, now, id)
      return { id, name: row.name, visibility: nextVis, revision: nextRev, deletedAt: row.deleted_at || null, updatedAt: now }
    }
    if (input.action === 'trash') {
      coreDb.prepare('UPDATE web_projects SET deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?').run(now, nextRev, now, id)
      return { id, name: row.name, revision: nextRev, deletedAt: now, updatedAt: now }
    }
    if (input.action === 'restore') {
      coreDb.prepare('UPDATE web_projects SET deleted_at = NULL, revision = ?, updated_at = ? WHERE id = ?').run(nextRev, now, id)
      return { id, name: row.name, revision: nextRev, deletedAt: null, updatedAt: now }
    }
    if (input.action === 'rename') {
      const nextName = String(input.name || '').trim().slice(0, 80)
      if (!nextName) throw Object.assign(new Error('请输入新项目名称。'), { status: 400 })
      coreDb.prepare('UPDATE web_projects SET name = ?, revision = ?, updated_at = ? WHERE id = ?').run(nextName, nextRev, now, id)
      return { id, name: nextName, revision: nextRev, deletedAt: row.deleted_at || null, updatedAt: now }
    }
    throw Object.assign(new Error('不支持的项目操作。'), { status: 400 })
  }

  // --- SaaS Email / SMS 6-Digit OTP Passwordless Auth & Admin Channel Hub ---
  function getPublicOtpCapabilities() {
    const raw = studioDb.getRawOtpConfig()
    return {
      emailEnabled: raw.emailEnabled,
      smsEnabled: raw.smsEnabled,
      sandboxMode: authOptions.allowDevOtpEcho !== undefined ? Boolean(authOptions.allowDevOtpEcho) : raw.sandboxMode,
    }
  }

  function getOtpSettingsSummary() {
    const raw = studioDb.getRawOtpConfig()
    let plainEmailKey = ''
    let plainSmsSecret = ''
    try { if (raw.email.encryptedApiKey) plainEmailKey = openSecret(raw.email.encryptedApiKey, vaultOptions) } catch {}
    try { if (raw.sms.encryptedAccessKeySecret) plainSmsSecret = openSecret(raw.sms.encryptedAccessKeySecret, vaultOptions) } catch {}
    return {
      sandboxMode: raw.sandboxMode,
      emailEnabled: raw.emailEnabled,
      smsEnabled: raw.smsEnabled,
      dailySmsCap: raw.dailySmsCap,
      todaySmsSent: studioDb.countTodaySmsDeliveries(),
      updatedAt: raw.updatedAt,
      email: {
        provider: raw.email.provider,
        fromName: raw.email.fromName,
        fromEmail: raw.email.fromEmail,
        endpoint: raw.email.endpoint,
        hasApiKey: Boolean(plainEmailKey),
        maskedApiKey: plainEmailKey ? maskSecret(plainEmailKey) : '',
      },
      sms: {
        provider: raw.sms.provider,
        accessKeyId: raw.sms.accessKeyId,
        hasSecretKey: Boolean(plainSmsSecret),
        maskedSecretKey: plainSmsSecret ? maskSecret(plainSmsSecret) : '',
        sdkAppId: raw.sms.sdkAppId,
        region: raw.sms.region,
        signName: raw.sms.signName,
        templateCode: raw.sms.templateCode,
        fromNumber: raw.sms.fromNumber,
        endpoint: raw.sms.endpoint,
      },
      deliveries: studioDb.listOtpDeliveries(40),
    }
  }

  function saveOtpSettings(patch = {}) {
    const cur = studioDb.getRawOtpConfig()
    const allowLoopback = process.env.ALLOW_HTTP_LOOPBACK === '1'
    const nextEmailEndpoint = patch.email?.endpoint !== undefined ? String(patch.email.endpoint || '').trim() : cur.email.endpoint
    const nextSmsEndpoint = patch.sms?.endpoint !== undefined ? String(patch.sms.endpoint || '').trim() : cur.sms.endpoint
    if (nextEmailEndpoint) assertSafeEndpointUrl(nextEmailEndpoint, { allowHttpLoopback: allowLoopback })
    if (nextSmsEndpoint) assertSafeEndpointUrl(nextSmsEndpoint, { allowHttpLoopback: allowLoopback })

    const rawEmailKey = String(patch.email?.apiKey || '').trim()
    const rawSmsSecret = String(patch.sms?.accessKeySecret || '').trim()

    const nextEmailEnabled = patch.emailEnabled !== undefined ? Boolean(patch.emailEnabled) : cur.emailEnabled
    const nextSmsEnabled = patch.smsEnabled !== undefined ? Boolean(patch.smsEnabled) : cur.smsEnabled
    if (!nextEmailEnabled && !nextSmsEnabled) {
      throw Object.assign(new Error('请至少保留开启邮箱或短信其中一种验证码通道。'), { status: 400 })
    }

    studioDb.saveRawOtpConfig({
      sandboxMode: patch.sandboxMode !== undefined ? Boolean(patch.sandboxMode) : cur.sandboxMode,
      emailEnabled: nextEmailEnabled,
      smsEnabled: nextSmsEnabled,
      dailySmsCap: patch.dailySmsCap !== undefined ? Math.max(0, Math.min(100_000, Math.round(Number(patch.dailySmsCap) || 0))) : cur.dailySmsCap,
      email: {
        provider: String(patch.email?.provider || cur.email.provider || 'resend').toLowerCase(),
        fromName: patch.email?.fromName !== undefined ? String(patch.email.fromName || '').trim().slice(0, 60) : cur.email.fromName,
        fromEmail: patch.email?.fromEmail !== undefined ? String(patch.email.fromEmail || '').trim().slice(0, 120) : cur.email.fromEmail,
        endpoint: nextEmailEndpoint,
        encryptedApiKey: rawEmailKey ? sealSecret(rawEmailKey, vaultOptions) : (patch.email?.clearKey ? '' : cur.email.encryptedApiKey),
      },
      sms: {
        provider: String(patch.sms?.provider || cur.sms.provider || 'aliyun').toLowerCase(),
        accessKeyId: patch.sms?.accessKeyId !== undefined ? String(patch.sms.accessKeyId || '').trim().slice(0, 120) : cur.sms.accessKeyId,
        encryptedAccessKeySecret: rawSmsSecret ? sealSecret(rawSmsSecret, vaultOptions) : (patch.sms?.clearSecret ? '' : cur.sms.encryptedAccessKeySecret),
        sdkAppId: patch.sms?.sdkAppId !== undefined ? String(patch.sms.sdkAppId || '').trim().slice(0, 64) : cur.sms.sdkAppId,
        region: patch.sms?.region !== undefined ? String(patch.sms.region || 'ap-guangzhou').trim().slice(0, 40) : cur.sms.region,
        signName: patch.sms?.signName !== undefined ? String(patch.sms.signName || '').trim().slice(0, 60) : cur.sms.signName,
        templateCode: patch.sms?.templateCode !== undefined ? String(patch.sms.templateCode || '').trim().slice(0, 60) : cur.sms.templateCode,
        fromNumber: patch.sms?.fromNumber !== undefined ? String(patch.sms.fromNumber || '').trim().slice(0, 40) : cur.sms.fromNumber,
        endpoint: nextSmsEndpoint,
      },
    })
    return getOtpSettingsSummary()
  }

  async function probeOtpChannel({ contact, brandName = 'Image Studio', ipHint = '' }) {
    const { channel, target, maskedTarget } = normalizeContactTarget(contact)
    const code = generateSixDigitOtp()
    const startedMs = Date.now()
    try {
      const delivery = await otpDelivery.deliverOtp({
        channel,
        target,
        maskedTarget,
        code,
        purpose: 'admin_probe',
        brandName,
        forceRealSend: true,
      })
      const latencyMs = Date.now() - startedMs
      studioDb.recordOtpDelivery({
        channel,
        maskedTarget,
        provider: delivery.deliveredVia,
        purpose: 'admin_probe',
        status: 'sent',
        messageId: delivery.messageId || '',
        latencyMs,
        ipHint,
      })
      return {
        ok: true,
        channel,
        maskedTarget,
        deliveredVia: delivery.deliveredVia,
        messageId: delivery.messageId || '',
        latencyMs,
      }
    } catch (err) {
      studioDb.recordOtpDelivery({
        channel,
        maskedTarget,
        provider: 'probe_failed',
        purpose: 'admin_probe',
        status: 'failed',
        errorMessage: err.message,
        latencyMs: Date.now() - startedMs,
        ipHint,
      })
      throw err
    }
  }

  async function requestOtpChallenge({ contact, purpose = 'login', ipHint = '', brandName = 'Image Studio' }) {
    const { channel, target, maskedTarget } = normalizeContactTarget(contact)
    const rt = resolveDecryptedOtpRuntime()

    if (channel === 'email_otp' && !rt.emailEnabled) {
      throw Object.assign(new Error('当前未开启邮箱验证，请使用手机短信或口令登录。'), { status: 400 })
    }
    if (channel === 'sms_otp' && !rt.smsEnabled) {
      throw Object.assign(new Error('当前仅开放邮箱验证码登录，请输入邮箱地址。'), { status: 400 })
    }
    if (channel === 'sms_otp' && !rt.sandboxMode && rt.dailySmsCap > 0) {
      const sentToday = studioDb.countTodaySmsDeliveries()
      if (sentToday >= rt.dailySmsCap) {
        studioDb.recordOtpDelivery({
          channel,
          maskedTarget,
          provider: 'daily_cap_breaker',
          purpose,
          status: 'failed',
          errorMessage: `已达每日短信上限 (${rt.dailySmsCap})`,
          ipHint,
        })
        throw Object.assign(
          new Error('今日短信发送量已达安全保护上限，请改用邮箱验证码或口令登录。'),
          { status: 429 },
        )
      }
    }

    rateLimiter.assertAndRecordOtpSend(ipHint, target)

    const code = generateSixDigitOtp()
    const salt = generateHighEntropyToken(16)
    const codeHash = hashOtpCode(code, salt)
    const now = Date.now()
    const id = generateSortableId('otp')
    const expiresAt = new Date(now + 5 * 60_000).toISOString()

    coreDb.prepare(`
      INSERT INTO auth_challenges (id, channel, target, purpose, salt, code_hash, attempt_count, max_attempts, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, 5, ?, ?)
    `).run(id, channel, target, String(purpose || 'login').slice(0, 24), salt, codeHash, expiresAt, new Date(now).toISOString())

    const startedMs = Date.now()
    try {
      const delivery = await otpDelivery.deliverOtp({ channel, target, maskedTarget, code, purpose, brandName })
      studioDb.recordOtpDelivery({
        channel,
        maskedTarget,
        provider: delivery.deliveredVia,
        purpose,
        status: 'sent',
        messageId: delivery.messageId || '',
        latencyMs: Date.now() - startedMs,
        ipHint,
      })
      const shouldEchoSandbox = authOptions.allowDevOtpEcho !== undefined
        ? Boolean(authOptions.allowDevOtpEcho)
        : Boolean(rt.sandboxMode && delivery.deliveredVia === 'local_sandbox')
      return {
        ok: true,
        challengeId: id,
        channel,
        maskedTarget,
        expiresInSec: 300,
        deliveredVia: delivery.deliveredVia,
        ...(shouldEchoSandbox ? { devSandboxCode: code } : {}),
      }
    } catch (err) {
      studioDb.recordOtpDelivery({
        channel,
        maskedTarget,
        provider: channel === 'email_otp' ? rt.email.provider : rt.sms.provider,
        purpose,
        status: 'failed',
        errorMessage: err.message,
        latencyMs: Date.now() - startedMs,
        ipHint,
      })
      throw err
    }
  }

  function verifyOtpAndAuthenticate({ contact, code, displayName = '', inviteToken = '', allowSelfSignup = true }, meta = {}) {
    const { channel, target } = normalizeContactTarget(contact)
    const ipHint = String(meta.ipHint || '')
    rateLimiter.assertAllowed(ipHint, target)

    const cleanCode = String(code || '').trim()
    if (!/^\d{6}$/.test(cleanCode)) {
      rateLimiter.recordFailure(ipHint, target)
      throw Object.assign(new Error('请输入 6 位数字验证码。'), { status: 400 })
    }

    const challenge = coreDb.prepare(`
      SELECT * FROM auth_challenges
      WHERE channel = ? AND target = ? AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 1
    `).get(channel, target)

    if (!challenge || Date.parse(challenge.expires_at) <= Date.now() || challenge.attempt_count >= challenge.max_attempts) {
      rateLimiter.recordFailure(ipHint, target)
      throw Object.assign(new Error('验证码已失效或错误次数过多，请重新获取。'), { status: 401 })
    }

    const nextAttempts = Number(challenge.attempt_count || 0) + 1
    coreDb.prepare('UPDATE auth_challenges SET attempt_count = ? WHERE id = ?').run(nextAttempts, challenge.id)

    const expectedBuf = Buffer.from(challenge.code_hash, 'hex')
    const actualBuf = Buffer.from(hashOtpCode(cleanCode, challenge.salt), 'hex')
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      rateLimiter.recordFailure(ipHint, target)
      throw Object.assign(new Error('验证码不正确，请核对后重试。'), { status: 401 })
    }

    const nowIso = new Date().toISOString()
    coreDb.prepare('UPDATE auth_challenges SET consumed_at = ? WHERE id = ?').run(nowIso, challenge.id)
    rateLimiter.recordSuccess(ipHint, target)

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      let identity = coreDb.prepare(`
        SELECT * FROM user_identities WHERE provider_type = ? AND provider_id = 'default' AND subject_identifier = ?
      `).get(channel, target)

      let userRow = identity
        ? coreDb.prepare('SELECT * FROM users WHERE id = ?').get(identity.user_id)
        : coreDb.prepare('SELECT * FROM users WHERE (email != \'\' AND email = ?) OR (phone != \'\' AND phone = ?)').get(target, target)

      if (!userRow) {
        if (!allowSelfSignup && !inviteToken) {
          throw Object.assign(new Error('当前私有部署未开放公开自助注册，请使用管理员发送的邀请链接加入。'), { status: 403 })
        }
        const uid = generateSortableId('usr')
        const baseHandle = channel === 'email_otp'
          ? target.split('@')[0].replace(/[^a-z0-9_.-]/g, '').slice(0, 20) || 'user'
          : `m_${target.slice(-4)}`
        const uniqueUsername = `${baseHandle}_${generateHighEntropyToken(5).toLowerCase()}`
        const shownName = String(displayName || (channel === 'email_otp' ? target.split('@')[0] : `手机用户${target.slice(-4)}`)).trim().slice(0, 60)

        // First user on an empty SaaS instance becomes platform superadmin automatically; subsequent signups are creators!
        const isFirstEver = !hasOwnerInitialized()
        const initialRole = isFirstEver ? 'owner' : 'creator'
        const superAdminFlag = isFirstEver ? 1 : 0

        coreDb.prepare(`
          INSERT INTO users (
            id, username, display_name, email, phone, password_hash, role, is_platform_superadmin,
            must_change_password, status, monthly_quota_usd_micros, session_epoch, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, '', ?, ?, 0, 'active', ?, 1, ?, ?)
        `).run(
          uid,
          uniqueUsername,
          shownName,
          channel === 'email_otp' ? target : '',
          channel === 'sms_otp' ? target : '',
          initialRole,
          superAdminFlag,
          studioDb.getSystemSettings().defaultUserQuotaMicros,
          nowIso,
          nowIso,
        )

        if (isFirstEver) {
          ensurePrimaryWorkspaceForOwner(uid, `${shownName} 的旗舰空间`)
        } else {
          createPersonalSeedWorkspace(uid, shownName)
        }
        userRow = coreDb.prepare('SELECT * FROM users WHERE id = ?').get(uid)
      }

      if (userRow.status !== 'active') {
        throw Object.assign(new Error('该账号已被冻结。'), { status: 403 })
      }

      if (!identity) {
        coreDb.prepare(`
          INSERT OR IGNORE INTO user_identities (id, user_id, provider_type, provider_id, subject_identifier, verified_at, created_at)
          VALUES (?, ?, ?, 'default', ?, ?, ?)
        `).run(generateSortableId('idn'), userRow.id, channel, target, nowIso, nowIso)
      }

      let targetWsId = ''
      if (inviteToken) {
        const joined = acceptWorkspaceInviteInternal(userRow.id, inviteToken, nowIso)
        targetWsId = joined.workspace.id
      } else {
        userRow = coreDb.prepare('SELECT * FROM users WHERE id = ?').get(userRow.id)
      }

      const session = createSessionForUser(userRow, { ...meta, activeWorkspaceId: targetWsId })
      coreDb.exec('COMMIT')
      return session
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  // --- Multi-Tenant Workspaces, Invites & Two-Layer Encrypted Tenant BYOK ---
  function createWorkspace(actorAuth, { name, kind = 'team' } = {}) {
    if (!actorAuth?.user) throw Object.assign(new Error('请先登录。'), { status: 401 })
    const cleanName = String(name || '').trim().slice(0, 60)
    if (cleanName.length < 2) throw Object.assign(new Error('空间名称至少需要 2 个字符。'), { status: 400 })
    const safeKind = kind === 'personal' ? 'personal' : 'team'
    // Only registration grants a trial. Creating another space never renews that gift.
    const nowIso = new Date().toISOString()
    const wsId = generateSortableId('ws')
    const dek = createTenantDek(vaultOptions)

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      coreDb.prepare(`
        INSERT INTO workspaces (
          id, slug, name, kind, plan_tier, credit_balance_micros, promo_credits_micros, total_promo_granted_micros,
          seed_expires_at, monthly_limit_micros, allow_platform_pool, allow_tenant_byok, allow_personal_byok, white_label_enabled,
          encrypted_tenant_dek, status, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'seed', 0, 0, 0, NULL, 0, 1, 0, 1, 0, ?, 'active', ?, ?, ?)
      `).run(wsId, slugifyWorkspace(cleanName), cleanName, safeKind, dek, actorAuth.user.id, nowIso, nowIso)

      coreDb.prepare(`
        INSERT INTO workspace_members (workspace_id, user_id, role, member_monthly_limit_micros, status, joined_at, updated_at)
        VALUES (?, ?, 'owner', 0, 'active', ?, ?)
      `).run(wsId, actorAuth.user.id, nowIso, nowIso)

      if (actorAuth.sessionId) {
        coreDb.prepare('UPDATE user_sessions SET active_workspace_id = ? WHERE id = ?').run(wsId, actorAuth.sessionId)
      }
      coreDb.exec('COMMIT')
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
    const row = coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(wsId)
    return sanitizeWorkspace(row, 'owner', 0)
  }

  function switchActiveWorkspace(sessionId, userId, targetWorkspaceId) {
    const wsId = String(targetWorkspaceId || '').trim()
    const hit = coreDb.prepare(`
      SELECT w.*, wm.role AS member_role, wm.member_monthly_limit_micros
      FROM workspace_members wm
      JOIN workspaces w ON w.id = wm.workspace_id
      WHERE wm.workspace_id = ? AND wm.user_id = ? AND wm.status = 'active' AND w.status = 'active'
    `).get(wsId, userId)
    if (!hit) throw Object.assign(new Error('您不是该工作空间的有效成员。'), { status: 403 })
    if (sessionId) {
      coreDb.prepare('UPDATE user_sessions SET active_workspace_id = ? WHERE id = ?').run(wsId, sessionId)
    }
    coreDb.prepare('UPDATE users SET default_workspace_id = ? WHERE id = ?').run(wsId, userId)
    return sanitizeWorkspace(hit, hit.member_role, hit.member_monthly_limit_micros)
  }

  function assertWorkspaceRole(actorAuth, workspaceId, allowedRoles = ['owner', 'admin']) {
    if (!actorAuth?.user) throw Object.assign(new Error('请先登录。'), { status: 401 })
    if (actorAuth.user.isPlatformSuperadmin) return 'owner'
    const wm = coreDb.prepare(`
      SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ? AND status = 'active'
    `).get(workspaceId, actorAuth.user.id)
    if (!wm || !allowedRoles.includes(wm.role)) {
      throw Object.assign(new Error('无权管理该工作空间设置。'), { status: 403 })
    }
    return wm.role
  }

  function listWorkspaceMembers(actorAuth, workspaceId) {
    assertWorkspaceRole(actorAuth, workspaceId, ['owner', 'admin', 'creator', 'viewer'])
    const mStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString()
    const rows = coreDb.prepare(`
      SELECT u.id, u.username, u.display_name, u.email, u.phone, u.must_change_password,
             wm.role, wm.member_monthly_limit_micros, wm.status, wm.joined_at
      FROM workspace_members wm
      JOIN users u ON u.id = wm.user_id
      WHERE wm.workspace_id = ?
      ORDER BY wm.joined_at ASC
    `).all(workspaceId)
    const spentStmt = coreDb.prepare(`
      SELECT COALESCE(SUM(CASE WHEN status = 'settled' THEN settled_usd_micros WHEN status = 'reserved' THEN reserved_usd_micros ELSE 0 END), 0) AS used
      FROM usage_ledger WHERE workspace_id = ? AND user_id = ? AND created_at >= ?
    `)
    return rows.map((r) => ({
      userId: r.id,
      username: r.username,
      displayName: r.display_name,
      email: r.email || '',
      phone: r.phone || '',
      role: r.role,
      status: r.status,
      mustChangePassword: Boolean(r.must_change_password),
      memberMonthlyLimitMicros: Number(r.member_monthly_limit_micros || 0),
      monthlyUsedMicros: Number(spentStmt.get(workspaceId, r.id, mStart)?.used || 0),
      joinedAt: r.joined_at,
    }))
  }

  function createWorkspaceInvite(actorAuth, { workspaceId, role = 'creator', memberMonthlyLimitMicros = 0, ttlHours = 24, maxUses = 1, note = '' }) {
    const wsId = String(workspaceId || actorAuth?.activeWorkspace?.id || '').trim()
    const actorRole = assertWorkspaceRole(actorAuth, wsId, ['owner', 'admin'])
    if (actorRole === 'admin' && role === 'admin') {
      throw Object.assign(new Error('仅空间 Owner 可签发 Admin 管理员邀请链接。'), { status: 403 })
    }
    if (!['admin', 'creator', 'viewer'].includes(role)) {
      throw Object.assign(new Error('无效的邀请角色。'), { status: 400 })
    }
    const token = generateHighEntropyToken(20)
    const now = Date.now()
    const hours = Math.max(1, Math.min(720, Number(ttlHours) || 24))
    const expiresAt = new Date(now + hours * 3600_000).toISOString()
    const uses = Math.max(1, Math.min(100, Number(maxUses) || 1))
    const limit = Math.max(0, Math.round(Number(memberMonthlyLimitMicros) || 0))

    coreDb.prepare(`
      INSERT INTO workspace_invites (
        token, workspace_id, role, member_monthly_limit_micros, note, max_uses, used_count, expires_at, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `).run(token, wsId, role, limit, String(note || '').slice(0, 80), uses, expiresAt, actorAuth.user.id, new Date(now).toISOString())

    return { token, workspaceId: wsId, role, memberMonthlyLimitMicros: limit, maxUses: uses, expiresAt }
  }

  function listWorkspaceInvites(actorAuth, workspaceId) {
    const wsId = String(workspaceId || actorAuth?.activeWorkspace?.id || '').trim()
    assertWorkspaceRole(actorAuth, wsId, ['owner', 'admin'])
    return coreDb.prepare(`
      SELECT token, workspace_id AS workspaceId, role, member_monthly_limit_micros AS memberMonthlyLimitMicros,
             note, max_uses AS maxUses, used_count AS usedCount, expires_at AS expiresAt, revoked_at AS revokedAt, created_at AS createdAt
      FROM workspace_invites
      WHERE workspace_id = ?
      ORDER BY created_at DESC LIMIT 30
    `).all(wsId)
  }

  function revokeWorkspaceInvite(actorAuth, token) {
    const inv = coreDb.prepare('SELECT * FROM workspace_invites WHERE token = ?').get(String(token || '').trim())
    if (!inv) throw Object.assign(new Error('邀请链接不存在。'), { status: 404 })
    assertWorkspaceRole(actorAuth, inv.workspace_id, ['owner', 'admin'])
    coreDb.prepare('UPDATE workspace_invites SET revoked_at = ? WHERE token = ?').run(new Date().toISOString(), inv.token)
    return { ok: true }
  }

  function inspectWorkspaceInvite(token) {
    const clean = String(token || '').trim()
    if (!/^[1-9A-HJ-NP-Za-km-z]{14,36}$/.test(clean)) return null
    const inv = coreDb.prepare(`
      SELECT i.*, w.name AS workspace_name, w.slug AS workspace_slug, w.status AS workspace_status
      FROM workspace_invites i
      JOIN workspaces w ON w.id = i.workspace_id
      WHERE i.token = ?
    `).get(clean)
    if (!inv || inv.revoked_at || inv.workspace_status !== 'active') return null
    if (Date.parse(inv.expires_at) <= Date.now()) return null
    if (Number(inv.used_count || 0) >= Number(inv.max_uses || 1)) return null
    return {
      token: inv.token,
      workspaceId: inv.workspace_id,
      workspaceName: inv.workspace_name,
      role: inv.role,
      expiresAt: inv.expires_at,
    }
  }

  function acceptWorkspaceInviteInternal(userId, token, nowIso = new Date().toISOString()) {
    const info = inspectWorkspaceInvite(token)
    if (!info) {
      throw Object.assign(new Error('邀请链接已失效、已被撤回或已达使用次数上限。'), { status: 400 })
    }
    const rawInv = coreDb.prepare('SELECT * FROM workspace_invites WHERE token = ?').get(info.token)
    const existingMember = coreDb.prepare('SELECT * FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(info.workspaceId, userId)
    if (!existingMember) {
      coreDb.prepare(`
        INSERT INTO workspace_members (workspace_id, user_id, role, member_monthly_limit_micros, status, joined_at, updated_at)
        VALUES (?, ?, ?, ?, 'active', ?, ?)
      `).run(info.workspaceId, userId, rawInv.role, rawInv.member_monthly_limit_micros, nowIso, nowIso)
      coreDb.prepare('UPDATE workspace_invites SET used_count = used_count + 1 WHERE token = ?').run(info.token)
    } else if (existingMember.status === 'frozen') {
      throw Object.assign(new Error('您在该空间的成员资格已被冻结。'), { status: 403 })
    }
    const wsRow = coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(info.workspaceId)
    return { workspace: sanitizeWorkspace(wsRow, existingMember?.role || rawInv.role, existingMember?.member_monthly_limit_micros ?? rawInv.member_monthly_limit_micros) }
  }

  function acceptWorkspaceInvite(userId, token) {
    coreDb.exec('BEGIN IMMEDIATE')
    try {
      const res = acceptWorkspaceInviteInternal(userId, token, new Date().toISOString())
      coreDb.exec('COMMIT')
      return res
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  // --- Two-Layer Envelope Encrypted Tenant Shared BYOK Vault ---
  function getTenantByokSummary(workspaceId, viewerIsAdmin = false) {
    if (!workspaceId) return null
    const ws = coreDb.prepare('SELECT encrypted_tenant_dek, allow_tenant_byok FROM workspaces WHERE id = ?').get(workspaceId)
    const row = coreDb.prepare('SELECT * FROM tenant_byok_vault WHERE workspace_id = ?').get(workspaceId)
    if (!ws || !row) return null
    let plainKey = ''
    try { plainKey = openWithTenantDek(row.encrypted_api_key, ws.encrypted_tenant_dek, vaultOptions) } catch { plainKey = '' }
    return {
      configured: Boolean(plainKey),
      enabledOnPlan: Boolean(ws.allow_tenant_byok),
      provider: row.provider,
      baseUrl: viewerIsAdmin ? row.base_url : '',
      model: row.model,
      capabilityModel: row.capability_model,
      apiVersion: row.api_version,
      authHeader: viewerIsAdmin ? row.auth_header : '',
      maskedApiKey: viewerIsAdmin ? maskSecret(plainKey) : (plainKey ? '企业托管密钥（已加密隔离）' : ''),
      updatedAt: row.updated_at,
    }
  }

  function resolveTenantByokRuntime(workspaceId) {
    if (!workspaceId) return null
    const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ? AND status = \'active\'').get(workspaceId)
    if (!ws || !ws.allow_tenant_byok) return null
    const row = coreDb.prepare('SELECT * FROM tenant_byok_vault WHERE workspace_id = ?').get(workspaceId)
    if (!row) return null
    const apiKey = openWithTenantDek(row.encrypted_api_key, ws.encrypted_tenant_dek, vaultOptions)
    if (!apiKey || !row.base_url) return null
    assertSafeEndpointUrl(row.base_url)
    let extraParams = {}
    try { extraParams = JSON.parse(row.extra_params_json || '{}') } catch { extraParams = {} }
    return {
      provider: row.provider || 'azure-openai',
      baseUrl: row.base_url,
      apiKey,
      model: row.model,
      capabilityModel: row.capability_model,
      apiVersion: row.api_version,
      authHeader: row.auth_header,
      extraParams,
      source: 'tenant-byok-vault',
    }
  }

  function saveTenantByok(actorAuth, workspaceId, input = {}) {
    const wsId = String(workspaceId || actorAuth?.activeWorkspace?.id || '').trim()
    assertWorkspaceRole(actorAuth, wsId, ['owner', 'admin'])
    const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ? AND status = \'active\'').get(wsId)
    if (!ws) throw Object.assign(new Error('工作空间不存在。'), { status: 404 })
    if (!ws.allow_tenant_byok && !actorAuth.user.isPlatformSuperadmin) {
      throw Object.assign(new Error('当前空间套餐尚未解锁「企业托管共享 BYOK」权益，请先升级 Team / Enterprise 套餐。'), { status: 403 })
    }
    const baseUrl = String(input.baseUrl || '').trim().replace(/\/+$/, '')
    assertSafeEndpointUrl(baseUrl)

    let tenantDek = ws.encrypted_tenant_dek
    if (!tenantDek) {
      tenantDek = createTenantDek(vaultOptions)
      coreDb.prepare('UPDATE workspaces SET encrypted_tenant_dek = ? WHERE id = ?').run(tenantDek, wsId)
    }

    const existing = coreDb.prepare('SELECT * FROM tenant_byok_vault WHERE workspace_id = ?').get(wsId)
    const rawKey = String(input.apiKey || '').trim() || (existing ? openWithTenantDek(existing.encrypted_api_key, tenantDek, vaultOptions) : '')
    if (!rawKey) throw Object.assign(new Error('请输入企业共享 API Key。'), { status: 400 })
    const encrypted = sealWithTenantDek(rawKey, tenantDek, vaultOptions)
    const now = new Date().toISOString()

    coreDb.prepare(`
      INSERT INTO tenant_byok_vault (
        workspace_id, provider, base_url, model, capability_model, api_version, auth_header, encrypted_api_key, extra_params_json, updated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id) DO UPDATE SET
        provider = excluded.provider,
        base_url = excluded.base_url,
        model = excluded.model,
        capability_model = excluded.capability_model,
        api_version = excluded.api_version,
        auth_header = excluded.auth_header,
        encrypted_api_key = excluded.encrypted_api_key,
        extra_params_json = excluded.extra_params_json,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `).run(
      wsId,
      String(input.provider || 'azure-openai').trim(),
      baseUrl,
      String(input.model || 'gpt-image-2.5-flare').trim(),
      String(input.capabilityModel || '').trim(),
      String(input.apiVersion || '').trim(),
      String(input.authHeader || '').trim(),
      encrypted,
      JSON.stringify(input.extraParams && typeof input.extraParams === 'object' ? input.extraParams : {}),
      actorAuth.user.id,
      now,
    )
    return getTenantByokSummary(wsId, true)
  }

  function clearTenantByok(actorAuth, workspaceId) {
    const wsId = String(workspaceId || actorAuth?.activeWorkspace?.id || '').trim()
    assertWorkspaceRole(actorAuth, wsId, ['owner', 'admin'])
    coreDb.prepare('DELETE FROM tenant_byok_vault WHERE workspace_id = ?').run(wsId)
    return { ok: true }
  }

  // --- Platform SuperAdmin SaaS Tenant Governance & Crypto-Shredding ---
  function listAllWorkspaces(actorAuth) {
    assertPermission(actorAuth, 'admin:console', { requirePlatformSuperadmin: true })
    const rows = coreDb.prepare(`
      SELECT w.*,
             (SELECT COUNT(*) FROM workspace_members wm WHERE wm.workspace_id = w.id AND wm.status = 'active') AS member_count,
             (SELECT COUNT(*) FROM tenant_byok_vault tb WHERE tb.workspace_id = w.id) AS has_byok
      FROM workspaces w
      ORDER BY w.created_at DESC LIMIT 200
    `).all()
    return rows.map((w) => ({
      id: w.id,
      slug: w.slug,
      name: w.name,
      kind: w.kind,
      planTier: w.plan_tier,
      creditBalanceMicros: Number(w.credit_balance_micros || 0),
      seedExpiresAt: w.seed_expires_at || null,
      monthlyLimitMicros: Number(w.monthly_limit_micros || 0),
      allowPlatformPool: Boolean(w.allow_platform_pool),
      allowTenantByok: Boolean(w.allow_tenant_byok),
      allowPersonalByok: Boolean(w.allow_personal_byok),
      whiteLabelEnabled: Boolean(w.white_label_enabled),
      hasTenantByok: Number(w.has_byok || 0) > 0,
      memberCount: Number(w.member_count || 0),
      status: w.status,
      createdAt: w.created_at,
    }))
  }

  function updateWorkspaceGovernance(actorAuth, workspaceId, patch = {}) {
    assertPermission(actorAuth, 'admin:console', { requirePlatformSuperadmin: true })
    const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(String(workspaceId || '').trim())
    if (!ws) throw Object.assign(new Error('目标租户空间不存在。'), { status: 404 })

    const PLAN_DEFAULTS = {
      seed: { allowTenantByok: 0, allowPersonalByok: 1, whiteLabelEnabled: 0 },
      pro: { allowTenantByok: 0, allowPersonalByok: 1, whiteLabelEnabled: 0 },
      team: { allowTenantByok: 1, allowPersonalByok: 1, whiteLabelEnabled: 0 },
      enterprise: { allowTenantByok: 1, allowPersonalByok: 1, whiteLabelEnabled: 1 },
    }
    const nextPlan = patch.planTier && PLAN_DEFAULTS[patch.planTier] ? patch.planTier : ws.plan_tier
    const planPreset = patch.planTier && PLAN_DEFAULTS[patch.planTier] ? PLAN_DEFAULTS[patch.planTier] : null

    const nextAllowPool = patch.allowPlatformPool !== undefined ? (patch.allowPlatformPool ? 1 : 0) : ws.allow_platform_pool
    const nextAllowTenantByok = patch.allowTenantByok !== undefined ? (patch.allowTenantByok ? 1 : 0) : (planPreset ? planPreset.allowTenantByok : ws.allow_tenant_byok)
    const nextAllowPersonalByok = patch.allowPersonalByok !== undefined ? (patch.allowPersonalByok ? 1 : 0) : (planPreset ? planPreset.allowPersonalByok : ws.allow_personal_byok)
    // Retain old non-enterprise branding for display only until an explicit plan migration.
    const nextWhiteLabel = nextPlan !== 'enterprise'
      ? (nextPlan === ws.plan_tier ? ws.white_label_enabled : 0)
      : Number(patch.whiteLabelEnabled ?? planPreset?.whiteLabelEnabled ?? ws.white_label_enabled)
    const nextStatus = patch.status && ['active', 'suspended'].includes(patch.status) ? patch.status : ws.status
    const topupMicros = Math.round(Number(patch.topupCreditsMicros || 0))
    const nextBalance = Math.max(0, Number(ws.credit_balance_micros || 0) + topupMicros)
    const nextMonthlyLimit = patch.monthlyLimitMicros !== undefined ? Math.max(0, Math.round(Number(patch.monthlyLimitMicros) || 0)) : ws.monthly_limit_micros
    const clearSeedExpiry = nextPlan !== 'seed' ? null : ws.seed_expires_at
    const now = new Date().toISOString()

    coreDb.prepare(`
      UPDATE workspaces
      SET plan_tier = ?, credit_balance_micros = ?, seed_expires_at = ?, monthly_limit_micros = ?,
          allow_platform_pool = ?, allow_tenant_byok = ?, allow_personal_byok = ?, white_label_enabled = ?,
          status = ?, updated_at = ?
      WHERE id = ?
    `).run(
      nextPlan, nextBalance, clearSeedExpiry, nextMonthlyLimit,
      nextAllowPool, nextAllowTenantByok, nextAllowPersonalByok, nextWhiteLabel,
      nextStatus, now, ws.id,
    )
    return sanitizeWorkspace(coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(ws.id), 'owner', 0)
  }

  function cryptoShredWorkspace(actorAuth, workspaceId) {
    assertPermission(actorAuth, 'admin:console', { requirePlatformSuperadmin: true })
    const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(String(workspaceId || '').trim())
    if (!ws) throw Object.assign(new Error('目标空间不存在。'), { status: 404 })
    const inFlight = coreDb.prepare("SELECT COUNT(*) AS cnt FROM usage_ledger WHERE workspace_id = ? AND status = 'reserved'").get(ws.id)
    if (Number(inFlight?.cnt || 0) > 0) {
      throw Object.assign(new Error('该空间仍有在途未结算流水，禁止立即执行密钥销毁。'), { status: 409 })
    }
    const now = new Date().toISOString()
    coreDb.prepare("UPDATE workspaces SET encrypted_tenant_dek = '', status = 'shredded', updated_at = ? WHERE id = ?").run(now, ws.id)
    return { ok: true, workspaceId: ws.id, shreddedAt: now }
  }

  // --- Enterprise OIDC / SSO Standard Protocol Entry ---
  function saveWorkspaceSsoConnection(actorAuth, workspaceId, input = {}) {
    const wsId = String(workspaceId || actorAuth?.activeWorkspace?.id || '').trim()
    assertWorkspaceRole(actorAuth, wsId, ['owner', 'admin'])
    const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ? AND status = \'active\'').get(wsId)
    if (!ws) throw Object.assign(new Error('工作空间不存在。'), { status: 404 })

    const slug = String(input.slug || ws.slug).trim().toLowerCase()
    if (!/^[a-z0-9-]{2,40}$/.test(slug)) throw Object.assign(new Error('SSO 标识需为 2~40 位小写字母、数字或横线。'), { status: 400 })
    const authEndpoint = String(input.authorizationEndpoint || '').trim()
    const tokenEndpoint = String(input.tokenEndpoint || '').trim()
    const userinfoEndpoint = String(input.userinfoEndpoint || '').trim()
    const issuerUrl = String(input.issuerUrl || authEndpoint).trim()
    assertSafeEndpointUrl(authEndpoint)
    assertSafeEndpointUrl(tokenEndpoint)
    if (userinfoEndpoint) assertSafeEndpointUrl(userinfoEndpoint)

    let tenantDek = ws.encrypted_tenant_dek
    if (!tenantDek) {
      tenantDek = createTenantDek(vaultOptions)
      coreDb.prepare('UPDATE workspaces SET encrypted_tenant_dek = ? WHERE id = ?').run(tenantDek, wsId)
    }
    const existing = coreDb.prepare('SELECT * FROM sso_connections WHERE workspace_id = ?').get(wsId)
    const rawSecret = String(input.clientSecret || '').trim()
    const encSecret = rawSecret
      ? sealWithTenantDek(rawSecret, tenantDek, vaultOptions)
      : (existing?.encrypted_client_secret || '')

    const id = existing?.id || generateSortableId('sso')
    const now = new Date().toISOString()
    const emailDomain = String(input.emailDomain || '').trim().toLowerCase().replace(/^@/, '')

    coreDb.prepare(`
      INSERT INTO sso_connections (
        id, workspace_id, slug, display_name, email_domain, issuer_url,
        authorization_endpoint, token_endpoint, userinfo_endpoint, client_id,
        encrypted_client_secret, default_role, enabled, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id) DO UPDATE SET
        slug = excluded.slug,
        display_name = excluded.display_name,
        email_domain = excluded.email_domain,
        issuer_url = excluded.issuer_url,
        authorization_endpoint = excluded.authorization_endpoint,
        token_endpoint = excluded.token_endpoint,
        userinfo_endpoint = excluded.userinfo_endpoint,
        client_id = excluded.client_id,
        encrypted_client_secret = excluded.encrypted_client_secret,
        default_role = excluded.default_role,
        enabled = excluded.enabled,
        updated_at = excluded.updated_at
    `).run(
      id,
      wsId,
      slug,
      String(input.displayName || `${ws.name} 企业 SSO`).trim().slice(0, 60),
      emailDomain,
      issuerUrl,
      authEndpoint,
      tokenEndpoint,
      userinfoEndpoint,
      String(input.clientId || '').trim(),
      encSecret,
      ['creator', 'viewer', 'admin'].includes(input.defaultRole) ? input.defaultRole : 'creator',
      input.enabled === false ? 0 : 1,
      now,
    )
    return getWorkspaceSsoSummary(wsId)
  }

  function getWorkspaceSsoSummary(workspaceId) {
    if (!workspaceId) return null
    const row = coreDb.prepare('SELECT * FROM sso_connections WHERE workspace_id = ?').get(workspaceId)
    if (!row) return null
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      slug: row.slug,
      displayName: row.display_name,
      emailDomain: row.email_domain,
      issuerUrl: row.issuer_url,
      authorizationEndpoint: row.authorization_endpoint,
      tokenEndpoint: row.token_endpoint,
      userinfoEndpoint: row.userinfo_endpoint,
      clientId: row.client_id,
      hasClientSecret: Boolean(row.encrypted_client_secret),
      defaultRole: row.default_role,
      enabled: Boolean(row.enabled),
      updatedAt: row.updated_at,
    }
  }

  function discoverSsoConnection(identifier = '') {
    const clean = String(identifier || '').trim().toLowerCase()
    if (!clean) throw Object.assign(new Error('请输入企业邮箱或企业 SSO 空间标识。'), { status: 400 })
    const domain = clean.includes('@') ? clean.split('@')[1] : ''
    const row = domain
      ? coreDb.prepare(`
          SELECT s.* FROM sso_connections s
          JOIN workspaces w ON w.id = s.workspace_id
          WHERE s.email_domain = ? AND s.enabled = 1 AND w.status = 'active' AND w.plan_tier = 'enterprise'
        `).get(domain)
      : coreDb.prepare(`
          SELECT s.* FROM sso_connections s
          JOIN workspaces w ON w.id = s.workspace_id
          WHERE s.slug = ? AND s.enabled = 1 AND w.status = 'active' AND w.plan_tier = 'enterprise'
        `).get(clean)
    if (!row) {
      throw Object.assign(new Error('未找到匹配的企业单点登录（SSO）配置，请核对企业域名或联系 IT 管理员。'), { status: 404 })
    }
    return {
      slug: row.slug,
      displayName: row.display_name,
      workspaceId: row.workspace_id,
    }
  }

  function beginOidcAuthorization(slug, redirectUri) {
    const conn = coreDb.prepare(`
      SELECT s.* FROM sso_connections s
      JOIN workspaces w ON w.id = s.workspace_id
      WHERE s.slug = ? AND s.enabled = 1 AND w.status = 'active' AND w.plan_tier = 'enterprise'
    `).get(String(slug || '').trim().toLowerCase())
    if (!conn) throw Object.assign(new Error('企业 SSO 连接不存在或已停用。'), { status: 404 })

    const state = generateHighEntropyToken(24)
    const codeVerifier = generateHighEntropyToken(48)
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url')
    const now = Date.now()
    coreDb.prepare(`
      INSERT INTO sso_auth_states (state, workspace_id, code_verifier, redirect_uri, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(state, conn.workspace_id, codeVerifier, redirectUri, new Date(now + 10 * 60_000).toISOString(), new Date(now).toISOString())

    const authUrl = new URL(conn.authorization_endpoint)
    authUrl.searchParams.set('response_type', 'code')
    authUrl.searchParams.set('client_id', conn.client_id)
    authUrl.searchParams.set('redirect_uri', redirectUri)
    authUrl.searchParams.set('scope', 'openid profile email')
    authUrl.searchParams.set('state', state)
    authUrl.searchParams.set('code_challenge', codeChallenge)
    authUrl.searchParams.set('code_challenge_method', 'S256')
    return { authorizationUrl: authUrl.toString(), state }
  }

  async function completeOidcCallback(slug, { code, state }, meta = {}, fetchFn = globalThis.fetch) {
    const cleanSlug = String(slug || '').trim().toLowerCase()
    const conn = coreDb.prepare(`SELECT s.* FROM sso_connections s JOIN workspaces w ON w.id = s.workspace_id
      WHERE s.slug = ? AND s.enabled = 1 AND w.status = 'active' AND w.plan_tier = 'enterprise'`).get(cleanSlug)
    if (!conn) throw Object.assign(new Error('SSO 配置不可用。'), { status: 404 })

    const stateRow = coreDb.prepare('SELECT * FROM sso_auth_states WHERE state = ? AND workspace_id = ? AND consumed_at IS NULL')
      .get(String(state || ''), conn.workspace_id)
    if (!stateRow || Date.parse(stateRow.expires_at) <= Date.now()) {
      throw Object.assign(new Error('SSO 登录会话已过期或 State 校验失败。'), { status: 401 })
    }
    const nowIso = new Date().toISOString()
    coreDb.prepare('UPDATE sso_auth_states SET consumed_at = ? WHERE state = ?').run(nowIso, stateRow.state)

    const ws = coreDb.prepare('SELECT * FROM workspaces WHERE id = ? AND status = \'active\'').get(conn.workspace_id)
    if (!ws) throw Object.assign(new Error('企业空间不可用。'), { status: 403 })
    const clientSecret = conn.encrypted_client_secret
      ? openWithTenantDek(conn.encrypted_client_secret, ws.encrypted_tenant_dek, vaultOptions)
      : ''

    assertSafeEndpointUrl(conn.token_endpoint)
    const tokenParams = new URLSearchParams({
      grant_type: 'authorization_code',
      code: String(code || ''),
      redirect_uri: stateRow.redirect_uri,
      client_id: conn.client_id,
      code_verifier: stateRow.code_verifier,
    })
    if (clientSecret) tokenParams.set('client_secret', clientSecret)

    const tokenRes = await fetchFn(conn.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: tokenParams.toString(),
      signal: AbortSignal.timeout(5000),
    })
    const tokenJson = await tokenRes.json().catch(() => ({}))
    if (!tokenRes.ok || tokenJson.error || (!tokenJson.id_token && !tokenJson.access_token)) {
      throw Object.assign(new Error(tokenJson.error_description || tokenJson.error || 'SSO 令牌交换失败。'), { status: 401 })
    }

    let claims = {}
    if (typeof tokenJson.id_token === 'string' && tokenJson.id_token.split('.').length === 3) {
      try { claims = JSON.parse(Buffer.from(tokenJson.id_token.split('.')[1], 'base64url').toString('utf8')) } catch { claims = {} }
    }
    if ((!claims.sub || !claims.email) && conn.userinfo_endpoint && tokenJson.access_token) {
      assertSafeEndpointUrl(conn.userinfo_endpoint)
      const uiRes = await fetchFn(conn.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${tokenJson.access_token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(4800),
      })
      const uiJson = await uiRes.json().catch(() => ({}))
      if (uiRes.ok) claims = { ...claims, ...uiJson }
    }

    const subject = String(claims.sub || claims.oid || '').trim()
    if (!subject) throw Object.assign(new Error('企业 IdP 未返回有效的用户唯一标识 (sub)。'), { status: 401 })
    const email = String(claims.email || claims.preferred_username || '').trim().toLowerCase()
    const displayName = String(claims.name || email.split('@')[0] || 'SSO 成员').trim().slice(0, 60)

    coreDb.exec('BEGIN IMMEDIATE')
    try {
      const identity = coreDb.prepare(`
        SELECT * FROM user_identities WHERE provider_type = 'oidc_sso' AND provider_id = ? AND subject_identifier = ?
      `).get(conn.id, subject)

      let userRow = identity
        ? coreDb.prepare('SELECT * FROM users WHERE id = ?').get(identity.user_id)
        : (email ? coreDb.prepare('SELECT * FROM users WHERE email = ?').get(email) : null)

      if (!userRow) {
        const uid = generateSortableId('usr')
        const handle = (email.split('@')[0] || 'sso').replace(/[^a-z0-9_.-]/g, '').slice(0, 20) || 'sso'
        const uniqueUsername = `${handle}_${generateHighEntropyToken(5).toLowerCase()}`
        coreDb.prepare(`
          INSERT INTO users (
            id, username, display_name, email, password_hash, role, is_platform_superadmin,
            must_change_password, default_workspace_id, status, monthly_quota_usd_micros, session_epoch, created_at, updated_at
          ) VALUES (?, ?, ?, ?, '', ?, 0, 0, ?, 'active', 0, 1, ?, ?)
        `).run(uid, uniqueUsername, displayName, email, conn.default_role, ws.id, nowIso, nowIso)
        userRow = coreDb.prepare('SELECT * FROM users WHERE id = ?').get(uid)
      }

      if (userRow.status !== 'active') throw Object.assign(new Error('该企业账号已被冻结。'), { status: 403 })

      if (!identity) {
        coreDb.prepare(`
          INSERT OR IGNORE INTO user_identities (id, user_id, provider_type, provider_id, subject_identifier, verified_at, metadata_json, created_at)
          VALUES (?, ?, 'oidc_sso', ?, ?, ?, ?, ?)
        `).run(generateSortableId('idn'), userRow.id, conn.id, subject, nowIso, JSON.stringify({ email }), nowIso)
      }

      coreDb.prepare(`
        INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, member_monthly_limit_micros, status, joined_at, updated_at)
        VALUES (?, ?, ?, 0, 'active', ?, ?)
      `).run(ws.id, userRow.id, conn.default_role, nowIso, nowIso)

      const session = createSessionForUser(userRow, { ...meta, activeWorkspaceId: ws.id })
      coreDb.exec('COMMIT')
      return session
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  return {
    hasOwnerInitialized,
    bootstrapOwner,
    login,
    changeOwnPassword,
    logout,
    authenticateRequest,
    assertPermission,
    requestOtpChallenge,
    verifyOtpAndAuthenticate,
    getPublicOtpCapabilities,
    getOtpSettingsSummary,
    saveOtpSettings,
    probeOtpChannel,
    listUserWorkspaces,
    createWorkspace,
    switchActiveWorkspace,
    listWorkspaceMembers,
    createWorkspaceInvite,
    listWorkspaceInvites,
    revokeWorkspaceInvite,
    inspectWorkspaceInvite,
    acceptWorkspaceInvite,
    getTenantByokSummary,
    resolveTenantByokRuntime,
    saveTenantByok,
    clearTenantByok,
    listAllWorkspaces,
    updateWorkspaceGovernance,
    cryptoShredWorkspace,
    saveWorkspaceSsoConnection,
    getWorkspaceSsoSummary,
    discoverSsoConnection,
    beginOidcAuthorization,
    completeOidcCallback,
    listUsers,
    createUser,
    issueFirstLoginLink,
    inspectFirstLoginToken,
    completeFirstLoginWithToken,
    updateUser,
    deleteUser,
    getUserByokSummary,
    resolveUserByokRuntime,
    saveUserByok,
    clearUserByok,
    listWebProjects,
    loadWebProject,
    saveWebProject,
    mutateWebProject,
  }
}
