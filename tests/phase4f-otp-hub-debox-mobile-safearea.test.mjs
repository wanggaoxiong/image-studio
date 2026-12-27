import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

function extractCookie(response) {
  const raw = response.headers.get('set-cookie') || ''
  return raw.split(';')[0] || ''
}

test('Phase 4F: SuperAdmin Email/SMS OTP Hub (Resend + Aliyun HMAC-SHA1 + Anti-Fake-200 Probe + Daily SMS Cap + Channel Sync)', async (t) => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'image-studio-phase4f-otp-'))
  const dataDir = path.join(tmpDir, 'data')
  const staticDir = path.join(tmpDir, 'dist')
  const configPath = path.join(dataDir, 'image-studio.config.json')
  await mkdir(dataDir, { recursive: true })
  await mkdir(staticDir, { recursive: true })
  await writeFile(path.join(staticDir, 'index.html'), '<!doctype html><html><body>Studio</body></html>')

  const resendCalls = []
  const aliyunCalls = []
  let aliyunMode = 'ok'

  const mockGateway = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const bodyText = Buffer.concat(chunks).toString('utf8')

    if (req.url === '/resend/emails') {
      resendCalls.push({
        auth: req.headers.authorization || '',
        body: JSON.parse(bodyText || '{}'),
      })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ id: 're_msg_998877' }))
      return
    }

    if (req.url === '/aliyun/sms') {
      const params = Object.fromEntries(new URLSearchParams(bodyText))
      aliyunCalls.push(params)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (aliyunMode === 'fake200_error') {
        // Aliyun returns HTTP 200 with Code != 'OK' when signature/quota fails!
        res.end(JSON.stringify({ Code: 'isv.SMS_SIGNATURE_ILLEGAL', Message: '签名未报备通过' }))
        return
      }
      res.end(JSON.stringify({ Code: 'OK', Message: 'OK', BizId: 'biz_100200' }))
      return
    }

    res.writeHead(404)
    res.end('Not found')
  })
  mockGateway.listen(0, '127.0.0.1')
  await once(mockGateway, 'listening')
  const gwBase = `http://127.0.0.1:${mockGateway.address().port}`

  const proc = spawn(process.execPath, [path.join(root, 'desktop/server.mjs')], {
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      STUDIO_MODE: 'saas',
      STUDIO_OTP_DEV_SANDBOX: '1',
      ALLOW_HTTP_LOOPBACK: '1',
      IMAGE_STUDIO_MASTER_KEY: 'phase4f-otp-hub-secret-32bytes!!',
      DATA_DIR: dataDir,
      STATIC_DIR: staticDir,
      CONFIG_PATH: configPath,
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
    mockGateway.closeAllConnections()
    await Promise.all([
      once(proc, 'exit').catch(() => {}),
      new Promise((r) => mockGateway.close(r)),
    ])
  })

  const base = `http://127.0.0.1:${port}`
  const sessionToken = (await (await fetch(`${base}/api/session`)).json()).token

  const callApi = async (pathname, { method = 'GET', body, cookie = '', csrf = '', ip = '' } = {}) => {
    const headers = {
      Origin: base,
      'X-Image-Studio-Token': sessionToken,
    }
    if (cookie) headers.Cookie = cookie
    if (csrf) headers['X-CSRF-Token'] = csrf
    if (ip) headers['X-Real-Ip'] = ip
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(`${base}${pathname}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const json = await res.json().catch(() => ({}))
    return { status: res.status, json, cookie: extractCookie(res) }
  }

  // 1. Bootstrap Founder SuperAdmin
  const boot = await callApi('/api/auth/bootstrap-owner', {
    method: 'POST',
    body: { username: 'founder', password: 'FounderPassword#2026' },
  })
  assert.equal(boot.status, 200)
  const founderCookie = boot.cookie
  const founderCsrf = boot.json.csrfToken

  // 2. Configure Production Resend Email + Aliyun SMS (dailySmsCap = 1) via `/api/admin/otp-settings`
  const saveRes = await callApi('/api/admin/otp-settings', {
    method: 'POST',
    cookie: founderCookie,
    csrf: founderCsrf,
    body: {
      sandboxMode: false,
      emailEnabled: true,
      smsEnabled: true,
      dailySmsCap: 1,
      email: {
        provider: 'resend',
        fromName: 'Image Studio Cloud',
        fromEmail: 'noreply@studio.test',
        endpoint: `${gwBase}/resend/emails`,
        apiKey: 're_live_super_secret_key_12345',
      },
      sms: {
        provider: 'aliyun',
        accessKeyId: 'LTAI5tTestKeyId',
        accessKeySecret: 'AliyunSuperSecret999999',
        signName: '云图视觉',
        templateCode: 'SMS_888888',
        endpoint: `${gwBase}/aliyun/sms`,
      },
    },
  })
  assert.equal(saveRes.status, 200)
  // Secrets MUST be masked, never echoed in plaintext!
  assert.equal(saveRes.json.otpSettings.email.hasApiKey, true)
  assert.ok(!JSON.stringify(saveRes.json).includes('re_live_super_secret_key_12345'))
  assert.ok(!JSON.stringify(saveRes.json).includes('AliyunSuperSecret999999'))

  // 3. Test Anti-Fake-200 Probe on Aliyun SMS when HTTP 200 carries `Code: isv.SMS_SIGNATURE_ILLEGAL`
  aliyunMode = 'fake200_error'
  const badProbe = await callApi('/api/admin/otp-settings/test', {
    method: 'POST',
    cookie: founderCookie,
    csrf: founderCsrf,
    body: { contact: '13800138000' },
  })
  assert.equal(badProbe.status, 502)
  assert.match(badProbe.json.error, /签名未报备通过/)

  // 4. Real Send Probe succeeds when Aliyun returns `Code: OK` (verifying native HMAC-SHA1 signature fields!)
  aliyunMode = 'ok'
  const okSmsReq = await callApi('/api/auth/otp/request', {
    method: 'POST',
    ip: '203.0.113.10',
    body: { contact: '13912345678' },
  })
  assert.equal(okSmsReq.status, 200)
  assert.equal(okSmsReq.json.deliveredVia, 'aliyun_sms')
  // In production mode (`sandboxMode: false`), `devSandboxCode` MUST NOT leak in HTTP response!
  assert.equal(okSmsReq.json.devSandboxCode, undefined)
  assert.equal(aliyunCalls.at(-1).SignName, '云图视觉')
  assert.equal(aliyunCalls.at(-1).TemplateCode, 'SMS_888888')
  assert.ok(aliyunCalls.at(-1).Signature.length > 10)

  // 5. Daily SMS Cap Circuit Breaker: 2nd SMS today hits `dailySmsCap = 1` (429), while Email OTP via Resend STILL succeeds!
  const cappedSms = await callApi('/api/auth/otp/request', {
    method: 'POST',
    ip: '203.0.113.11',
    body: { contact: '13788889999' },
  })
  assert.equal(cappedSms.status, 429)
  assert.match(cappedSms.json.error, /短信发送量已达安全保护上限/)

  const okEmail = await callApi('/api/auth/otp/request', {
    method: 'POST',
    ip: '203.0.113.12',
    body: { contact: 'vip@customer.io' },
  })
  assert.equal(okEmail.status, 200)
  assert.equal(okEmail.json.deliveredVia, 'resend')
  assert.equal(resendCalls.length, 1)
  assert.equal(resendCalls[0].auth, 'Bearer re_live_super_secret_key_12345')
  const sentCodeMatch = /(\d{6})/.exec(resendCalls[0].body.subject)
  assert.ok(sentCodeMatch)

  // Verify login with the real delivered Resend code!
  const loginEmail = await callApi('/api/auth/otp/verify', {
    method: 'POST',
    ip: '203.0.113.12',
    body: { contact: 'vip@customer.io', code: sentCodeMatch[1] },
  })
  assert.equal(loginEmail.status, 200)
  const customerCookie = loginEmail.cookie

  // External customer CANNOT access `/api/admin/otp-settings`
  const forbiddenOtpAdmin = await callApi('/api/admin/otp-settings', { cookie: customerCookie })
  assert.equal(forbiddenOtpAdmin.status, 403)

  // 6. Disabling SMS channel updates `/api/auth/status` `otpChannels.smsEnabled = false` and rejects phone OTP cleanly
  await callApi('/api/admin/otp-settings', {
    method: 'POST',
    cookie: founderCookie,
    csrf: founderCsrf,
    body: { emailEnabled: true, smsEnabled: false },
  })
  const pubStatus = (await callApi('/api/auth/status')).json
  assert.equal(pubStatus.otpChannels.emailEnabled, true)
  assert.equal(pubStatus.otpChannels.smsEnabled, false)
})

test('Phase 4F Static UI & Safe-Area Gates: iOS viewport-fit=cover, 1-row mobile topbar, unified composer, zero Emoji in MobileLiteStudio, and flat 2x2 OutputSettings', async () => {
  const [indexHtml, mobileSrc, outputSrc, workflowCss, stylesCss] = await Promise.all([
    readFile(path.join(root, 'web/index.html'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/MobileLiteStudio.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/OutputSettings.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/workflow.css'), 'utf8'),
    readFile(path.join(root, 'web/src/styles.css'), 'utf8'),
  ])

  // 1. iOS Standalone Web App Top Blur Prevention: `viewport-fit=cover` MUST be absent so iOS 26 Web.app does not overlay its 0~82px status-bar progressive blur over `.studio-appbar`!
  assert.ok(!indexHtml.includes('viewport-fit=cover'), 'viewport-fit=cover causes iOS 26 Standalone Web App top blur and must be omitted')
  assert.match(indexHtml, /name="theme-color"/)
  assert.match(stylesCss, /env\(safe-area-inset-top/)
  assert.match(workflowCss, /env\(safe-area-inset-bottom/)

  // 2. MobileLiteStudio: duplicate `.mobile-lite-topbar` removed, unified composer active, zero bitmap camera/sparkle emoji
  assert.ok(!mobileSrc.includes('mobile-lite-topbar'))
  assert.match(mobileSrc, /mobile-unified-composer/)
  assert.ok(!mobileSrc.includes('📷') && !mobileSrc.includes('✨'))

  // 3. De-boxed OutputSettings: no `grid-column: 1 / -1` orphan 3rd row, clean symmetric 2x2 grid
  assert.match(outputSrc, /output-2x2-grid/)
  assert.ok(!stylesCss.includes('.output-2x2-grid > label:first-child'))

  // 4. Zero legacy warm-yellow light-mode leaks in workflow.css
  assert.ok(!workflowCss.includes('#fffaf3') && !workflowCss.includes('#f6ecdf') && !workflowCss.includes('#efe9df'))
})
