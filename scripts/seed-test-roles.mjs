#!/usr/bin/env node
/**
 * Idempotent Local Multi-Role Test Seeder (`npm run seed:roles`):
 * Safely provisions passwordless Email-OTP test identities, workspaces, an invite link,
 * and client review share links in `.local` for local multi-role testing.
 * Refuses to run when Production Clean-Slate Lock (`production_clean_slate = '1'`) is active.
 */
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStudioDatabases, generateHighEntropyToken, generateSortableId } from '../desktop/lib/db-core.mjs'
import { createTenantDek } from '../desktop/lib/secret-vault.mjs'
import { renderStudioIconPngBuffer } from '../desktop/lib/png-icon.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const dataDir = process.env.DATA_DIR || path.join(root, '.local')
const port = Number(process.env.PORT || 8798)

const db = createStudioDatabases(dataDir)

try {
  if (db.getSystemSettings().productionCleanSlate) {
    console.error('[seed:roles] Refused: production_clean_slate lock is active on this database.')
    process.exit(1)
  }

  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const vaultOptions = { keyDir: dataDir }

  function upsertOtpUser({ email, username, displayName, role = 'creator', quotaMicros = 0 }) {
    const cleanEmail = email.toLowerCase().trim()
    let user = db.coreDb.prepare('SELECT * FROM users WHERE email = ? OR username = ?').get(cleanEmail, username)
    if (!user) {
      const uid = generateSortableId('usr')
      db.coreDb.prepare(`
        INSERT INTO users (
          id, username, display_name, email, phone, password_hash, role, is_platform_superadmin,
          must_change_password, status, monthly_quota_usd_micros, session_epoch, created_at, updated_at
        ) VALUES (?, ?, ?, ?, '', '', ?, 0, 0, 'active', ?, 1, ?, ?)
      `).run(uid, username, displayName, cleanEmail, role, quotaMicros, nowIso, nowIso)
      user = db.coreDb.prepare('SELECT * FROM users WHERE id = ?').get(uid)
    }
    db.coreDb.prepare(`
      INSERT OR IGNORE INTO user_identities (id, user_id, provider_type, provider_id, subject_identifier, verified_at, created_at)
      VALUES (?, ?, 'email_otp', 'default', ?, ?, ?)
    `).run(generateSortableId('idn'), user.id, cleanEmail, nowIso, nowIso)
    return user
  }

  function upsertWorkspace({ slug, name, kind, planTier, ownerId, promoMicros = 0, monthlyMicros = 0, topupMicros = 0 }) {
    let ws = db.coreDb.prepare('SELECT * FROM workspaces WHERE slug = ?').get(slug)
    const total = promoMicros + monthlyMicros + topupMicros
    if (!ws) {
      const wsId = generateSortableId('ws')
      const dek = createTenantDek(vaultOptions)
      const seedExp = planTier === 'seed' ? new Date(nowMs + 30 * 86400_000).toISOString() : null
      db.coreDb.prepare(`
        INSERT INTO workspaces (
          id, slug, name, kind, plan_tier, credit_balance_micros,
          promo_credits_micros, monthly_credits_micros, topup_credits_micros,
          total_recharged_micros, total_promo_granted_micros, seed_expires_at,
          allow_platform_pool, allow_tenant_byok, allow_personal_byok, white_label_enabled,
          encrypted_tenant_dek, status, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?, 'active', ?, ?, ?)
      `).run(
        wsId,
        slug,
        name,
        kind,
        planTier,
        total,
        promoMicros,
        monthlyMicros,
        topupMicros,
        monthlyMicros + topupMicros,
        promoMicros,
        seedExp,
        ['team', 'enterprise'].includes(planTier) ? 1 : 0,
        ['pro', 'team', 'enterprise'].includes(planTier) ? 1 : 0,
        dek,
        ownerId,
        nowIso,
        nowIso,
      )
      if (total > 0) {
        db.coreDb.prepare(`
          INSERT INTO credit_transactions (
            id, workspace_id, user_id, kind, bucket, delta_micros, balance_after_micros, plan_tier_after, title, ref_id, created_at
          ) VALUES (?, ?, ?, 'founder_grant', ?, ?, ?, ?, ?, '', ?)
        `).run(
          generateSortableId('ctx'),
          wsId,
          ownerId,
          promoMicros > 0 && topupMicros === 0 ? 'promo' : 'topup',
          total,
          total,
          planTier,
          planTier === 'seed' ? '新用户注册 · 创世体验算力礼包' : `${planTier.toUpperCase()} 测试角色预置算力包`,
          nowIso,
        )
      }
      ws = db.coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get(wsId)
    }
    return ws
  }

  function enrollMember(wsId, userId, role, limitMicros = 0, setAsDefault = true) {
    db.coreDb.prepare(`
      INSERT OR REPLACE INTO workspace_members (workspace_id, user_id, role, member_monthly_limit_micros, status, joined_at, updated_at)
      VALUES (?, ?, ?, ?, 'active', ?, ?)
    `).run(wsId, userId, role, limitMicros, nowIso, nowIso)
    if (setAsDefault) {
      db.coreDb.prepare('UPDATE users SET default_workspace_id = ? WHERE id = ?').run(wsId, userId)
    }
  }

  // 1. Personal Starter User (`starter@studio.test` · 30 算力点)
  const starterUser = upsertOtpUser({ email: 'starter@studio.test', username: 'demo_starter', displayName: '林晓 (Starter 个人体验)', role: 'creator' })
  const starterWs = upsertWorkspace({
    slug: 'demo-personal-starter',
    name: '林晓的个人空间',
    kind: 'personal',
    planTier: 'seed',
    ownerId: starterUser.id,
    promoMicros: 300_000, // 30 算力点
  })
  enrollMember(starterWs.id, starterUser.id, 'owner')

  // 2. Personal Pro User (`pro@studio.test` · 1,200 算力点 三桶结构)
  const proUser = upsertOtpUser({ email: 'pro@studio.test', username: 'demo_pro', displayName: '陈默 (Pro 独立摄影师)', role: 'creator' })
  const proWs = upsertWorkspace({
    slug: 'demo-personal-pro',
    name: '陈默 Pro 视觉工作室',
    kind: 'personal',
    planTier: 'pro',
    ownerId: proUser.id,
    promoMicros: 100_000,   // 10 赠送点
    monthlyMicros: 300_000, // 30 月度点
    topupMicros: 8_000_000, // 800 永久点 => 合计 840 算力点
  })
  enrollMember(proWs.id, proUser.id, 'owner')

  // 3. Enterprise Workspace + Admin / Creator / Viewer
  const entAdmin = upsertOtpUser({ email: 'admin@acme.test', username: 'acme_admin', displayName: '周总监 (Acme 企业管理员)', role: 'admin' })
  const entCreator = upsertOtpUser({ email: 'designer@acme.test', username: 'acme_designer', displayName: '阿杰 (Acme 资深设计师)', role: 'creator', quotaMicros: 5_000_000 })
  const entViewer = upsertOtpUser({ email: 'viewer@acme.test', username: 'acme_viewer', displayName: '王经理 (品牌审稿方·只读)', role: 'viewer' })

  const entWs = upsertWorkspace({
    slug: 'demo-acme-enterprise',
    name: 'Acme 品牌视觉中心 (Enterprise)',
    kind: 'team',
    planTier: 'enterprise',
    ownerId: entAdmin.id,
    monthlyMicros: 20_000_000, // 2,000 月度点
    topupMicros: 30_000_000,   // 3,000 永久点 => 5,000 算力点
  })
  enrollMember(entWs.id, entAdmin.id, 'owner', 0)
  enrollMember(entWs.id, entCreator.id, 'creator', 5_000_000) // 月限额 500 算力点
  enrollMember(entWs.id, entViewer.id, 'viewer', 0)

  // 4. Create / reuse an active Enterprise Invite Link (`/invite/:token`)
  let invite = db.coreDb.prepare(`
    SELECT token FROM workspace_invites
    WHERE workspace_id = ? AND revoked_at IS NULL AND used_count < max_uses
    ORDER BY created_at DESC LIMIT 1
  `).get(entWs.id)
  if (!invite) {
    const token = generateHighEntropyToken(20)
    db.coreDb.prepare(`
      INSERT INTO workspace_invites (
        token, workspace_id, role, member_monthly_limit_micros, note, max_uses, used_count, expires_at, created_by, created_at
      ) VALUES (?, ?, 'creator', 3000000, '测试角色免密入驻邀请', 20, 0, ?, ?, ?)
    `).run(token, entWs.id, new Date(nowMs + 7 * 86400_000).toISOString(), entAdmin.id, nowIso)
    invite = { token }
  }

  // 5. Create / reuse 2 external WeChat client review share links (`/s/:token`: Proof & Live-Copy)
  const existingShares = db.coreDb.prepare(`
    SELECT token, share_mode FROM share_links
    WHERE is_demo = 1 AND revoked_at IS NULL
    ORDER BY created_at ASC
  `).all()

  let proofToken = existingShares.find((s) => s.share_mode === 'proof')?.token || ''
  let liveCopyToken = existingShares.find((s) => s.share_mode === 'live_copy')?.token || ''

  const samplePngDataUrl = `data:image/png;base64,${renderStudioIconPngBuffer(512, { accentColor: '#3B6EF6' }).toString('base64')}`

  if (!proofToken) {
    proofToken = db.createShareLink({
      ownerUserId: proUser.id,
      workspaceId: proWs.id,
      title: '秋季新品护肤精华 · 主视觉审稿单',
      workflowLabel: '商业精修定稿',
      promptExcerpt: '琥珀磨砂精华瓶置于天然洞石台面，晨光柔焦反射',
      afterDataUrl: samplePngDataUrl,
      width: 1024,
      height: 1024,
      ttlHours: 720,
      shareMode: 'proof',
      brandNameOverride: '陈默 Pro 视觉工作室',
      isDemo: true,
    }).token
  }

  if (!liveCopyToken) {
    liveCopyToken = db.createShareLink({
      ownerUserId: entCreator.id,
      workspaceId: entWs.id,
      title: '双十二大促海报 · 免PS改字活卡',
      workflowLabel: '客户自助改字',
      promptExcerpt: '锁死底图主体，开放促销标题给甲方运营自助修改下载',
      afterDataUrl: samplePngDataUrl,
      width: 1024,
      height: 1024,
      ttlHours: 720,
      shareMode: 'live_copy',
      overlayLayers: [
        { id: 'headline', text: '限时焕新礼遇 · 全场立减', xPct: 50, yPct: 18, fontSize: 36, color: '#FFFFFF', pill: true },
      ],
      brandNameOverride: 'Acme 品牌视觉中心',
      isDemo: true,
    }).token
  }

  const lanIps = []
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) {
      if (n && n.family === 'IPv4' && !n.internal) lanIps.push(n.address)
    }
  }
  const localBase = `http://127.0.0.1:${port}`
  const lanBase = lanIps[0] ? `http://${lanIps[0]}:${port}` : localBase

  console.log(JSON.stringify({
    ok: true,
    localBase,
    lanBase,
    urls: {
      founderOpsLocal: `${localBase}/ops`,
      founderOpsLan: `${lanBase}/ops`,
      studioAppLocal: `${localBase}/`,
      studioAppLan: `${lanBase}/`,
      enterpriseOrgLocal: `${localBase}/org`,
      enterpriseOrgLan: `${lanBase}/org`,
      teamInviteLocal: `${localBase}/invite/${invite.token}`,
      teamInviteLan: `${lanBase}/invite/${invite.token}`,
      shareProofLocal: `${localBase}/s/${proofToken}`,
      shareProofLan: `${lanBase}/s/${proofToken}`,
      shareLiveCopyLocal: `${localBase}/s/${liveCopyToken}`,
      shareLiveCopyLan: `${lanBase}/s/${liveCopyToken}`,
    },
    otpAccounts: [
      { role: '个人 Starter 体验用户', email: 'starter@studio.test', credits: '30 算力点' },
      { role: '个人 Pro 专业版用户', email: 'pro@studio.test', credits: '840 算力点 (含三桶)' },
      { role: '企业旗舰管理员 (Owner/Admin)', email: 'admin@acme.test', credits: '5,000 算力点' },
      { role: '企业设计师 (Creator)', email: 'designer@acme.test', credits: '共享企业池 (月限 500 点)' },
      { role: '企业只读审阅员 (Viewer)', email: 'viewer@acme.test', credits: '纯只读零扣费' },
    ],
  }, null, 2))
} finally {
  db.close()
}
