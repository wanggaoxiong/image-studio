import test from 'node:test'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { creditsToMicros, formatCreditsFromMicros, microsToCredits } from '../web/shared/finops-estimator.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

function extractCookie(response) {
  const raw = response.headers.get('set-cookie') || ''
  return raw.split(';')[0] || ''
}

test('Credits math & 3-Bucket Waterfall Ledger: deducts promo -> monthly -> topup, refunds topup first on settle, and restores exact buckets on failure', async () => {
  assert.equal(microsToCredits(1_000_000), 100)
  assert.equal(creditsToMicros(100), 1_000_000)
  assert.equal(formatCreditsFromMicros(10_000_000), '1,000 算力点')
  assert.equal(formatCreditsFromMicros(35_000), '3.5 算力点')

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'image-studio-waterfall-'))
  const db = createStudioDatabases(tmpDir)
  try {
    const now = new Date().toISOString()
    db.coreDb.prepare(`
      INSERT INTO workspaces (
        id, slug, name, kind, plan_tier, credit_balance_micros,
        promo_credits_micros, monthly_credits_micros, topup_credits_micros,
        total_recharged_micros, total_promo_granted_micros, status, created_at, updated_at
      ) VALUES ('ws_w1', 'w1', '测试三桶空间', 'personal', 'pro', 0, 0, 0, 0, 0, 0, 'active', ?, ?)
    `).run(now, now)

    // Grant 20 promo points, 30 monthly points, 100 permanent topup points => 150 points (1,500,000 micros)
    db.grantWorkspaceCredits({ workspaceId: 'ws_w1', creditsMicros: 200_000, bucket: 'promo', note: '新客赠金' })
    db.grantWorkspaceCredits({ workspaceId: 'ws_w1', creditsMicros: 300_000, bucket: 'monthly', note: '月度配额' })
    db.grantWorkspaceCredits({ workspaceId: 'ws_w1', creditsMicros: 1_000_000, bucket: 'topup', note: '付费充值包' })

    // Reserve 60 points (600,000 micros): should consume 20 promo + 30 monthly + 10 topup
    const reserved = db.reserveLedger({
      idempotencyKey: 'idem_waterfall_1',
      userId: 'u1',
      workspaceId: 'ws_w1',
      billingSource: 'platform',
      keyTrack: 'platform_pool',
      retailMultiplier: 1.5,
      deductWorkspaceWallet: true,
      reservedMicros: 600_000,
    })
    assert.equal(reserved.deducted_promo_micros, 200_000)
    assert.equal(reserved.deducted_monthly_micros, 300_000)
    assert.equal(reserved.deducted_topup_micros, 100_000)

    // Settle at 45 points (450,000 retail micros, 300,000 upstream wholesale micros):
    // Unused 15 points (150,000) MUST refund permanent `topup` (100,000) FIRST, then `monthly` (50,000)!
    db.settleLedger(reserved.id, {
      settledMicros: 450_000,
      upstreamCostMicros: 300_000,
      costSource: 'verified_usage',
    })

    const wsAfterSettle = db.coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get('ws_w1')
    assert.equal(wsAfterSettle.promo_credits_micros, 0)
    assert.equal(wsAfterSettle.monthly_credits_micros, 50_000)
    assert.equal(wsAfterSettle.topup_credits_micros, 1_000_000)
    assert.equal(wsAfterSettle.credit_balance_micros, 1_050_000)
    assert.equal(wsAfterSettle.total_consumed_micros, 450_000)

    // Reserve another 20 points (5 monthly + 15 topup), then release on upstream error -> 100% exact bucket restore!
    const failedLedger = db.reserveLedger({
      idempotencyKey: 'idem_waterfall_fail',
      userId: 'u1',
      workspaceId: 'ws_w1',
      billingSource: 'platform',
      keyTrack: 'platform_pool',
      deductWorkspaceWallet: true,
      reservedMicros: 200_000,
    })
    assert.equal(failedLedger.deducted_monthly_micros, 50_000)
    assert.equal(failedLedger.deducted_topup_micros, 150_000)

    db.releaseLedger(failedLedger.id, 'HTTP_502_UPSTREAM')
    const wsRestored = db.coreDb.prepare('SELECT * FROM workspaces WHERE id = ?').get('ws_w1')
    assert.equal(wsRestored.monthly_credits_micros, 50_000)
    assert.equal(wsRestored.topup_credits_micros, 1_000_000)
    assert.equal(wsRestored.credit_balance_micros, 1_050_000)

    // Verify Founder Single-Book Margin calculation:
    // Paid consumed = 250,000 (from monthly), Promo consumed = 200,000, Upstream cost = 300,000 => Net realized = -50,000 (accounts for promo burn!)
    const cockpit = db.getFounderBusinessCockpit()
    assert.equal(cockpit.ledgerSummary.totalCashRechargedMicros, 1_300_000)
    assert.equal(cockpit.ledgerSummary.totalPromoGrantedMicros, 200_000)
    assert.equal(cockpit.ledgerSummary.paidConsumedMicros, 250_000)
    assert.equal(cockpit.ledgerSummary.promoConsumedMicros, 200_000)
    assert.equal(cockpit.ledgerSummary.totalUpstreamCostMicros, 300_000)
    assert.equal(cockpit.ledgerSummary.realizedGrossProfitMicros, -50_000)
  } finally {
    db.close()
  }
})

test('Phase 4E End-to-End: Role Secret/Source Isolation, Foundry Guard 429 Auto-Failover, ContentFilter Trace Audit, VM Advisor & Cloud Templates', async (t) => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'image-studio-phase4e-'))
  const dataDir = path.join(tmpDir, 'data')
  const staticDir = path.join(tmpDir, 'dist')
  const configPath = path.join(dataDir, 'image-studio.config.json')
  await mkdir(dataDir, { recursive: true })
  await mkdir(staticDir, { recursive: true })
  await writeFile(path.join(staticDir, 'index.html'), '<!doctype html><html><body>Studio</body></html>')

  let primaryMode = '429'
  const primaryHeadersSeen = []
  let primaryHits = 0
  let backupHits = 0

  // Primary Gateway: Foundry Guard Node #1
  const mockFoundryPrimary = createServer((req, res) => {
    primaryHits += 1
    primaryHeadersSeen.push({
      traceId: req.headers['x-trace-id'] || '',
      workspaceId: req.headers['x-workspace-id'] || '',
      model: req.headers['x-studio-model'] || '',
    })
    if (primaryMode === '429') {
      res.writeHead(429, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { code: '429', message: 'Foundry Guard RPM saturated' } }))
      return
    }
    if (primaryMode === 'content_filter') {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        error: {
          code: 'content_filter',
          innererror: { code: 'ResponsibleAIPolicyViolation' },
          message: 'The request was rejected by Azure AI Content Safety.',
        },
      }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      data: [{ b64_json: samplePngBase64 }],
      usage: { cost_usd: 0.04 },
    }))
  })

  // Backup Gateway: Azure Sweden Node #2
  const mockBackupNode = createServer((req, res) => {
    backupHits += 1
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      data: [{ b64_json: samplePngBase64 }],
      usage: { cost_usd: 0.04 },
    }))
  })

  mockFoundryPrimary.listen(0, '127.0.0.1')
  mockBackupNode.listen(0, '127.0.0.1')
  await Promise.all([once(mockFoundryPrimary, 'listening'), once(mockBackupNode, 'listening')])

  const proc = spawn(process.execPath, [path.join(root, 'desktop/server.mjs')], {
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      STUDIO_MODE: 'saas',
      STUDIO_OTP_DEV_SANDBOX: '1',
      ALLOW_HTTP_LOOPBACK: '1',
      IMAGE_STUDIO_MASTER_KEY: 'phase4e-founder-cockpit-32bytes!',
      DATA_DIR: dataDir,
      STATIC_DIR: staticDir,
      CONFIG_PATH: configPath,
      AZURE_OPENAI_BASE_URL: `http://127.0.0.1:${mockFoundryPrimary.address().port}/openai/v1`,
      AZURE_OPENAI_API_KEY: 'env-fallback-key',
      AZURE_OPENAI_IMAGE_MODEL: 'gpt-image-2.5-flare',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let port = 0
  proc.stdout.setEncoding('utf8')
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timeout')), 10_000)
    proc.stdout.on('data', (chunk) => {
      const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(chunk)
      if (m) { clearTimeout(timer); port = Number(m[1]); resolve() }
    })
    proc.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Exited (${code})`)) })
  })

  t.after(async () => {
    proc.kill('SIGTERM')
    mockFoundryPrimary.closeAllConnections()
    mockBackupNode.closeAllConnections()
    await Promise.all([
      once(proc, 'exit').catch(() => {}),
      new Promise((r) => mockFoundryPrimary.close(r)),
      new Promise((r) => mockBackupNode.close(r)),
    ])
  })

  const base = `http://127.0.0.1:${port}`
  const sessJson = await (await fetch(`${base}/api/session`)).json()
  const sessionToken = sessJson.token

  const callApi = async (pathname, { method = 'GET', body, cookie = '', csrf = '', ua = '' } = {}) => {
    const headers = {
      Origin: base,
      'X-Image-Studio-Token': sessionToken,
    }
    if (cookie) headers.Cookie = cookie
    if (csrf) headers['X-CSRF-Token'] = csrf
    if (ua) headers['User-Agent'] = ua
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(`${base}${pathname}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const json = await res.json().catch(() => ({}))
    return { status: res.status, json, cookie: extractCookie(res) }
  }

  // 0. Fresh SaaS boot BEFORE owner setup MUST report initialized: false so Founder sees the Owner Bootstrap screen!
  const preInitStatus = (await callApi('/api/auth/status')).json
  assert.equal(preInitStatus.initialized, false)
  assert.equal(preInitStatus.hasPlatformOwner, false)

  // 1. Bootstrap Platform Founder (SuperAdmin)
  const bootRes = await callApi('/api/auth/bootstrap-owner', {
    method: 'POST',
    body: { username: 'founder', displayName: 'Founder Eric', password: 'FounderPassword#2026' },
  })
  assert.equal(bootRes.status, 200)
  const founderCookie = bootRes.cookie
  const founderCsrf = bootRes.json.csrfToken

  // Founder sees full source bundle & build commands
  const founderVer = (await callApi('/api/system/version', { cookie: founderCookie })).json
  assert.equal(founderVer.canViewSourceBuild, true)
  assert.ok(founderVer.buildCommands.length >= 5)
  assert.ok(founderVer.releases.sourceBundleFilename)

  // Founder configures Primary Foundry Guard (P1) + Backup Node (P2)
  const gw1Res = await callApi('/api/admin/upstreams', {
    method: 'POST',
    cookie: founderCookie,
    csrf: founderCsrf,
    body: {
      name: 'Foundry Guard Primary',
      provider: 'azure-openai',
      baseUrl: `http://127.0.0.1:${mockFoundryPrimary.address().port}/openai/v1`,
      apiKey: 'fg-secret-key-primary',
      priority: 1,
      isFoundryGuard: true,
    },
  })
  assert.equal(gw1Res.status, 200)

  const gw2Res = await callApi('/api/admin/upstreams', {
    method: 'POST',
    cookie: founderCookie,
    csrf: founderCsrf,
    body: {
      name: 'Azure Sweden Backup',
      provider: 'azure-openai',
      baseUrl: `http://127.0.0.1:${mockBackupNode.address().port}/openai/v1`,
      apiKey: 'az-secret-key-backup',
      priority: 2,
      isFoundryGuard: false,
    },
  })
  assert.equal(gw2Res.status, 200)

  // Founder issues a Pro 100-credit redemption card (topup bucket)
  const issueRes = await callApi('/api/admin/redemption-codes', {
    method: 'POST',
    cookie: founderCookie,
    csrf: founderCsrf,
    body: { planTier: 'pro', creditsMicros: 1_000_000, creditBucket: 'topup', count: 1, note: 'Pro 100点卡' },
  })
  const issued = issueRes.json
  assert.equal(issued.rawCodes.length, 1)

  // 2. External Personal Customer signs up via Email OTP
  const otpReq = await callApi('/api/auth/otp/request', {
    method: 'POST',
    body: { contact: 'alice@creator.io' },
  })
  const otpChallenge = otpReq.json
  const otpVerify = await callApi('/api/auth/otp/verify', {
    method: 'POST',
    body: { contact: 'alice@creator.io', code: otpChallenge.devSandboxCode, displayName: 'Alice' },
  })
  assert.equal(otpVerify.status, 200)
  const aliceCookie = otpVerify.cookie
  const aliceSession = otpVerify.json
  const aliceCsrf = aliceSession.csrfToken
  assert.equal(aliceSession.user.isPlatformSuperadmin, false)

  // 3. Verify Strict Role Isolation: Alice CANNOT see source bundles, build commands, wholesale rates, or /api/admin/*
  const aliceVer = (await callApi('/api/system/version', { cookie: aliceCookie })).json
  assert.equal(aliceVer.canViewSourceBuild, false)
  assert.deepEqual(aliceVer.buildCommands, [])
  assert.equal(aliceVer.releases.sourceBundleFilename, undefined)
  assert.equal(aliceVer.lanUrls, undefined)

  const aliceRates = (await callApi('/api/finops/rates', { cookie: aliceCookie })).json
  assert.equal(aliceRates.wholesaleRedacted, true)
  assert.equal(aliceRates.canEdit, false)

  const aliceCockpitForbidden = await callApi('/api/admin/cockpit', { cookie: aliceCookie })
  assert.equal(aliceCockpitForbidden.status, 403)
  assert.equal((await callApi('/api/admin/customers', { cookie: aliceCookie })).status, 403)
  const aliceBuildScriptForbidden = await callApi('/api/admin/build-script?target=mac-arm64', { cookie: aliceCookie })
  assert.equal(aliceBuildScriptForbidden.status, 403)

  // 4. Alice redeems the Pro 100-credit card & saves a cross-device Cloud Template
  const redeemRes = await callApi('/api/billing/redeem', {
    method: 'POST',
    cookie: aliceCookie,
    csrf: aliceCsrf,
    body: { code: issued.rawCodes[0] },
  })
  const redeemData = redeemRes.json
  assert.equal(redeemData.ok, true)
  assert.equal(redeemData.planTier, 'pro')
  assert.equal(redeemData.topupCreditsMicros, 1_000_000)

  const saveTplRes = await callApi('/api/user/templates', {
    method: 'POST',
    cookie: aliceCookie,
    csrf: aliceCsrf,
    body: {
      id: 'tpl_roam_1',
      name: '极简护肤精修配方',
      category: 'ecommerce',
      workflow: 'generate',
      settings: { workflow: 'generate', prompt: '极简磨砂玻璃护肤瓶，柔和漫反射晨光' },
    },
  })
  assert.equal(saveTplRes.status, 200)
  const listTpl = (await callApi('/api/user/templates', { cookie: aliceCookie })).json
  assert.equal(listTpl.templates.length, 1)
  assert.equal(listTpl.templates[0].name, '极简护肤精修配方')

  // 5. Alice generates on Mobile User-Agent while Primary Foundry Guard returns 429 -> Auto-Failover to Backup Node!
  primaryMode = '429'
  const genRes = await callApi('/api/images/generate', {
    method: 'POST',
    cookie: aliceCookie,
    csrf: aliceCsrf,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148',
    body: {
      prompt: '琥珀玻璃香水瓶置于天然洞石台面',
      size: '1024x1024',
      quality: 'auto',
      n: 1,
    },
  })
  assert.equal(genRes.status, 200)
  const genOutcome = genRes.json
  assert.equal(genOutcome.images.length, 1)
  assert.equal(genOutcome.gateway.failoverAttempts, 1)
  assert.equal(primaryHits, 1)
  assert.equal(backupHits, 1)
  assert.ok(primaryHeadersSeen[0].traceId.startsWith('tr_'))
  assert.equal(primaryHeadersSeen[0].workspaceId, aliceSession.activeWorkspace.id)
  assert.equal(primaryHeadersSeen[0].model, 'gpt-image-2.5-flare')

  // 6. Test Azure Foundry ContentFilter: does NOT retry backup node, refunds 100% credits, logs to content_filter trace!
  const upList = (await callApi('/api/admin/upstreams', { cookie: founderCookie })).json
  const primaryGw = upList.upstreams.find((g) => g.name === 'Foundry Guard Primary')
  await callApi('/api/admin/upstreams', {
    method: 'POST',
    cookie: founderCookie,
    csrf: founderCsrf,
    body: { ...primaryGw, enabled: true },
  })
  primaryMode = 'content_filter'

  const ledgerBeforeBlock = (await callApi('/api/billing/ledger', { cookie: aliceCookie })).json
  const backupHitsBeforeBlock = backupHits

  const blockedRes = await callApi('/api/images/generate', {
    method: 'POST',
    cookie: aliceCookie,
    csrf: aliceCsrf,
    body: { prompt: 'sensitive test prompt triggering azure rai', size: '1024x1024', quality: 'auto', n: 1 },
  })
  assert.equal(blockedRes.status, 422)
  assert.equal(backupHits, backupHitsBeforeBlock, 'Content filter must never retry backup upstream nodes')

  const ledgerAfterBlock = (await callApi('/api/billing/ledger', { cookie: aliceCookie })).json
  assert.equal(ledgerAfterBlock.wallet.creditBalanceMicros, ledgerBeforeBlock.wallet.creditBalanceMicros, 'Blocked call must refund 100% credits')
  assert.equal(ledgerAfterBlock.usageRecords[0].upstreamCostMicros, undefined)

  // 7. Founder inspects `/api/admin/cockpit` and `/api/admin/traces?category=content_filter`
  const cpRes = await callApi('/api/admin/cockpit', { cookie: founderCookie })
  assert.equal(cpRes.status, 200)
  const cp = cpRes.json
  assert.ok(cp.vmCapacity.cpuCores >= 1)
  assert.ok(cp.vmCapacity.totalMemBytes > 0)
  assert.ok(Array.isArray(cp.vmCapacity.recommendations) && cp.vmCapacity.recommendations.length >= 1)
  assert.equal(cp.upstreams.find((g) => g.name === 'Foundry Guard Primary').error429Count, 1)
  assert.equal(cp.upstreams.find((g) => g.name === 'Azure Sweden Backup').failoverRescues, 1)

  const aliceRow = cp.business.customers.find((c) => c.id === aliceSession.activeWorkspace.id)
  assert.ok(aliceRow)
  assert.equal(aliceRow.allowPersonalByok, true)
  assert.equal(aliceRow.allowTenantByok, false)
  const search = await callApi(`/api/admin/customers?q=${encodeURIComponent(aliceRow.id)}`, { cookie: founderCookie })
  assert.deepEqual(search.json.customers, [aliceRow])
  assert.equal(search.json.more, false)
  assert.equal(aliceRow.upstreamCostMicros, 40_000)
  assert.equal(genOutcome.cost.chargedMicros, 35_000, 'failover must not raise the retail quote')
  assert.equal(aliceRow.totalConsumedMicros, genOutcome.cost.chargedMicros)

  const summary = (await callApi('/api/admin/cockpit?summary=1', { cookie: founderCookie })).json
  assert.deepEqual(summary.business.ledgerSummary, cp.business.ledgerSummary)
  assert.equal(summary.traces.items, undefined)
  assert.equal(summary.traces.stats24h.totalTraces, cp.traces.stats24h.totalTraces)
  const cfTraces = (await callApi('/api/admin/traces?category=content_filter', { cookie: founderCookie })).json
  assert.equal(cfTraces.items.length, 1)
  assert.equal(cfTraces.items[0].statusCategory, 'content_filter')
  assert.equal(cfTraces.items[0].errorCode, 'ResponsibleAIPolicyViolation')

  const foTraces = (await callApi('/api/admin/traces?category=failover', { cookie: founderCookie })).json
  assert.equal(foTraces.items.length, 1)
  assert.equal(foTraces.items[0].clientDevice, 'mobile')
  assert.equal(foTraces.items[0].gatewayName, 'Azure Sweden Backup')
})

test('Customer pages preserve ledger totals; tied trace timestamps never lose or repeat rows', async () => {
  const db = createStudioDatabases(await mkdtemp(path.join(os.tmpdir(), 'studio-page-')))
  try {
    const now = new Date().toISOString()
    const insert = db.coreDb.prepare(`INSERT INTO workspaces (id,slug,name,kind,plan_tier,status,created_at,updated_at,total_recharged_micros)
      VALUES (?,?,?,'personal','seed','active',?,?,100)`)
    for (let i = 0; i < 24; i++) {
      insert.run(`id-${i}`, `slug-${i}`, `Owner-${i}`, now, now)
      db.recordRequestTrace({ traceId: `tr-${i}`, statusCategory: i % 2 ? 'ok' : 'upstream_error' })
    }
    const first = db.getFounderBusinessCockpit({ limit: 20 })
    assert.equal(first.ledgerSummary.totalCashRechargedMicros, 2400)
    assert.equal(first.more, true)
    const other = db.queryBusinessCustomers({ offset: 20 })
    assert.equal(other.more, false)
    assert.equal(new Set([...first.customers, ...other.customers].map(c => c.id)).size, 24)
    assert.equal(db.queryBusinessCustomers({ search: 'OWNER-22' }).customers.length, 1)
    db.telemetryDb.prepare('UPDATE telemetry_request_traces SET created_at = ?').run(now)
    const filter = { limit: 5, category: 'ok', days: 7, includeStats: false }
    assert.equal(db.queryRequestTraces(filter).stats24h, undefined)
    const pages = [db.queryRequestTraces(filter)]
    while (pages.at(-1).next && pages.length < 4) pages.push(db.queryRequestTraces({ ...filter, ...pages.at(-1).next }))
    assert.deepEqual(pages.map(p => p.items.length), [5, 5, 2])
    assert.equal(new Set(pages.flatMap(p => p.items.map(t => t.traceId))).size, 12)
  } finally { db.close() }
})
