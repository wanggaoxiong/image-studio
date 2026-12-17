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

import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { createAuthRbacController } from '../desktop/lib/auth-rbac.mjs'
import { createGuardianHttpServer, signGuardianRequest } from '../deploy/guardian-sidecar.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

function extractCookie(response) {
  const raw = response.headers.get('set-cookie') || ''
  return raw.split(';')[0] || ''
}

test('Phase 3 Web RBAC, Idempotent Usage Ledger, BYOK, Freeze/Delete Guards, WeChat Share, and Clean-Slate Lock', async (t) => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'image-studio-phase3-web-'))
  const dataDir = path.join(tmpDir, 'data')
  const staticDir = path.join(tmpDir, 'dist')
  const configPath = path.join(dataDir, 'config.json')
  const buildInfoPath = path.join(tmpDir, 'build-info.json')
  await mkdir(dataDir, { recursive: true })
  await mkdir(staticDir, { recursive: true })
  await writeFile(path.join(staticDir, 'index.html'), '<!doctype html><html><body>Image Studio</body></html>')
  await writeFile(buildInfoPath, JSON.stringify({
    name: 'image-studio',
    productName: 'Image Studio',
    version: '1.5.0',
    gitTag: 'v1.5.0',
    gitCommitSha: 'abcdef0123456789abcdef0123456789abcdef01',
    gitShortSha: 'abcdef0',
    branch: 'feat/phase2-and-phase3',
    buildTime: '2026-12-06T10:00:00.000Z',
    channel: 'release',
    repository: 'wanggaoxiong/image-studio',
  }))

  let upstreamGenerateHits = 0
  let failNextUpstream = false
  const upstream = createServer(async (_req, res) => {
    upstreamGenerateHits += 1
    if (failNextUpstream) {
      failNextUpstream = false
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Upstream temporary error' } }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      data: [{ b64_json: samplePngBase64 }],
      usage: { cost_usd: 0.03 },
    }))
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const upstreamUrl = `http://127.0.0.1:${upstream.address().port}/openai/v1`

  const child = spawn(process.execPath, ['desktop/server.mjs'], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      STUDIO_MODE: 'web',
      HOST: '127.0.0.1',
      PORT: '0',
      STUDIO_DATA_DIR: dataDir,
      CONFIG_PATH: configPath,
      BUILD_INFO_PATH: buildInfoPath,
      STATIC_DIR: staticDir,
      IMAGE_STUDIO_MASTER_KEY: 'phase3-master-key-32-bytes-secure!',
      AZURE_OPENAI_BASE_URL: upstreamUrl,
      AZURE_OPENAI_API_KEY: 'platform-owner-secret-key-9999',
      AZURE_IMAGE_MODEL: 'gpt-image-2.5-flare',
      ALLOW_HTTP_LOOPBACK: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  t.after(async () => {
    child.kill('SIGTERM')
    if (child.exitCode === null) await once(child, 'exit')
    upstream.closeAllConnections()
    await new Promise((resolve) => upstream.close(resolve))
  })

  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Web server startup timeout')), 6000)
    child.stdout.on('data', (chunk) => {
      const m = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)
      if (m) { clearTimeout(timer); resolve(m[0]) }
    })
    child.on('error', reject)
  })

  const sessionToken = (await (await fetch(`${origin}/api/session`)).json()).token
  const callApi = async (route, { method = 'GET', body, cookie = '' } = {}) => {
    const headers = {
      Origin: origin,
      'X-Image-Studio-Token': sessionToken,
    }
    if (cookie) headers.Cookie = cookie
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(`${origin}${route}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const json = await res.json().catch(() => ({}))
    return { status: res.status, json, cookie: extractCookie(res), headers: res.headers }
  }

  // 1. Unauthenticated access to protected endpoints is denied (Default-Deny)
  const unauthGen = await callApi('/api/images/generate', { method: 'POST', body: { prompt: 'test' } })
  assert.equal(unauthGen.status, 401)

  // 2. Bootstrap unique Owner account; second bootstrap attempt fails with 409
  const boot = await callApi('/api/auth/bootstrap-owner', {
    method: 'POST',
    body: { username: 'owner_root', password: 'StrongPassword123!', displayName: 'Studio Owner' },
  })
  assert.equal(boot.status, 200)
  const ownerCookie = boot.cookie
  assert.ok(ownerCookie.includes('__studio_sid='))

  const boot2 = await callApi('/api/auth/bootstrap-owner', {
    method: 'POST',
    body: { username: 'rogue_owner', password: 'StrongPassword123!' },
  })
  assert.equal(boot2.status, 403)

  // 3. Owner creates Admin, Creator, and Viewer users
  const adminCreate = await callApi('/api/admin/users', {
    method: 'POST',
    cookie: ownerCookie,
    body: { username: 'team_admin', password: 'AdminPassword123!', role: 'admin', monthlyQuotaMicros: 5_000_000 },
  })
  assert.equal(adminCreate.status, 200)

  const creatorCreate = await callApi('/api/admin/users', {
    method: 'POST',
    cookie: ownerCookie,
    body: { username: 'designer_a', password: 'CreatorPassword123!', role: 'creator', monthlyQuotaMicros: 2_000_000 },
  })
  assert.equal(creatorCreate.status, 200)
  const creatorId = creatorCreate.json.user.id

  const viewerCreate = await callApi('/api/admin/users', {
    method: 'POST',
    cookie: ownerCookie,
    body: { username: 'guest_viewer', password: 'ViewerPassword123!', role: 'viewer', monthlyQuotaMicros: 0 },
  })
  assert.equal(viewerCreate.status, 200)

  const loginAs = async (username, password) => {
    const r = await callApi('/api/auth/login', { method: 'POST', body: { username, password } })
    assert.equal(r.status, 200)
    return r.cookie
  }
  const adminCookie = await loginAs('team_admin', 'AdminPassword123!')
  const creatorCookie = await loginAs('designer_a', 'CreatorPassword123!')
  const viewerCookie = await loginAs('guest_viewer', 'ViewerPassword123!')

  // 4. Enforce 4-Role RBAC boundaries & Zero Plaintext Key Exposure
  assert.equal((await callApi('/api/admin/overview', { cookie: ownerCookie })).status, 200)
  assert.equal((await callApi('/api/admin/overview', { cookie: adminCookie })).status, 403)
  assert.equal((await callApi('/api/admin/overview', { cookie: creatorCookie })).status, 403)
  assert.equal((await callApi('/api/images/generate', {
    method: 'POST',
    cookie: viewerCookie,
    body: { prompt: 'viewer blocked', size: '1024x1024', quality: 'auto', n: 1 },
  })).status, 403)

  const creatorConfigView = await callApi('/api/config', { cookie: creatorCookie })
  assert.equal(creatorConfigView.status, 200)
  assert.equal(creatorConfigView.json.canEdit, false)
  assert.ok(!JSON.stringify(creatorConfigView.json).includes('platform-owner-secret-key-9999'))

  // 5. Idempotency Deduplication + Reserve -> Settle / Release Ledger
  const hitsBefore = upstreamGenerateHits
  const gen1 = await callApi('/api/images/generate', {
    method: 'POST',
    cookie: creatorCookie,
    body: { idempotencyKey: 'idem-same-req-001', prompt: 'Ceramic vase', size: '1024x1024', quality: 'auto', n: 1 },
  })
  assert.equal(gen1.status, 200)
  assert.equal(upstreamGenerateHits, hitsBefore + 1)

  // Duplicate retry with identical idempotencyKey must NOT call upstream or double-charge!
  const genDup = await callApi('/api/images/generate', {
    method: 'POST',
    cookie: creatorCookie,
    body: { idempotencyKey: 'idem-same-req-001', prompt: 'Ceramic vase', size: '1024x1024', quality: 'auto', n: 1 },
  })
  assert.equal(genDup.status, 200)
  assert.equal(genDup.json.deduped, true)
  assert.equal(upstreamGenerateHits, hitsBefore + 1)

  // Upstream failure releases reserved quota cleanly
  const usersAfterSuccess = (await callApi('/api/admin/users', { cookie: adminCookie })).json.users
  const spentBeforeFail = usersAfterSuccess.find((u) => u.id === creatorId).monthlyUsedMicros
  assert.ok(spentBeforeFail > 0)

  failNextUpstream = true
  const genFail = await callApi('/api/images/generate', {
    method: 'POST',
    cookie: creatorCookie,
    body: { idempotencyKey: 'idem-fail-release-002', prompt: 'Should release', size: '1024x1024', quality: 'auto', n: 1 },
  })
  assert.ok(genFail.status >= 400)
  const usersAfterFail = (await callApi('/api/admin/users', { cookie: adminCookie })).json.users
  assert.equal(usersAfterFail.find((u) => u.id === creatorId).monthlyUsedMicros, spentBeforeFail)

  // BYOK Session Key does NOT deduct platform quota, and still enforces SSRF block on IMDS!
  const byokSsrf = await callApi('/api/images/generate', {
    method: 'POST',
    cookie: creatorCookie,
    body: {
      prompt: 'SSRF attempt',
      size: '1024x1024',
      quality: 'auto',
      n: 1,
      sessionConnection: {
        baseUrl: 'https://169.254.169.254/latest/meta-data',
        apiKey: 'byok-key',
        model: 'gpt-image-2.5-flare',
      },
    },
  })
  assert.ok(byokSsrf.status >= 400)

  const byokOk = await callApi('/api/images/generate', {
    method: 'POST',
    cookie: creatorCookie,
    body: {
      idempotencyKey: 'idem-byok-003',
      prompt: 'BYOK studio shot',
      size: '1024x1024',
      quality: 'auto',
      n: 1,
      sessionConnection: {
        baseUrl: upstreamUrl,
        apiKey: 'creator-own-byok-key',
        model: 'gpt-image-2.5-flare',
      },
    },
  })
  assert.equal(byokOk.status, 200)
  const usersAfterByok = (await callApi('/api/admin/users', { cookie: adminCookie })).json.users
  assert.equal(usersAfterByok.find((u) => u.id === creatorId).monthlyUsedMicros, spentBeforeFail) // Platform quota untouched!

  // 6. Cross-User Web Project Isolation
  const saveProj = await callApi('/api/web-projects', {
    method: 'POST',
    cookie: creatorCookie,
    body: { id: 'proj-creator-1', name: 'Private Campaign', workspace: { prompt: 'secret campaign' } },
  })
  assert.equal(saveProj.status, 200)
  const viewerProjects = await callApi('/api/web-projects', { cookie: viewerCookie })
  assert.equal(viewerProjects.json.projects.length, 0)

  // 7. White-Label Brand Sync + Dynamic PWA Manifest/App Icons + WeChat Share + Finance CSV
  const setBrand = await callApi('/api/brand', {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      brandSettings: {
        brandName: 'Acme 视觉中心',
        accentColor: '#0D9488',
        icon192DataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXs8AAAAASUVORK5CYII=',
      },
    },
  })
  assert.equal(setBrand.status, 200)

  const manifestRes = await fetch(`${origin}/manifest.webmanifest`)
  assert.equal(manifestRes.status, 200)
  const manifestJson = await manifestRes.json()
  assert.equal(manifestJson.name, 'Acme 视觉中心')
  assert.ok(manifestJson.icons.some((ic) => ic.src.startsWith('/api/brand/icon-192.png?v=')))
  const icon192Res = await fetch(`${origin}${manifestJson.icons[0].src}`)
  assert.equal(icon192Res.status, 200)
  assert.equal(icon192Res.headers.get('content-type'), 'image/png')

  const shareCreate = await callApi('/api/shares', {
    method: 'POST',
    cookie: creatorCookie,
    body: {
      projectId: 'proj-creator-1',
      title: '秋季新品海报',
      workflowLabel: '图生图',
      promptExcerpt: '暖调极简摄影台',
      afterDataUrl: 'data:image/png;base64,d2ViLXJlc3VsdA==',
      width: 1024,
      height: 1024,
      ttlHours: 24,
    },
  })
  assert.equal(shareCreate.status, 200)
  assert.ok(shareCreate.json.token.length >= 16)

  const publicShareRes = await fetch(`${origin}/s/${shareCreate.json.token}`)
  assert.equal(publicShareRes.status, 200)
  assert.match(publicShareRes.headers.get('cache-control') || '', /no-store/i)
  const shareHtml = await publicShareRes.text()
  assert.match(shareHtml, /og:title/)
  assert.match(shareHtml, /Acme 视觉中心/)
  assert.ok(!shareHtml.includes('/api/admin'))
  assert.ok(!shareHtml.includes('/api/config'))
  assert.ok(!shareHtml.includes('platform-owner-secret-key-9999'))

  // Finance CSV Ledger Export: Owner 200 with UTF-8 BOM + Platform vs BYOK split; Admin/Creator 403
  assert.equal((await callApi('/api/admin/ledger.csv', { cookie: adminCookie })).status, 403)
  const csvRes = await fetch(`${origin}/api/admin/ledger.csv?hours=24`, {
    headers: { Origin: origin, 'X-Image-Studio-Token': sessionToken, Cookie: ownerCookie },
  })
  assert.equal(csvRes.status, 200)
  const rawCsvBytes = new Uint8Array(await csvRes.arrayBuffer())
  assert.deepEqual([...rawCsvBytes.slice(0, 3)], [0xef, 0xbb, 0xbf]) // Real UTF-8 BOM for Excel
  const csvText = new TextDecoder('utf-8').decode(rawCsvBytes)
  assert.ok(csvText.startsWith('时间(UTC),单据号'))
  assert.match(csvText, /平台统付池/)
  assert.match(csvText, /成员自备BYOK/)

  await callApi('/api/shares/revoke', {
    method: 'POST',
    cookie: creatorCookie,
    body: { token: shareCreate.json.token },
  })
  const revokedShareRes = await fetch(`${origin}/s/${shareCreate.json.token}`)
  assert.equal(revokedShareRes.status, 404)

  // 7.5 Customizable Model Rate Card + Schedulable Model Matrix Compare Arena on Single Gateway
  const saveRates = await callApi('/api/finops/rates', {
    method: 'POST',
    cookie: adminCookie,
    body: { rateOverrides: { 'gpt-image-2.5-flare': 18_000, 'gpt-image-2.6': 40_000 } },
  })
  assert.equal(saveRates.status, 403) // Private administrators are not platform operators.
  assert.equal((await callApi('/api/admin/cockpit', { cookie: ownerCookie })).status, 403)

  const arenaCompare = await callApi('/api/images/compare', {
    method: 'POST',
    cookie: creatorCookie,
    body: {
      targets: [
        { id: 'gw_flare', model: 'gpt-image-2.5-flare', label: 'Flare' },
        { id: 'gw_26', model: 'gpt-image-2.6', label: 'GPT-2.6' },
      ],
      prompt: 'Minimal ceramic mug on travertine stone',
      size: '1024x1024',
      quality: 'auto',
    },
  })
  assert.equal(arenaCompare.status, 200)
  assert.equal(arenaCompare.json.results.length, 2)
  assert.ok(arenaCompare.json.results.every((r) => r.status === 'succeeded'))

  // 8. Instant Session Freeze Penetration
  const freezeRes = await callApi('/api/admin/users/update', {
    method: 'POST',
    cookie: adminCookie,
    body: { userId: creatorId, status: 'frozen' },
  })
  assert.equal(freezeRes.status, 200)
  const frozenCheck = await callApi('/api/images/generate', {
    method: 'POST',
    cookie: creatorCookie,
    body: { prompt: 'after freeze', size: '1024x1024', quality: 'auto', n: 1 },
  })
  assert.equal(frozenCheck.status, 401)
})

test('Database In-Flight Reservation Delete Lock & Production Clean-Slate Lock survive restart', async () => {
  const dbDir = await mkdtemp(path.join(os.tmpdir(), 'image-studio-db-lock-'))
  const db1 = createStudioDatabases(dbDir)
  const rbac = createAuthRbacController(db1, { masterKey: 'test-lock-master-key-32-bytes!!!' })
  const ownerSess = rbac.bootstrapOwner({ username: 'owner_lock', password: 'OwnerLockPassword1!' })
  const busyUser = rbac.createUser(ownerSess.user, {
    username: 'busy_creator',
    password: 'CreatorPassword1!',
    role: 'creator',
    monthlyQuotaMicros: 5_000_000,
  })
  db1.seedDemoDataIfAllowed(ownerSess.user.id)

  // Reserve an in-flight generation -> deleting user MUST fail with 409!
  const resv = db1.reserveLedger({
    userId: busyUser.id,
    billingSource: 'platform',
    provider: 'azure-openai',
    model: 'gpt-image-2.6',
    idempotencyKey: 'inflight-001',
    reservedMicros: 50_000,
    userQuotaMicros: 5_000_000,
  })
  assert.equal(resv.status, 'reserved')
  assert.throws(
    () => rbac.deleteUser(ownerSess.user, busyUser.id),
    (err) => err.status === 409,
  )

  // Settle reservation -> now user deletion succeeds cleanly
  db1.settleLedger(resv.id, { settledMicros: 45_000, costSource: 'verified_usage' })
  const deleted = rbac.deleteUser(ownerSess.user, busyUser.id)
  assert.equal(deleted.ok, true)

  // Production Clean-Slate: backups DB before wiping demo data, then writes persistent lock
  const cleanResult = db1.executeProductionCleanSlate()
  assert.equal(cleanResult.cleanSlateLocked, true)
  assert.ok(cleanResult.backupBytes > 0)
  assert.equal(cleanResult.removedDemoProjects, 1)
  db1.close()

  // Reopen DB on the same directory (simulating container restart) — clean-slate lock prevents demo re-seed!
  const db2 = createStudioDatabases(dbDir)
  assert.equal(db2.getMeta('production_clean_slate'), '1')
  const reseed = db2.seedDemoDataIfAllowed(ownerSess.user.id)
  assert.equal(reseed.seeded, false)
  db2.close()
})

test('Guardian Sidecar: HMAC auth, anti-proxy-header rejection, healthy upgrade, and automatic rollback + bad_digest quarantine on probe failure', async (t) => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'image-studio-guardian-'))
  const stateFile = path.join(tmpDir, 'guardian-state.json')
  const secret = 'guardian-hmac-shared-secret-test-key'

  let activeContainerImage = 'ghcr.io/wanggaoxiong/image-studio:v1.5.0'
  const brokenImage = 'ghcr.io/wanggaoxiong/image-studio:v1.5.2-broken'
  const goodUpgrade = 'ghcr.io/wanggaoxiong/image-studio:v1.5.1'

  const mockTargetApp = createServer((req, res) => {
    if (req.url?.startsWith('/api/internal/checkpoint')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
      return
    }
    if (activeContainerImage === brokenImage) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: false, dbHealthy: false }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true, dbHealthy: true, version: activeContainerImage.split(':')[1] }))
  })
  mockTargetApp.listen(0, '127.0.0.1')
  await once(mockTargetApp, 'listening')
  const appBaseUrl = `http://127.0.0.1:${mockTargetApp.address().port}`

  const { server: sidecarServer } = createGuardianHttpServer({
    stateFile,
    sharedSecret: secret,
    initialDigest: activeContainerImage,
    appBaseUrl,
    probeRounds: 2,
    probeIntervalMs: 25,
    applyImageSwitch: async (targetImage) => {
      activeContainerImage = targetImage
    },
  })
  sidecarServer.listen(0, '127.0.0.1')
  await once(sidecarServer, 'listening')
  const sidecarUrl = `http://127.0.0.1:${sidecarServer.address().port}`

  t.after(async () => {
    sidecarServer.closeAllConnections()
    mockTargetApp.closeAllConnections()
    await Promise.all([
      new Promise((r) => sidecarServer.close(r)),
      new Promise((r) => mockTargetApp.close(r)),
    ])
  })

  const signedCall = async (method, route, bodyObj = null, extraHeaders = {}) => {
    const rawBody = bodyObj ? JSON.stringify(bodyObj) : ''
    const ts = String(Date.now())
    const sig = signGuardianRequest(secret, ts, method, route, rawBody)
    const res = await fetch(`${sidecarUrl}${route}`, {
      method,
      headers: {
        ...(bodyObj ? { 'Content-Type': 'application/json' } : {}),
        'X-Guardian-Timestamp': ts,
        'X-Guardian-Signature': sig,
        ...extraHeaders,
      },
      body: bodyObj ? rawBody : undefined,
    })
    return { status: res.status, json: await res.json().catch(() => ({})) }
  }

  // 1. Forged reverse-proxy headers must be rejected with 403
  const spoofed = await signedCall('GET', '/internal/status', null, { 'X-Forwarded-For': '203.0.113.9' })
  assert.equal(spoofed.status, 403)

  // 2. Bad HMAC signature must be rejected with 401
  const badSig = await fetch(`${sidecarUrl}/internal/status`, {
    headers: { 'X-Guardian-Timestamp': String(Date.now()), 'X-Guardian-Signature': 'deadbeef' },
  })
  assert.equal(badSig.status, 401)

  // 3. Healthy upgrade: v1.5.0 -> v1.5.1 succeeds with write-after-read probe confirmation
  const up1 = await signedCall('POST', '/internal/upgrade', { targetDigest: goodUpgrade })
  assert.equal(up1.status, 202)
  let job1 = up1.json
  for (let i = 0; i < 30 && job1.status === 'running'; i += 1) {
    await new Promise((r) => setTimeout(r, 30))
    job1 = (await signedCall('GET', `/internal/jobs/${up1.json.id}`)).json
  }
  assert.equal(job1.status, 'succeeded')
  assert.equal(activeContainerImage, goodUpgrade)

  // 4. Faulty upgrade: v1.5.1 -> v1.5.2-broken fails probe -> auto-rolls back to v1.5.1 + quarantines broken digest!
  const upBroken = await signedCall('POST', '/internal/upgrade', { targetDigest: brokenImage })
  assert.equal(upBroken.status, 202)
  let jobBroken = upBroken.json
  for (let i = 0; i < 40 && jobBroken.status === 'running'; i += 1) {
    await new Promise((r) => setTimeout(r, 30))
    jobBroken = (await signedCall('GET', `/internal/jobs/${upBroken.json.id}`)).json
  }
  assert.equal(jobBroken.status, 'rolled_back')
  assert.equal(activeContainerImage, goodUpgrade)

  const statusAfterRollback = (await signedCall('GET', '/internal/status')).json
  assert.equal(statusAfterRollback.currentDigest, goodUpgrade)
  assert.ok(statusAfterRollback.badDigests[brokenImage])

  // 5. Re-attempting quarantined bad_digest is blocked immediately (prevents infinite crash loop!)
  const repeatBad = await signedCall('POST', '/internal/upgrade', { targetDigest: brokenImage })
  assert.equal(repeatBad.status, 400)
})

test('Adaptive Web App shell: deduplicated install entry, responsive collapsible sidebar, zero 900px overflow, and concise refine back label', async () => {
  const [workspaceSrc, appSrc, stylesSrc] = await Promise.all([
    readFile(path.join(root, 'web/src/components/ProjectWorkspace.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/App.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/styles.css'), 'utf8'),
  ])

  // Single canonical install entry in System menu (no duplicate topbar button)
  assert.ok(!workspaceSrc.includes('appbar-download-btn'))
  assert.match(workspaceSrc, /应用下载与多端安装/)

  // Adaptive collapsible sidebar + Cmd/Ctrl+B + concise back label
  assert.match(appSrc, /sidebarCollapsed/)
  assert.match(appSrc, /sidebar-toggle-btn/)
  assert.match(appSrc, /← 返回对比/)
  assert.ok(!appSrc.includes('返回对比舞台（精修请用右侧画布底栏）'))

  // Zero 768..999px horizontal overflow & mobile pane isolation
  assert.match(stylesSrc, /\.project-workspace\s*\{[^}]*min-width:\s*0/)
  assert.match(stylesSrc, /@media\s*\(min-width:\s*768px\)\s*\{\s*\.workspace\.sidebar-collapsed/)
})

