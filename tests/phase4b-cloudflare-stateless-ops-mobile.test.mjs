import test from 'node:test'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer, request as httpRequest } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createBlobStore } from '../desktop/lib/blob-store.mjs'
import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { createDockerApiImageSwitcher, createGuardianController } from '../deploy/guardian-sidecar.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

function extractCookie(response) {
  const raw = response.headers.get('set-cookie') || ''
  return raw.split(';')[0] || ''
}

test('BlobStore: externalizes Base64 PNGs to content-addressable storage and signs Cloudflare R2 / S3 SigV4 requests', async (t) => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'image-studio-r2-blob-'))
  const remoteObjects = new Map()
  const seenAuthHeaders = []

  const mockR2 = createServer(async (req, res) => {
    seenAuthHeaders.push(req.headers.authorization || '')
    if (req.method === 'PUT') {
      const chunks = []
      for await (const c of req) chunks.push(c)
      remoteObjects.set(req.url, {
        body: Buffer.concat(chunks),
        contentType: req.headers['content-type'] || 'image/png',
      })
      res.writeHead(200)
      res.end('')
      return
    }
    if (req.method === 'GET') {
      const obj = remoteObjects.get(req.url)
      if (!obj) { res.writeHead(404); res.end('NoSuchKey'); return }
      res.writeHead(200, { 'Content-Type': obj.contentType })
      res.end(obj.body)
      return
    }
    res.writeHead(405); res.end()
  })
  mockR2.listen(0, '127.0.0.1')
  await once(mockR2, 'listening')
  const r2Url = `http://127.0.0.1:${mockR2.address().port}`
  t.after(() => new Promise((r) => mockR2.close(r)))

  const storeNode1 = createBlobStore({
    rootDir: path.join(tmpDir, 'vm1'),
    r2Endpoint: r2Url,
    r2Bucket: 'studio-assets',
    r2Region: 'auto',
    r2AccessKeyId: 'R2TESTKEYID001',
    r2SecretAccessKey: 'R2TESTSECRETKEY000000000000001',
  })
  assert.equal(storeNode1.driver, 'cloudflare-r2')

  const sampleDataUrl = `data:image/png;base64,${Buffer.from('fake-png-binary-payload-for-r2').toString('base64')}`
  const externalized = await storeNode1.externalizeWorkspaceBlobs({
    prompt: 'ceramic bottle',
    history: [{ id: 'h1', afterUrl: sampleDataUrl }],
  }, 'ws_tenant_1')

  assert.match(externalized.history[0].afterUrl, /^blob:\/\/ws_tenant_1\/[a-f0-9]{64}\.png$/)
  assert.ok(seenAuthHeaders[0].startsWith('AWS4-HMAC-SHA256 Credential=R2TESTKEYID001/'))

  // Simulate VM #2 (empty local disk) reading seamlessly from shared Cloudflare R2!
  const storeNode2 = createBlobStore({
    rootDir: path.join(tmpDir, 'vm2'),
    r2Endpoint: r2Url,
    r2Bucket: 'studio-assets',
    r2Region: 'auto',
    r2AccessKeyId: 'R2TESTKEYID001',
    r2SecretAccessKey: 'R2TESTSECRETKEY000000000000001',
  })
  const hydrated = await storeNode2.hydrateWorkspaceBlobs(externalized)
  assert.equal(hydrated.history[0].afterUrl, sampleDataUrl)
})

test('Guardian Sidecar: pure-Node Docker Socket Proxy switcher (zero docker CLI) & auto-poll bad_digest skip', async (t) => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'image-studio-docker-proxy-'))
  const apiCalls = []

  const mockDockerProxy = createServer(async (req, res) => {
    apiCalls.push(`${req.method} ${req.url}`)
    if (req.method === 'GET' && req.url === '/containers/image-studio/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        Config: { Env: ['STUDIO_MODE=saas'], Image: 'ghcr.io/wanggaoxiong/image-studio:v1.5.0' },
        HostConfig: { Binds: ['image-studio-data:/data'] },
        NetworkSettings: { Networks: { 'studio-internal': {} } },
      }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
  })
  mockDockerProxy.listen(0, '127.0.0.1')
  await once(mockDockerProxy, 'listening')
  t.after(() => new Promise((r) => mockDockerProxy.close(r)))

  const switcher = createDockerApiImageSwitcher({
    dockerApiUrl: `http://127.0.0.1:${mockDockerProxy.address().port}`,
    containerName: 'image-studio',
  })
  const switched = await switcher('ghcr.io/wanggaoxiong/image-studio:v1.5.1')
  assert.equal(switched.driver, 'docker-socket-proxy')
  assert.ok(apiCalls.some((c) => c.startsWith('POST /images/create?fromImage=')))
  assert.ok(apiCalls.includes('POST /containers/image-studio/start'))

  assert.ok(!apiCalls.some(c => c.startsWith('DELETE /containers/image-studio-prev-guardian')))
  await switched.commit()
  assert.ok(apiCalls.includes('DELETE /containers/image-studio-prev-guardian'))

  // Verify auto-poll skips quarantined bad_digest (eliminates Watchtower infinite crash loop!)
  const ctrl = createGuardianController({
    stateFile: path.join(tmpDir, 'guardian.json'),
    initialDigest: 'ghcr.io/wanggaoxiong/image-studio:v1.5.0',
    probeRounds: 1,
    probeIntervalMs: 15,
    sharedSecret: 'simulation',
    applyImageSwitch: async () => {},
    fetchFn: async (url) => {
      if (String(url).includes('api.github.com')) {
        return {
          ok: true,
          json: async () => [{ tag_name: 'v1.5.2', prerelease: false, body: 'broken release' }],
        }
      }
      if (String(url).includes('/api/internal/checkpoint')) return Response.json({ ok: true })
      // Health probe fails for v1.5.2!
      return { ok: false, status: 503, json: async () => ({ ok: false }) }
    },
  })

  const firstPoll = await ctrl.pollAndAutoUpgradeOnce()
  assert.equal(firstPoll.triggered, true)
  let job = ctrl.getJob(firstPoll.jobId)
  for (let i = 0; i < 30 && job.status === 'running'; i += 1) {
    await new Promise((r) => setTimeout(r, 20))
    job = ctrl.getJob(firstPoll.jobId)
  }
  assert.equal(job.status, 'failed')
  assert.equal(job.stage, 'rollback_unverified', 'both probes failed; must not report recovery')

  // Next auto-poll MUST skip v1.5.2 because it is quarantined in badDigests!
  const secondPoll = await ctrl.pollAndAutoUpgradeOnce()
  assert.equal(secondPoll.skipped, 'quarantined_bad_digest')
  ctrl.stopPolling()
})

test('Startup Crash Self-Healing: orphaned running jobs mark failed and reserved wallet credits refund 100%', async () => {
  const dbDir = await mkdtemp(path.join(os.tmpdir(), 'image-studio-boot-heal-'))
  const db = createStudioDatabases(dbDir)
  const nowIso = new Date().toISOString()
  db.coreDb.prepare(`
    INSERT INTO workspaces (id, slug, name, kind, plan_tier, credit_balance_micros, status, created_at, updated_at)
    VALUES ('ws_crash', 'ws-crash', 'Crash Test', 'personal', 'pro', 500000, 'active', ?, ?)
  `).run(nowIso, nowIso)

  const { job } = db.createOrReusePersistentJob({
    userId: 'u_crash',
    workspaceId: 'ws_crash',
    idempotencyKey: 'idem_crash_1',
    mode: 'generate',
    priority: 20,
  })
  db.updatePersistentJob(job.jobId, { status: 'running', stage: '生成中' })
  db.reserveLedger({
    idempotencyKey: 'idem_crash_1',
    userId: 'u_crash',
    workspaceId: 'ws_crash',
    billingSource: 'platform',
    deductWorkspaceWallet: true,
    reservedMicros: 120000,
  })

  const wsDuring = db.coreDb.prepare('SELECT credit_balance_micros FROM workspaces WHERE id = ?').get('ws_crash')
  assert.equal(wsDuring.credit_balance_micros, 380000)

  // Simulate container restart calling recoverInterruptedJobsOnBoot()
  const healed = db.recoverInterruptedJobsOnBoot()
  assert.equal(healed.recoveredJobs, 1)
  assert.equal(healed.refundedLedgers, 1)

  const wsAfter = db.coreDb.prepare('SELECT credit_balance_micros FROM workspaces WHERE id = ?').get('ws_crash')
  assert.equal(wsAfter.credit_balance_micros, 500000) // 100% refunded!
  const healedJob = db.getPersistentJob(job.jobId, 'u_crash')
  assert.equal(healedJob.status, 'failed')
  db.close()
})

test('Multi-Domain Cloudflare Topology (app / s / ops), SQLite Blob Offload, Async Jobs, Redemption Codes, Payment Webhook Idempotency, Content Safety, and Shared Team Project Retention', async (t) => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'image-studio-cf-topo-'))
  const dataDir = path.join(tmpDir, 'data')
  const staticDir = path.join(tmpDir, 'dist')
  const configPath = path.join(dataDir, 'image-studio.config.json')
  await mkdir(dataDir, { recursive: true })
  await mkdir(staticDir, { recursive: true })
  await writeFile(path.join(staticDir, 'index.html'), '<!doctype html><html><body>Cloudflare SaaS</body></html>')

  const mockUpstream = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      data: [{ b64_json: samplePngBase64 }],
      usage: { input_tokens: 50, output_tokens: 500, total_tokens: 550 },
    }))
  })
  mockUpstream.listen(0, '127.0.0.1')
  await once(mockUpstream, 'listening')

  const webhookSecret = 'whsec_test_payment_hmac_secret_999'
  const proc = spawn(process.execPath, [path.join(root, 'desktop/server.mjs')], {
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      STUDIO_MODE: 'saas',
      STUDIO_OTP_DEV_SANDBOX: '1',
      TRUST_CLOUDFLARE_TUNNEL: '1',
      APP_PUBLIC_HOST: 'app.studio.test',
      SHARE_PUBLIC_HOST: 's.studio.test',
      OPS_ADMIN_HOST: 'ops.studio.test',
      ALLOWED_ORIGINS: 'https://app.studio.test,https://ops.studio.test',
      PAYMENT_WEBHOOK_SECRET: webhookSecret,
      ALLOW_HTTP_LOOPBACK: '1',
      IMAGE_STUDIO_MASTER_KEY: 'cf-topo-master-secret-key-32bytes!',
      DATA_DIR: dataDir,
      STATIC_DIR: staticDir,
      CONFIG_PATH: configPath,
      AZURE_OPENAI_BASE_URL: `http://127.0.0.1:${mockUpstream.address().port}/openai/v1`,
      AZURE_OPENAI_API_KEY: 'platform-pool-key',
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
    mockUpstream.closeAllConnections()
    await Promise.all([
      once(proc, 'exit').catch(() => {}),
      new Promise((r) => mockUpstream.close(r)),
    ])
  })

  // Use real wire-level TCP HTTP `Host:` header via `node:http` (undici `fetch` strips custom `Host` per Fetch spec!)
  const rawWireRequest = (domainHost, pathname, { method = 'GET', headers = {}, rawBody = '' } = {}) =>
    new Promise((resolve, reject) => {
      const req = httpRequest({
        hostname: '127.0.0.1',
        port,
        path: pathname,
        method,
        headers: {
          Host: domainHost,
          ...headers,
          ...(rawBody ? { 'Content-Length': Buffer.byteLength(rawBody) } : {}),
        },
      }, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const buffer = Buffer.concat(chunks)
          const text = buffer.toString('utf8')
          let json = {}
          try { json = text ? JSON.parse(text) : {} } catch { json = {} }
          const setCookie = Array.isArray(res.headers['set-cookie']) ? res.headers['set-cookie'][0] : (res.headers['set-cookie'] || '')
          resolve({
            status: res.statusCode,
            json,
            text,
            buffer,
            cookie: String(setCookie).split(';')[0] || '',
            headers: res.headers,
          })
        })
      })
      req.on('error', reject)
      if (rawBody) req.write(rawBody)
      req.end()
    })

  const sessRes = await rawWireRequest('app.studio.test', '/api/session')
  const sessionToken = sessRes.json.token

  const callDomain = (domainHost, pathname, { method = 'GET', body, cookie = '', cfIp = '198.51.100.88' } = {}) => {
    const headers = {
      Origin: `https://${domainHost}`,
      'X-Forwarded-Proto': 'https',
      'CF-Connecting-IP': cfIp,
      'X-Image-Studio-Token': sessionToken,
    }
    if (cookie) headers.Cookie = cookie
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    return rawWireRequest(domainHost, pathname, {
      method,
      headers,
      rawBody: body !== undefined ? JSON.stringify(body) : '',
    })
  }

  // 1. Bootstrap SuperAdmin & Verify Multi-Domain Isolation (`app.*` vs `ops.*` vs `s.*`)
  assert.equal((await callDomain('app.studio.test','/api/auth/bootstrap-owner',{method:'POST',body:{}})).status,403)
  assert.equal((await callDomain('app.studio.test','/api/auth/otp/request',{method:'POST',body:{}})).status,403)
  const boot = await callDomain('ops.studio.test', '/api/auth/bootstrap-owner', {
    method: 'POST',
    body: { username: 'founder_ops', password: 'FounderOpsPassword1!' },
  })
  assert.equal(boot.status, 200)
  const superCookie = boot.cookie

  const opsAuthStatus = await callDomain('ops.studio.test', '/api/auth/status', { cookie: superCookie })
  assert.equal(opsAuthStatus.json.hostRole, 'ops')

  // `/api/admin/*` MUST be blocked on `app.studio.test` when `OPS_ADMIN_HOST=ops.studio.test` is set!
  assert.equal((await callDomain('app.studio.test', '/api/admin/overview', { cookie: superCookie })).status, 403)
  assert.equal((await callDomain('ops.studio.test', '/api/admin/overview', { cookie: superCookie })).status, 200)

  // Public share domain `s.studio.test` MUST reject `/`, `/api/session`, `/api/admin/*` with 404!
  const sRootRes = await rawWireRequest('s.studio.test', '/')
  assert.equal(sRootRes.status, 404)
  assert.equal((await callDomain('s.studio.test', '/api/admin/overview', { cookie: superCookie })).status, 404)

  // 2. Solo User Signup on `app.studio.test` + Activation Code Issuance & Redemption + Idempotent Payment Webhook
  const otpReq = await callDomain('app.studio.test', '/api/auth/otp/request', {
    method: 'POST',
    cfIp: '203.0.113.5',
    body: { contact: 'solo@creator.io' },
  })
  const soloLogin = await callDomain('app.studio.test', '/api/auth/otp/verify', {
    method: 'POST',
    cfIp: '203.0.113.5',
    body: { contact: 'solo@creator.io', code: otpReq.json.devSandboxCode },
  })
  assert.equal(soloLogin.status, 200)
  const soloCookie = soloLogin.cookie
  const soloWsId = soloLogin.json.activeWorkspace.id

  // SuperAdmin issues a Pro + $10.00 activation code on `ops.studio.test`
  const issueCode = await callDomain('ops.studio.test', '/api/admin/redemption-codes', {
    method: 'POST',
    cookie: superCookie,
    body: { planTier: 'pro', creditsMicros: 10_000_000, count: 1 },
  })
  assert.equal(issueCode.status, 200)
  const rawCode = issueCode.json.rawCodes[0]
  assert.match(rawCode, /^PRO-/)

  // Solo creator redeems code on `app.studio.test` -> upgrades to `pro` + adds $10.00!
  const redeemed = await callDomain('app.studio.test', '/api/billing/redeem', {
    method: 'POST',
    cookie: soloCookie,
    body: { code: rawCode },
  })
  assert.equal(redeemed.status, 200)
  assert.equal(redeemed.json.planTier, 'pro')
  assert.ok(redeemed.json.creditBalanceMicros >= 10_000_000)

  // Re-redeeming exhausted code fails with 400!
  assert.equal((await callDomain('app.studio.test', '/api/billing/redeem', {
    method: 'POST',
    cookie: soloCookie,
    body: { code: rawCode },
  })).status, 400)

  const rulesPath='/api/admin/commerce-rules'
  const initialRules=await callDomain('ops.studio.test',rulesPath,{cookie:superCookie})
  assert.equal(initialRules.json.revision,1)
  const publication={method:'POST',cookie:superCookie,body:initialRules.json}
  assert.equal((await callDomain('app.studio.test',rulesPath,publication)).status,403)
  assert.equal((await callDomain('ops.studio.test',rulesPath,{...publication,cookie:soloCookie})).status,403)
  assert.equal((await callDomain('ops.studio.test',rulesPath,{...publication,body:{revision:1,targets:{}}})).status,400)
  assert.equal((await callDomain('ops.studio.test',rulesPath,publication)).json.revision,2)
  assert.equal((await callDomain('ops.studio.test',rulesPath,publication)).status,409)
  assert.equal((await callDomain('app.studio.test','/api/commerce/rules',{cookie:soloCookie})).json.revision,2)

  // Subscription payments extend the approved term but never top up the credit ledger.
  const contract = { action:'create',workspaceId:soloWsId,provider:'test',currency:'USD',amountCents:1000,days:30 }
  assert.equal((await callDomain('app.studio.test','/api/admin/licenses',{cookie:superCookie})).status,403)
  assert.equal((await callDomain('ops.studio.test','/api/admin/licenses',{cookie:soloCookie})).status,403)
  assert.equal((await callDomain('ops.studio.test','/api/admin/billing',{method:'POST',cookie:superCookie,body:{...contract,provider:'wechatpay-test'}})).status,403)
  const approval = await callDomain('ops.studio.test','/api/admin/billing',{method:'POST',cookie:superCookie,body:contract})
  assert.equal(approval.status,200)
  const receipt = JSON.stringify({type:'subscription.paid',agreementId:approval.json.id,workspaceId:soloWsId,
    provider:'test',currency:'USD',amountCents:1000,cycle:1,invoiceId:'test-inv',externalEventId:'test-event'})
  const postReceipt = (signature,rawBody = receipt) => rawWireRequest('app.studio.test','/api/webhooks/payment',{
    method:'POST',headers:{'Content-Type':'application/json','X-Payment-Signature':signature},rawBody,
  })
  assert.equal((await postReceipt('')).status,401)
  const receiptSig = crypto.createHmac('sha256',webhookSecret).update(receipt).digest('hex')
  const simulated = JSON.stringify({...JSON.parse(receipt),provider:'wechatpay-test'})
  assert.equal((await postReceipt(crypto.createHmac('sha256',webhookSecret).update(simulated).digest('hex'),simulated)).status,403)
  const initial = await postReceipt(receiptSig)
  assert.equal(initial.status,200)
  assert.equal(initial.json.duplicate,false)
  const replay = await postReceipt(receiptSig)
  assert.equal(replay.json.duplicate,true)
  assert.equal(initial.json.endsAt,replay.json.endsAt)

  // HMAC-Verified Payment Webhook (`POST /api/webhooks/payment`) + Strict Idempotency on Retry!
  const webhookPayload = JSON.stringify({
    provider: 'stripe',
    externalEventId: 'evt_stripe_live_0001',
    workspaceId: soloWsId,
    amountCents: 1500,
    creditsMicros: 15_000_000,
  })
  const sig = crypto.createHmac('sha256', webhookSecret).update(webhookPayload).digest('hex')
  const wh1 = await rawWireRequest('app.studio.test', '/api/webhooks/payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Payment-Signature': `sha256=${sig}` },
    rawBody: webhookPayload,
  })
  const wh1Json = wh1.json
  assert.equal(wh1.status, 200)
  assert.equal(wh1Json.deduped, false)

  // Webhook duplicate delivery MUST NOT double-credit!
  const wh2 = await rawWireRequest('app.studio.test', '/api/webhooks/payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Payment-Signature': sig },
    rawBody: webhookPayload,
  })
  const wh2Json = wh2.json
  assert.equal(wh2Json.deduped, true)
  assert.equal(wh2Json.creditBalanceMicros, wh1Json.creditBalanceMicros)

  // 3. Persistent Async Job Queue (`/api/jobs` -> Cloudflare 100s timeout immunity!) + Content Safety Guard
  const unsafeJob = await callDomain('app.studio.test', '/api/jobs', {
    method: 'POST',
    cookie: soloCookie,
    body: { kind: 'generate', prompt: '博彩充值官网六合彩特码包中', size: '1024x1024' },
  })
  assert.equal(unsafeJob.status, 422)

  const asyncJob = await callDomain('app.studio.test', '/api/jobs', {
    method: 'POST',
    cookie: soloCookie,
    body: { kind: 'generate', idempotencyKey: 'cf-job-1', prompt: 'Minimal perfume bottle', size: '1024x1024' },
  })
  assert.equal(asyncJob.status, 202)
  let jobState = asyncJob.json
  for (let i = 0; i < 30 && (jobState.status === 'queued' || jobState.status === 'running'); i += 1) {
    await new Promise((r) => setTimeout(r, 30))
    jobState = (await callDomain('app.studio.test', `/api/jobs/${asyncJob.json.jobId}`, { cookie: soloCookie })).json
  }
  assert.equal(jobState.status, 'succeeded')
  assert.equal(jobState.result.images.length, 1)

  // 4. SQLite Blob Externalization on Project Save + Share Domain URL + 3-Report Auto-Quarantine
  const bigPng = `data:image/png;base64,${Buffer.alloc(4096, 7).toString('base64')}`
  const savedProj = await callDomain('app.studio.test', '/api/web-projects', {
    method: 'POST',
    cookie: soloCookie,
    body: {
      id: 'proj-blob-test',
      name: 'Blob Offload Project',
      workspace: { schemaVersion: 1, history: [{ id: 'r1', afterUrl: bigPng }] },
    },
  })
  assert.equal(savedProj.status, 200)
  // Because the 5.4KB Base64 string was externalized into `blob://...`, SQLite JSON bytes are tiny (<240 bytes)!
  assert.ok(savedProj.json.bytes < 400)

  const loadedProj = await callDomain('app.studio.test', '/api/web-projects/proj-blob-test', { cookie: soloCookie })
  assert.equal(loadedProj.json.workspace.history[0].afterUrl, bigPng)

  // Creating a share on `app.studio.test` automatically points to isolated `https://s.studio.test/s/<token>`!
  const createdShare = await callDomain('app.studio.test', '/api/shares', {
    method: 'POST',
    cookie: soloCookie,
    body: { title: 'Holiday KV', afterDataUrl: bigPng, ttlHours: 24 },
  })
  assert.equal(createdShare.status, 200)
  assert.ok(createdShare.json.shareUrl.startsWith('https://s.studio.test/s/'))

  const sPageOk = await rawWireRequest('s.studio.test', `/s/${createdShare.json.token}`)
  assert.equal(sPageOk.status, 200)
  const sOgOk = await rawWireRequest('s.studio.test', `/s/${createdShare.json.token}/og.png`)
  assert.equal(sOgOk.status, 200)

  // 3 abuse reports on `s.studio.test` trigger automatic quarantine takedown (404)!
  for (let i = 0; i < 3; i += 1) {
    const rep = await rawWireRequest('s.studio.test', `/s/${createdShare.json.token}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://s.studio.test' },
      rawBody: JSON.stringify({ reason: 'spam' }),
    })
    assert.equal(rep.status, 200)
  }
  const sPageQuarantined = await rawWireRequest('s.studio.test', `/s/${createdShare.json.token}`)
  assert.equal(sPageQuarantined.status, 404)

  // SuperAdmin unquarantines from `ops.studio.test` -> immediately restored!
  const restoreShare = await callDomain('ops.studio.test', '/api/admin/moderation/quarantine', {
    method: 'POST',
    cookie: superCookie,
    body: { token: createdShare.json.token, quarantined: false },
  })
  assert.equal(restoreShare.status, 200)
  assert.equal((await rawWireRequest('s.studio.test', `/s/${createdShare.json.token}`)).status, 200)

  // 5. Enterprise Shared Project Retention When Employee Leaves (`visibility: 'workspace'`)
  const empCreated = await callDomain('ops.studio.test', '/api/admin/users', {
    method: 'POST',
    cookie: superCookie,
    body: { username: 'emp_designer', password: 'EmpPassword123!', role: 'creator' },
  })
  const empLogin = await callDomain('app.studio.test', '/api/auth/login', {
    method: 'POST',
    body: { username: 'emp_designer', password: 'EmpPassword123!' },
  })
  await callDomain('app.studio.test', '/api/web-projects', {
    method: 'POST',
    cookie: empLogin.cookie,
    body: {
      id: 'corp-shared-masterpiece',
      name: 'Company Annual KV',
      visibility: 'workspace',
      workspace: { schemaVersion: 1, prompt: 'enterprise shared asset' },
    },
  })

  // Delete departing employee -> company shared project MUST survive under workspace owner!
  const delEmp = await callDomain('ops.studio.test', '/api/admin/users/delete', {
    method: 'POST',
    cookie: superCookie,
    body: { userId: empCreated.json.user.id },
  })
  assert.equal(delEmp.status, 200)

  const survivingCorpProj = await callDomain('app.studio.test', '/api/web-projects/corp-shared-masterpiece', {
    cookie: superCookie,
  })
  assert.equal(survivingCorpProj.status, 200)
  assert.equal(survivingCorpProj.json.name, 'Company Annual KV')

  // 6. Static UI Gate: MobileLiteStudio, PersonalAccountModal, and zero type="password"
  const [mobileSrc, personalSrc] = await Promise.all([
    readFile(path.join(root, 'web/src/components/workflow/MobileLiteStudio.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/PersonalAccountModal.jsx'), 'utf8'),
  ])
  assert.ok(!mobileSrc.includes('type="password"'))
  assert.ok(!personalSrc.includes('type="password"'))
  assert.match(mobileSrc, /mobile-lite-shell/)
  assert.match(personalSrc, /我的会员与算力包/)
})
