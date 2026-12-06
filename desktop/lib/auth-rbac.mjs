import crypto from 'node:crypto'
import { generateHighEntropyToken, generateSortableId } from './db-core.mjs'
import { maskSecret, openSecret, sealSecret } from './secret-vault.mjs'
import { assertSafeEndpointUrl } from './ssrf-guard.mjs'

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

export function createAuthRbacController(studioDb, vaultOptions = {}) {
  const { coreDb } = studioDb

  function sanitizeUser(row) {
    if (!row) return null
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      status: row.status,
      monthlyQuotaMicros: Number(row.monthly_quota_usd_micros || 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  function hasOwnerInitialized() {
    const row = coreDb.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'owner'").get()
    return Number(row?.cnt || 0) > 0
  }

  function createSessionForUser(userRow, { ipHint = '', userAgent = '', ttlSeconds = 7 * 86400 } = {}) {
    const rawSessionToken = generateHighEntropyToken(32)
    const csrfToken = generateHighEntropyToken(24)
    const tokenHash = sha256Hex(rawSessionToken)
    const now = Date.now()
    const expiresAt = new Date(now + ttlSeconds * 1000).toISOString()
    coreDb.prepare(`
      INSERT INTO user_sessions (
        id, user_id, token_hash, session_epoch, csrf_token, expires_at, ip_hint, user_agent, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      generateSortableId('ses'),
      userRow.id,
      tokenHash,
      userRow.session_epoch,
      csrfToken,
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
        INSERT INTO users (id, username, display_name, password_hash, role, status, monthly_quota_usd_micros, session_epoch, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'owner', 'active', 0, 1, ?, ?)
      `).run(id, cleanUsername, String(displayName || cleanUsername).trim().slice(0, 60), pwdHash, now, now)
      const userRow = coreDb.prepare('SELECT * FROM users WHERE id = ?').get(id)
      const session = createSessionForUser(userRow, meta)
      coreDb.exec('COMMIT')
      return session
    } catch (err) {
      coreDb.exec('ROLLBACK')
      throw err
    }
  }

  function login({ username, password }, meta = {}) {
    const cleanUsername = String(username || '').trim().toLowerCase()
    const userRow = coreDb.prepare('SELECT * FROM users WHERE username = ?').get(cleanUsername)
    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      throw Object.assign(new Error('用户名或密码不正确。'), { status: 401 })
    }
    if (userRow.status !== 'active') {
      throw Object.assign(new Error('该账号已被冻结，请联系平台管理员。'), { status: 403 })
    }
    return createSessionForUser(userRow, meta)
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

    return {
      sessionId: row.session_id,
      csrfToken: row.csrf_token,
      user: sanitizeUser(row),
    }
  }

  function assertPermission(authContext, permission) {
    if (!authContext?.user) {
      throw Object.assign(new Error('请先登录 Web 工作台。'), { status: 401 })
    }
    const allowed = ROLE_PERMISSIONS[authContext.user.role]
    if (!allowed || !allowed.has(permission)) {
      throw Object.assign(new Error(`当前角色 (${authContext.user.role}) 无权执行此操作 (${permission})。`), { status: 403 })
    }
  }

  // --- Admin / Owner User Management ---
  function listUsers() {
    const mStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString()
    const users = coreDb.prepare('SELECT * FROM users ORDER BY created_at ASC').all()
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

  function createUser(actorUser, { username, displayName = '', password, role = 'creator', monthlyQuotaMicros }) {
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
    const pwdHash = hashPassword(password)
    const defaultQuota = studioDb.getSystemSettings().defaultUserQuotaMicros
    const quota = monthlyQuotaMicros !== undefined ? Math.max(0, Math.round(Number(monthlyQuotaMicros) || 0)) : defaultQuota
    const now = new Date().toISOString()
    const id = generateSortableId('usr')
    coreDb.prepare(`
      INSERT INTO users (id, username, display_name, password_hash, role, status, monthly_quota_usd_micros, session_epoch, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'active', ?, 1, ?, ?)
    `).run(id, cleanUsername, String(displayName || cleanUsername).trim().slice(0, 60), pwdHash, role, quota, now, now)
    return sanitizeUser(coreDb.prepare('SELECT * FROM users WHERE id = ?').get(id))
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
      coreDb.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(target.id)
      coreDb.prepare('DELETE FROM user_byok_vault WHERE user_id = ?').run(target.id)
      coreDb.prepare('DELETE FROM web_projects WHERE owner_user_id = ?').run(target.id)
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

  // --- Tenant-Isolated Web Projects ---
  function listWebProjects(userId, includeBytes = false) {
    const rows = coreDb.prepare(`
      SELECT id, name, revision, deleted_at, asset_count, result_count, bytes, updated_at
      FROM web_projects
      WHERE owner_user_id = ?
      ORDER BY updated_at DESC
    `).all(userId)
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      revision: r.revision,
      deletedAt: r.deleted_at || null,
      assetCount: r.asset_count,
      resultCount: r.result_count,
      ...(includeBytes ? { bytes: r.bytes } : {}),
      updatedAt: r.updated_at,
    }))
  }

  function loadWebProject(userId, projectId) {
    const row = coreDb.prepare('SELECT * FROM web_projects WHERE id = ? AND owner_user_id = ?').get(String(projectId || ''), userId)
    if (!row) throw Object.assign(new Error('项目不存在或无权访问。'), { status: 404 })
    return {
      id: row.id,
      name: row.name,
      version: 1,
      revision: row.revision,
      deletedAt: row.deleted_at || null,
      updatedAt: row.updated_at,
      workspace: JSON.parse(row.workspace_json || '{"schemaVersion":1}'),
    }
  }

  function saveWebProject(userId, input = {}, sanitizeWorkspaceFn = (x) => x) {
    const id = String(input.id || '').trim()
    if (!id) throw Object.assign(new Error('项目 ID 不能为空。'), { status: 400 })
    const existing = coreDb.prepare('SELECT * FROM web_projects WHERE id = ?').get(id)
    if (existing && existing.owner_user_id !== userId) {
      throw Object.assign(new Error('无权修改其他成员的项目。'), { status: 403 })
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
    const nextRev = (existing?.revision || 0) + 1
    const now = new Date().toISOString()
    const assetCount = Array.isArray(workspace?.batchFiles) ? workspace.batchFiles.length : 0
    const resultCount = Array.isArray(workspace?.history) ? workspace.history.length : 0

    if (existing) {
      coreDb.prepare(`
        UPDATE web_projects
        SET name = ?, revision = ?, workspace_json = ?, asset_count = ?, result_count = ?, bytes = ?, updated_at = ?
        WHERE id = ? AND owner_user_id = ?
      `).run(name, nextRev, workspaceJson, assetCount, resultCount, bytes, now, id, userId)
    } else {
      coreDb.prepare(`
        INSERT INTO web_projects (id, owner_user_id, name, revision, is_demo, workspace_json, asset_count, result_count, bytes, updated_at)
        VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
      `).run(id, userId, name, nextRev, workspaceJson, assetCount, resultCount, bytes, now)
    }
    return { id, name, revision: nextRev, updatedAt: now, deletedAt: null, assetCount, resultCount, bytes }
  }

  function mutateWebProject(userId, input = {}) {
    const id = String(input.id || '').trim()
    const row = coreDb.prepare('SELECT * FROM web_projects WHERE id = ? AND owner_user_id = ?').get(id, userId)
    if (!row) throw Object.assign(new Error('项目不存在或无权访问。'), { status: 404 })
    if (Number(row.revision) !== Number(input.revision)) {
      throw Object.assign(new Error('项目已被更新，请刷新列表后重试。'), { status: 409 })
    }
    const now = new Date().toISOString()
    if (input.action === 'purge') {
      if (!row.deleted_at) throw Object.assign(new Error('请先移入最近删除。'), { status: 400 })
      if (input.confirmName !== row.name) throw Object.assign(new Error('确认名称不匹配，未删除。'), { status: 400 })
      coreDb.prepare('DELETE FROM web_projects WHERE id = ? AND owner_user_id = ?').run(id, userId)
      return { id, purged: true }
    }
    const nextRev = row.revision + 1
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

  return {
    hasOwnerInitialized,
    bootstrapOwner,
    login,
    logout,
    authenticateRequest,
    assertPermission,
    listUsers,
    createUser,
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
