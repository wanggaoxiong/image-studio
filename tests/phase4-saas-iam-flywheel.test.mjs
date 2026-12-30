import test from 'node:test'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  createTenantDek,
  openWithTenantDek,
  sealWithTenantDek,
} from '../desktop/lib/secret-vault.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

function extractCookie(response) {
  const raw = response.headers.get('set-cookie') || ''
  return raw.split(';')[0] || ''
}

function makeFakeJwt(claims) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  return `${header}.${payload}.sig`
}

test('Two-Layer Envelope Encryption (MASTER_KEK -> Tenant_DEK): cross-tenant isolation and crypto-shredding', () => {
  const vaultOpts = { masterKey: 'saas-master-kek-32-bytes-secret!!' }
  const dekTenantA = createTenantDek(vaultOpts)
  const dekTenantB = createTenantDek(vaultOpts)
  assert.notEqual(dekTenantA, dekTenantB)

  const cipherA = sealWithTenantDek('sk-tenant-a-corp-secret-9999', dekTenantA, vaultOpts)
  assert.ok(cipherA.startsWith('tenc:v1:aes256gcm:'))
  assert.equal(openWithTenantDek(cipherA, dekTenantA, vaultOpts), 'sk-tenant-a-corp-secret-9999')

  // Tenant B's DEK MUST fail to open Tenant A's secret!
  assert.throws(() => openWithTenantDek(cipherA, dekTenantB, vaultOpts))

  // Crypto-shredding (destroying Tenant A's wrapped DEK) renders cipherA permanently unreadable!
  assert.throws(() => openWithTenantDek(cipherA, '', vaultOpts))
})

test('Phase 4A SaaS Mode: Email/SMS OTP self-signup, Brute-Force 429, 1-Click Invite + Temp-Pass Forced Rotation, Multi-Tenant Isolation, Dual-Track Wallet/Corporate BYOK, OIDC SSO, and Live-Copy Viral Share', async (t) => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'image-studio-phase4-saas-'))
  const dataDir = path.join(tmpDir, 'data')
  const staticDir = path.join(tmpDir, 'dist')
  const configPath = path.join(dataDir, 'image-studio.config.json')
  await mkdir(dataDir, { recursive: true })
  await mkdir(staticDir, { recursive: true })
  await writeFile(path.join(staticDir, 'index.html'), '<!doctype html><html><body>SaaS Shell</body></html>')

  // Mock upstream image provider + mock corporate OIDC Identity Provider
  let upstreamShouldFail = false
  let lastAuthHeaderSeen = ''
  const mockUpstream = createServer(async (req, res) => {
    let rawBody = ''
    for await (const chunk of req) rawBody += chunk

    // Mock OIDC Token Endpoint
    if (req.url === '/oidc/token' && req.method === 'POST') {
      const params = new URLSearchParams(rawBody)
      if (!params.get('code') || !params.get('code_verifier')) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'invalid_request' }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        access_token: 'oidc-access-token-123',
        id_token: makeFakeJwt({
          sub: 'entra-oid-alice-001',
          email: 'alice@acme-corp.example',
          name: 'Alice Chen (SSO)',
        }),
      }))
      return
    }

    lastAuthHeaderSeen = req.headers['api-key'] || req.headers.authorization || ''
    if (upstreamShouldFail) {
      res.writeHead(502, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Upstream temporary outage' } }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      data: [{ b64_json: samplePngBase64 }],
      usage: { input_tokens: 100, output_tokens: 1000, total_tokens: 1100 },
    }))
  })
  mockUpstream.listen(0, '127.0.0.1')
  await once(mockUpstream, 'listening')
  const upstreamPort = mockUpstream.address().port

  const proc = spawn(process.execPath, [path.join(root, 'desktop/server.mjs')], {
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      STUDIO_MODE: 'saas',
      STUDIO_OTP_DEV_SANDBOX: '1',
      ALLOW_HTTP_LOOPBACK: '1',
      IMAGE_STUDIO_MASTER_KEY: 'phase4-saas-master-secret-key-32b!',
      DATA_DIR: dataDir,
      STATIC_DIR: staticDir,
      CONFIG_PATH: configPath,
      AZURE_OPENAI_BASE_URL: `http://127.0.0.1:${upstreamPort}/openai/v1`,
      AZURE_OPENAI_API_KEY: 'platform-pool-secret-key-0001',
      AZURE_OPENAI_IMAGE_MODEL: 'gpt-image-2.5-flare',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let origin = ''
  proc.stdout.setEncoding('utf8')
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('SaaS server startup timeout')), 10_000)
    proc.stdout.on('data', (chunk) => {
      const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(chunk)
      if (match) {
        clearTimeout(timer)
        origin = `http://127.0.0.1:${match[1]}`
        resolve()
      }
    })
    proc.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`SaaS server exited early (${code})`))
    })
  })

  t.after(async () => {
    proc.kill('SIGTERM')
    mockUpstream.closeAllConnections()
    await Promise.all([
      once(proc, 'exit').catch(() => {}),
      new Promise((r) => mockUpstream.close(r)),
    ])
  })

  const sessRes = await fetch(`${origin}/api/session`)
  const sessJson = await sessRes.json()
  assert.equal(sessJson.studioMode, 'saas')
  assert.equal(sessJson.authenticated, false)
  const sessionToken = sessJson.token

  const callApi = async (pathname, { method = 'GET', body, cookie = '', workspaceId = '', ip = '' } = {}) => {
    const headers = {
      Origin: origin,
      'X-Image-Studio-Token': sessionToken,
    }
    if (cookie) headers.Cookie = cookie
    if (workspaceId) headers['X-Workspace-Id'] = workspaceId
    if (ip) headers['X-Real-Ip'] = ip
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(`${origin}${pathname}`, {
      method,
      headers,
      redirect: 'manual',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const json = await res.json().catch(() => ({}))
    return { status: res.status, json, cookie: extractCookie(res), headers: res.headers }
  }

  // 1. Bootstrap Platform SuperAdmin (You)
  const bootSuper = await callApi('/api/auth/bootstrap-owner', {
    method: 'POST',
    body: { username: 'platform_founder', displayName: 'Founder', password: 'SuperStrongPassword1!' },
  })
  assert.equal(bootSuper.status, 200)
  assert.equal(bootSuper.json.user.isPlatformSuperadmin, true)
  const superCookie = bootSuper.cookie

  // Set deterministic platform retail multiplier (1.50x) and seed trial pack ($0.15 = 150,000 micros)
  const cfgGov = await callApi('/api/admin/settings', {
    method: 'POST',
    cookie: superCookie,
    body: { platformRetailMultiplier: 1.5, seedTrialCreditsMicros: 150_000 },
  })
  assert.equal(cfgGov.status, 200)
  assert.equal(cfgGov.json.settings.platformRetailMultiplier, 1.5)

  // 2. Self-Serve Email OTP Signup + 60s Resend Cooldown (Anti-SMS/Email Pumping)
  const otpReq1 = await callApi('/api/auth/otp/request', {
    method: 'POST',
    ip: '198.51.100.10',
    body: { contact: 'jay@studio-agency.com' },
  })
  assert.equal(otpReq1.status, 200)
  assert.equal(otpReq1.json.channel, 'email_otp')
  assert.match(otpReq1.json.devSandboxCode, /^\d{6}$/)

  // Immediate duplicate send within 60s MUST be rate-limited with 429 + Retry-After!
  const otpSpam = await callApi('/api/auth/otp/request', {
    method: 'POST',
    ip: '198.51.100.10',
    body: { contact: 'jay@studio-agency.com' },
  })
  assert.equal(otpSpam.status, 429)
  assert.ok(Number(otpSpam.headers.get('retry-after')) >= 1)

  const otpVerifyJay = await callApi('/api/auth/otp/verify', {
    method: 'POST',
    ip: '198.51.100.10',
    body: { contact: 'jay@studio-agency.com', code: otpReq1.json.devSandboxCode, displayName: 'Jay Studio' },
  })
  assert.equal(otpVerifyJay.status, 200)
  assert.equal(otpVerifyJay.json.user.isPlatformSuperadmin, false)
  assert.equal(otpVerifyJay.json.activeWorkspace.planTier, 'seed')
  assert.equal(otpVerifyJay.json.activeWorkspace.creditBalanceMicros, 150_000)
  const jayCookie = otpVerifyJay.cookie
  const jayPersonalWsId = otpVerifyJay.json.activeWorkspace.id

  const noGift = await callApi('/api/admin/settings', {
    method: 'POST', cookie: superCookie, body: { seedTrialCreditsMicros: 0 },
  })
  assert.equal(noGift.json.settings.seedTrialCreditsMicros, 0)

  // 3. Phone SMS OTP Self-Signup (`13800138000` -> `+8613800138000`)
  const smsReq = await callApi('/api/auth/otp/request', {
    method: 'POST',
    ip: '198.51.100.22',
    body: { contact: '13800138000' },
  })
  assert.equal(smsReq.status, 200)
  assert.equal(smsReq.json.channel, 'sms_otp')
  const smsVerify = await callApi('/api/auth/otp/verify', {
    method: 'POST',
    ip: '198.51.100.22',
    body: { contact: '13800138000', code: smsReq.json.devSandboxCode },
  })
  assert.equal(smsVerify.status, 200)
  const freelancerCookie = smsVerify.cookie
  assert.equal(smsVerify.json.activeWorkspace.creditBalanceMicros, 0)
  assert.equal((await callApi('/api/workspaces', { cookie: jayCookie })).json.activeWorkspace.creditBalanceMicros, 150_000)
  await callApi('/api/admin/settings', { method: 'POST', cookie: superCookie, body: { seedTrialCreditsMicros: 150_000 } })

  // 4. Brute-Force Password Stuffing Protection -> 5 failures trigger HTTP 429 Lockout!
  for (let i = 0; i < 5; i += 1) {
    const bad = await callApi('/api/auth/login', {
      method: 'POST',
      ip: '203.0.113.77',
      body: { username: 'platform_founder', password: `WrongPass_${i}_999` },
    })
    assert.equal(bad.status, 401)
  }
  const lockedAttempt = await callApi('/api/auth/login', {
    method: 'POST',
    ip: '203.0.113.77',
    body: { username: 'platform_founder', password: 'SuperStrongPassword1!' },
  })
  assert.equal(lockedAttempt.status, 429)

  // 5. Auto-Generated 1-Time Temporary Passcode + Forced First-Login Password Rotation Gate
  const tempMember = await callApi('/api/admin/users', {
    method: 'POST',
    cookie: superCookie,
    body: { username: 'temp_designer', generateTempPassword: true, role: 'creator', monthlyQuotaMicros: 5_000_000 },
  })
  assert.equal(tempMember.status, 200)
  assert.ok(tempMember.json.oneTimePasscode.length >= 12)
  assert.equal(tempMember.json.user.mustChangePassword, true)
  const members = await callApi('/api/admin/users?offset=0&q=TEMP_DESIGNER', { cookie: superCookie })
  assert.equal(members.json.more, false)
  assert.deepEqual(members.json.users.map(u => u.username), ['temp_designer'])

  const tempLogin = await callApi('/api/auth/login', {
    method: 'POST',
    ip: '198.51.100.55',
    body: { username: 'temp_designer', password: tempMember.json.oneTimePasscode },
  })
  assert.equal(tempLogin.status, 200)
  assert.equal(tempLogin.json.requiresPasswordChange, true)
  const tempSessionCookie = tempLogin.cookie

  // Calling business endpoints BEFORE changing temporary password MUST be blocked with 403!
  const blockedBeforeRotate = await callApi('/api/web-projects', { cookie: tempSessionCookie })
  assert.equal(blockedBeforeRotate.status, 403)
  assert.equal(blockedBeforeRotate.json.requiresPasswordChange, true)

  // Reusing the exact same temporary password MUST be rejected!
  const reuseSame = await callApi('/api/auth/change-password', {
    method: 'POST',
    cookie: tempSessionCookie,
    body: { newPassword: tempMember.json.oneTimePasscode },
  })
  assert.equal(reuseSame.status, 400)

  // Rotating to a personal password unlocks the session and invalidates the old session epoch!
  const rotated = await callApi('/api/auth/change-password', {
    method: 'POST',
    cookie: tempSessionCookie,
    body: { newPassword: 'MyNewPersonalPass99!' },
  })
  assert.equal(rotated.status, 200)
  assert.equal(rotated.json.user.mustChangePassword, false)
  assert.equal((await callApi('/api/web-projects', { cookie: tempSessionCookie })).status, 401)
  assert.equal((await callApi('/api/web-projects', { cookie: rotated.cookie })).status, 200)

  // 6. Strict Multi-Tenant Isolation & Platform SuperAdmin Protection
  // Jay (Tenant Owner of his own workspace) MUST NOT access Platform SuperAdmin routes (`/api/admin/*`)!
  assert.equal((await callApi('/api/admin/overview', { cookie: jayCookie })).status, 403)
  assert.equal((await callApi('/api/admin/tenants', { cookie: jayCookie })).status, 403)

  // Jay saves a confidential client project in his workspace
  const jayProj = await callApi('/api/web-projects', {
    method: 'POST',
    cookie: jayCookie,
    body: { id: 'secret-lip-serum-kv', name: 'Unreleased Serum KV', workspace: { prompt: 'luxury glass serum' } },
  })
  assert.equal(jayProj.status, 200)

  // Freelancer in another workspace CANNOT read Jay's project OR spoof X-Workspace-Id!
  assert.equal((await callApi('/api/web-projects/secret-lip-serum-kv', { cookie: freelancerCookie })).status, 404)
  assert.equal((await callApi('/api/web-projects/search', {method:'POST',cookie:freelancerCookie,
    body:{projectId:'secret-lip-serum-kv',query:'serum'}})).status,404)
  assert.equal((await callApi('/api/project-files?kind=package&project=secret-lip-serum-kv', {cookie:freelancerCookie})).status,404)
  assert.equal((await callApi('/api/web-projects', { cookie: freelancerCookie, workspaceId: jayPersonalWsId })).status, 403)

  // 7. Platform Pool Wallet Deduction (with 1.5x Retail Multiplier) + Automatic Refund on Upstream Failure!
  const genPoolOk = await callApi('/api/images/generate', {
    method: 'POST',
    cookie: jayCookie,
    body: { prompt: 'Glass essence bottle on travertine', size: '1024x1024', quality: 'auto', n: 1 },
  })
  assert.equal(genPoolOk.status, 200)
  assert.equal(genPoolOk.json.cost.keyTrack, 'platform_pool')
  const costDeducted = genPoolOk.json.cost.micros
  assert.ok(costDeducted > 0)

  const wsAfterOk = (await callApi('/api/workspaces', { cookie: jayCookie })).json.activeWorkspace
  assert.equal(wsAfterOk.creditBalanceMicros, 150_000 - costDeducted)

  // Upstream failure -> Reserve MUST be 100% refunded back to Jay's workspace wallet!
  upstreamShouldFail = true
  const genPoolFail = await callApi('/api/images/generate', {
    method: 'POST',
    cookie: jayCookie,
    body: { prompt: 'Should fail and refund', size: '1024x1024', quality: 'auto', n: 1 },
  })
  assert.ok(genPoolFail.status >= 500)
  upstreamShouldFail = false

  const wsAfterRefund = (await callApi('/api/workspaces', { cookie: jayCookie })).json.activeWorkspace
  assert.equal(wsAfterRefund.creditBalanceMicros, 150_000 - costDeducted)

  // Exceeding remaining Seed Wallet balance MUST return 402 Payment Required before calling upstream!
  const genOverWallet = await callApi('/api/images/generate', {
    method: 'POST',
    cookie: jayCookie,
    body: { prompt: 'Exceeds seed wallet', size: '1536x1024', quality: 'high', n: 4 },
  })
  assert.equal(genOverWallet.status, 402)

  const extra = await callApi('/api/workspaces', {
    method: 'POST', cookie: jayCookie, body: { name: 'Extra personal space', kind: 'personal' },
  })
  assert.equal(extra.status, 200)
  assert.equal(extra.json.workspace.creditBalanceMicros, 0)

  // 8. Multi-Workspace Agency Flow + Single-Use Invite Link + Corporate Shared Encrypted BYOK (Zero Plaintext to Creator!)
  const createAgencyWs = await callApi('/api/workspaces', {
    method: 'POST',
    cookie: jayCookie,
    body: { name: 'Acme 美妆代运营空间', kind: 'team' },
  })
  assert.equal(createAgencyWs.status, 200)
  const agencyWsId = createAgencyWs.json.workspace.id

  // Seed tier cannot save Corporate Shared BYOK until upgraded to Team plan (Orthogonal SaaS Packaging Gate!)
  const blockedCorpByok = await callApi('/api/workspaces/current/byok', {
    method: 'POST',
    cookie: jayCookie,
    body: {
      provider: 'azure-openai',
      baseUrl: `http://127.0.0.1:${upstreamPort}/openai/v1`,
      model: 'gpt-image-2.5-flare',
      apiKey: 'acme-corporate-vault-secret-8888',
    },
  })
  assert.equal(blockedCorpByok.status, 403)

  // Platform SuperAdmin upgrades Acme workspace to `team` plan (unlocks Corporate BYOK, not Enterprise branding)
  const upgradeWs = await callApi('/api/admin/tenants/update', {
    method: 'POST',
    cookie: superCookie,
    body: { workspaceId: agencyWsId, planTier: 'team' },
  })
  assert.equal(upgradeWs.status, 200)
  assert.equal(upgradeWs.json.workspace.allowTenantByok, true)

  // Now Jay (Workspace Owner) saves Corporate Shared BYOK (encrypted via Tenant_DEK)
  const savedCorpByok = await callApi('/api/workspaces/current/byok', {
    method: 'POST',
    cookie: jayCookie,
    body: {
      provider: 'azure-openai',
      baseUrl: `http://127.0.0.1:${upstreamPort}/openai/v1`,
      model: 'gpt-image-2.5-flare',
      apiKey: 'acme-corporate-vault-secret-8888',
    },
  })
  assert.equal(savedCorpByok.status, 200)

  // Jay generates a single-use 24h invite short-link for Freelancer (`creator` role)
  const invRes = await callApi('/api/workspaces/current/invites', {
    method: 'POST',
    cookie: jayCookie,
    body: { role: 'creator', memberMonthlyLimitMicros: 5_000_000, ttlHours: 24, maxUses: 1 },
  })
  assert.equal(invRes.status, 200)
  const inviteToken = invRes.json.invite.token

  const inspectInv = await callApi(`/api/auth/invite/${inviteToken}`)
  assert.equal(inspectInv.status, 200)
  assert.equal(inspectInv.json.invite.workspaceName, 'Acme 美妆代运营空间')

  // Freelancer accepts invite -> switches into Acme workspace!
  const acceptInv = await callApi('/api/workspaces/current/accept-invite', {
    method: 'POST',
    cookie: freelancerCookie,
    body: { token: inviteToken },
  })
  assert.equal(acceptInv.status, 200)
  assert.equal(acceptInv.json.activeWorkspace.id, agencyWsId)

  // Single-use invite token is now exhausted for a third party!
  assert.equal((await callApi(`/api/auth/invite/${inviteToken}`)).status, 404)

  // Freelancer (`creator`) inspects `/api/config` -> NEVER sees Acme's raw key or baseUrl!
  const creatorCfg = await callApi('/api/config', { cookie: freelancerCookie })
  assert.equal(creatorCfg.status, 200)
  assert.equal(creatorCfg.json.baseUrl, '')
  assert.ok(!JSON.stringify(creatorCfg.json).includes('acme-corporate-vault-secret-8888'))

  // Freelancer generates an image in Acme workspace -> transparently routes through Acme's Corporate BYOK (`0` platform credit burn)!
  const corpGen = await callApi('/api/images/generate', {
    method: 'POST',
    cookie: freelancerCookie,
    body: { prompt: 'Perfume bottle campaign', size: '1024x1024', quality: 'auto', n: 1 },
  })
  assert.equal(corpGen.status, 200)
  assert.equal(corpGen.json.cost.keyTrack, 'tenant_byok')
  assert.equal(lastAuthHeaderSeen, 'acme-corporate-vault-secret-8888')

  const brand = { brandName: 'Acme 奢品视觉工坊', accentColor: '#4B7BF5' }
  const saveBrand = (cookie, workspaceId) => callApi('/api/brand', { method: 'POST', cookie, body: { workspaceId, brandSettings: brand } })
  assert.equal((await saveBrand(jayCookie, agencyWsId)).status, 403)
  assert.equal((await callApi('/api/workspaces/current/sso', { cookie: jayCookie })).status, 403)
  assert.equal((await callApi('/api/admin/tenants/update', { method: 'POST', cookie: superCookie,
    body: { workspaceId: agencyWsId, planTier: 'enterprise' } })).status, 200)
  assert.equal((await saveBrand(jayCookie, 'other-space')).status, 409)
  assert.equal((await callApi('/api/auth/status', { cookie: jayCookie })).json.brandSettings?.brandName === brand.brandName, false)

  // 9. Enterprise OIDC / SSO Standard Entry (PKCE S256 Discovery -> Authorize -> Callback -> JIT Provisioning)
  const saveSso = await callApi('/api/workspaces/current/sso', {
    method: 'POST',
    cookie: jayCookie,
    body: {
      slug: 'acme-sso',
      displayName: 'Acme Entra SSO',
      emailDomain: 'acme-corp.example',
      issuerUrl: `http://127.0.0.1:${upstreamPort}/oidc`,
      authorizationEndpoint: `http://127.0.0.1:${upstreamPort}/oidc/authorize`,
      tokenEndpoint: `http://127.0.0.1:${upstreamPort}/oidc/token`,
      clientId: 'acme-oidc-client-01',
      clientSecret: 'acme-oidc-secret-xyz',
      defaultRole: 'creator',
    },
  })
  assert.equal(saveSso.status, 200)

  const discoverSso = await callApi('/api/auth/sso/discover', {
    method: 'POST',
    body: { identifier: 'alice@acme-corp.example' },
  })
  assert.equal(discoverSso.status, 200)
  assert.equal(discoverSso.json.slug, 'acme-sso')
  const authUrlObj = new URL(discoverSso.json.authorizationUrl)
  assert.equal(authUrlObj.searchParams.get('code_challenge_method'), 'S256')
  const ssoState = authUrlObj.searchParams.get('state')

  const ssoCallbackRes = await fetch(`${origin}/api/auth/sso/acme-sso/callback?code=mock-auth-code-777&state=${encodeURIComponent(ssoState)}`, {
    redirect: 'manual',
  })
  assert.equal(ssoCallbackRes.status, 302)
  const aliceSsoCookie = extractCookie(ssoCallbackRes)
  assert.ok(aliceSsoCookie.includes('__studio_sid='))

  const aliceStatus = await callApi('/api/auth/status', { cookie: aliceSsoCookie })
  assert.equal(aliceStatus.json.authenticated, true)
  assert.equal(aliceStatus.json.user.email, 'alice@acme-corp.example')
  assert.equal(aliceStatus.json.activeWorkspace.id, agencyWsId)

  // 10. Multi-Win Viral Flywheel: Face-Saving White-Label Live-Copy Delivery Card + WeChat Client Lock-In
  assert.equal(aliceStatus.json.product.edition, 'Enterprise')
  assert.equal(aliceStatus.json.product.brand, false)
  assert.equal((await callApi('/api/workspaces/current/members', { cookie:aliceSsoCookie })).status, 403)
  assert.equal((await callApi('/api/workspaces/current/byok', { cookie:aliceSsoCookie })).status, 403)
  assert.deepEqual((await callApi('/api/billing/ledger', { cookie:aliceSsoCookie })).json.creditTransactions, [])
  assert.equal((await callApi('/api/billing/ledger?workspaceId=other', { cookie:jayCookie })).status, 403)
  assert.equal((await saveBrand(aliceSsoCookie, agencyWsId)).status, 403)
  assert.equal((await saveBrand(jayCookie, agencyWsId)).status, 200)
  assert.equal((await callApi('/api/auth/status', { cookie: aliceSsoCookie })).json.brandSettings.brandName, brand.brandName)
  assert.notEqual((await callApi('/api/auth/status', { cookie: superCookie })).json.brandSettings?.brandName, brand.brandName)

  const liveShare = await callApi('/api/shares', {
    method: 'POST',
    cookie: jayCookie,
    body: {
      projectId: 'secret-lip-serum-kv',
      title: '双12高定精华主图',
      afterDataUrl: 'data:image/png;base64,d2ViLXJlc3VsdA==',
      shareMode: 'live_copy',
      overlayLayers: [
        { id: 'l1', text: '限时买 1 享 2', xPct: 50, yPct: 18, fontSize: 40, color: '#FFFFFF', stroke: true },
      ],
      ttlHours: 48,
    },
  })
  assert.equal(liveShare.status, 200)
  assert.equal(liveShare.json.shareMode, 'live_copy')

  // Mark client approved via WeChat voice ("微信已拍板")
  const lockShare = await callApi('/api/shares/lock', {
    method: 'POST',
    cookie: jayCookie,
    body: { token: liveShare.json.token, locked: true, note: '王总微信语音已确认定稿' },
  })
  assert.equal(lockShare.status, 200)

  const pubLiveHtmlRes = await fetch(`${origin}/s/${liveShare.json.token}`)
  assert.equal(pubLiveHtmlRes.status, 200)
  const pubCsp = pubLiveHtmlRes.headers.get('content-security-policy') || ''
  assert.match(pubCsp, /script-src 'nonce-/)
  assert.match(pubCsp, /form-action 'none'/)
  const pubHtml = await pubLiveHtmlRes.text()
  assert.match(pubHtml, /Acme 奢品视觉工坊/)
  assert.match(pubHtml, /原物像素级防伪锚定 · 免 PS 活字交付卡/)
  assert.match(pubHtml, /王总微信语音已确认定稿/)
  assert.match(pubHtml, /限时买 1 享 2/)
  assert.match(pubHtml, /转发审稿/)
  assert.match(pubHtml, /复制卡片/)
  assert.ok(!pubHtml.includes('AI一键生成'))
  assert.ok(!pubHtml.includes('/api/admin'))

  // 11. Single-Use First-Login Activation Link (`/first-login/:token`) for Created / Pending Members
  assert.ok(tempMember.json.firstLoginUrl?.includes('/first-login/'))
  const reissuedFl = await callApi('/api/admin/users/first-login-link', {
    method: 'POST',
    cookie: superCookie,
    body: { userId: tempMember.json.user.id, ttlHours: 24 },
  })
  assert.equal(reissuedFl.status, 200)
  const flToken = reissuedFl.json.firstLoginUrl.split('/first-login/')[1]

  const inspectFl = await callApi(`/api/auth/first-login/${flToken}`)
  assert.equal(inspectFl.status, 200)
  assert.equal(inspectFl.json.onboarding.username, 'temp_designer')

  const completeFl = await callApi('/api/auth/first-login/complete', {
    method: 'POST',
    body: { token: flToken, newPassword: 'ActivatedViaLink88!' },
  })
  assert.equal(completeFl.status, 200)
  assert.equal(completeFl.json.user.mustChangePassword, false)
  assert.ok(completeFl.cookie.includes('__studio_sid='))

  // Re-using the consumed first-login link MUST fail!
  assert.equal((await callApi(`/api/auth/first-login/${flToken}`)).status, 404)
  assert.equal((await callApi('/api/auth/first-login/complete', {
    method: 'POST',
    body: { token: flToken, newPassword: 'AnotherPassword99!' },
  })).status, 400)

  // 12. Truthful Completion Notice & Decluttered Share Dialog static gate
  const [appSrc, shareSrc] = await Promise.all([
    readFile(path.join(root, 'web/src/App.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/ShareDialog.jsx'), 'utf8'),
  ])
  assert.ok(!appSrc.includes('本轮任务已结束。请检查结果或失败原因。'))
  assert.match(appSrc, /✓ 生成成功/)
  assert.match(appSrc, /tone-\$\{completionNotice\.tone/)
  assert.match(shareSrc, /微信 \/ 企微/)
  assert.match(shareSrc, /飞书 \/ 钉钉/)
})
