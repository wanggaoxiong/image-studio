import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { detectBrowserEnvironment, getBrowserInstallGuide } from '../web/shared/browser-install-guide.mjs'
import { formatCreditsFromMicros } from '../web/shared/finops-estimator.mjs'

const root = process.cwd()

test('Safari version-aware install guide differentiates iOS 26 compact bar, iOS 18 classic bar, and macOS Safari 17+ vs legacy', () => {
  const ios26Safari = detectBrowserEnvironment(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
    5,
  )
  assert.equal(ios26Safari.os, 'ios')
  assert.equal(ios26Safari.browser, 'safari')
  assert.equal(ios26Safari.safariMajor, 26)
  assert.equal(ios26Safari.guideKey, 'ios-safari-compact')
  const compactGuide = getBrowserInstallGuide(ios26Safari.guideKey)
  assert.match(compactGuide.title, /iOS 26|胶囊栏/)
  assert.match(compactGuide.steps.join(' '), /查看更多/)

  const ios18Safari = detectBrowserEnvironment(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1',
    5,
  )
  assert.equal(ios18Safari.safariMajor, 18)
  assert.equal(ios18Safari.guideKey, 'ios-safari-classic')
  assert.match(getBrowserInstallGuide(ios18Safari.guideKey).title, /iOS 18|经典/)

  const macSonomaSafari = detectBrowserEnvironment(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    0,
  )
  assert.equal(macSonomaSafari.guideKey, 'mac-safari')
  assert.match(getBrowserInstallGuide(macSonomaSafari.guideKey).steps.join(' '), /程序坞/)

  const macLegacySafari = detectBrowserEnvironment(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Safari/605.1.15',
    0,
  )
  assert.equal(macLegacySafari.guideKey, 'mac-safari-legacy')
  assert.match(getBrowserInstallGuide(macLegacySafari.guideKey).steps.join(' '), /电脑安装包/)
})

test('Static UI Gates: Standalone Web App blur-free viewport, preset sheet top-right X + backdrop close, and Fail-Closed Credits-only display', async () => {
  const [indexHtml, mobileSrc, arenaSrc, stripSrc, appSrc, workspaceSrc, downloadSrc] = await Promise.all([
    readFile(path.join(root, 'web/index.html'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/MobileLiteStudio.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/CompareArenaModal.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/TodayStatusStrip.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/App.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/ProjectWorkspace.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/AppDownloadModal.jsx'), 'utf8'),
  ])

  // 1. Standalone Web App blur fix: NO viewport-fit=cover, and NO trailing unconditional light theme-color overriding dark mode
  assert.ok(!indexHtml.includes('viewport-fit=cover'))
  const themeMetas = indexHtml.match(/<meta[^>]+name="theme-color"[^>]*>/g) || []
  assert.equal(themeMetas.length, 2, 'Should only include light and dark prefers-color-scheme theme-color tags')

  // 2. MobileLiteStudio preset sheet has outside backdrop dismissal AND top-right × close button
  assert.match(mobileSrc, /className="mobile-sheet-backdrop"/)
  assert.match(mobileSrc, /className="mobile-sheet-close"/)

  // 3. Cross-sandbox installed-device detection (checks navigator.standalone + syncs /api/user/installed-device)
  assert.match(workspaceSrc, /window\.navigator\?\.standalone === true/)
  assert.match(workspaceSrc, /\/api\/user\/installed-device/)
  assert.match(downloadSrc, /已安装过「\{brandName\}」/)

  // 4. Strict Fail-Closed Credits-only display for all non-Founder roles
  assert.match(arenaSrc, /const \[showUsdPricing, setShowUsdPricing\] = useState\(false\)/)
  assert.match(arenaSrc, /Boolean\(d\.canViewUsd\)/)
  assert.match(stripSrc, /const showUsd = Boolean\(summary\?\.canViewUsd\)/)
  assert.match(appSrc, /showUsd=\{serviceMeta\?\.canViewUsd === true\}/)
  assert.match(workspaceSrc, /canEditRateCard=\{!isWebTeamMode \|\| isPlatformSuperadmin\}/)
})

test('End-to-End SaaS Simulation: Cross-sandbox installed-device sync + Founder configurable per-model Credit pricing + Non-Founder Credits-only enforcement', async (t) => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'studio-4h-e2e-'))
  t.after(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  // Mock upstream OpenAI-compatible image endpoint returning variable token usage ($0.028 wholesale)
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }],
      usage: {
        input_tokens: 100,
        output_tokens: 500,
        total_tokens: 600,
      },
    }))
  })
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r))
  const upstreamPort = upstream.address().port
  t.after(() => upstream.close())

  const child = spawn(process.execPath, ['desktop/server.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      STUDIO_MODE: 'saas',
      STUDIO_OTP_DEV_SANDBOX: '1',
      ALLOW_HTTP_LOOPBACK: '1',
      IMAGE_STUDIO_MASTER_KEY: 'phase4h-credit-rates-test-32byte!',
      DATA_DIR: path.join(tmpDir, 'data'),
      CONFIG_PATH: path.join(tmpDir, 'config.json'),
      AZURE_OPENAI_BASE_URL: `http://127.0.0.1:${upstreamPort}/openai/v1`,
      AZURE_OPENAI_API_KEY: 'sk-test-founder-pool-key',
      AZURE_OPENAI_IMAGE_MODEL: 'gpt-image-2.5-flare',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  t.after(() => child.kill('SIGTERM'))

  const baseUrl = await new Promise((resolve, reject) => {
    let buf = ''
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString()
      const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(buf)
      if (m) resolve(`http://127.0.0.1:${m[1]}`)
    })
    child.stderr.on('data', (chunk) => {
      buf += chunk.toString()
    })
    child.on('exit', (code) => reject(new Error(`Server exited early (${code}): ${buf}`)))
  })

  const sessInit = await (await fetch(`${baseUrl}/api/session`)).json()
  const sessionToken = sessInit.token

  async function api(pathname, { method = 'GET', cookie = '', body } = {}) {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: {
        Origin: baseUrl,
        'X-Image-Studio-Token': sessionToken,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const setCookie = res.headers.get('set-cookie') || ''
    const json = await res.json().catch(() => ({}))
    return { status: res.status, json, cookie: setCookie.split(';')[0] || cookie }
  }

  // 1. Bootstrap Platform Founder
  const founderBoot = await api('/api/auth/bootstrap-owner', {
    method: 'POST',
    body: { username: 'founder', password: 'FounderStrongPassword#2026', displayName: 'Founder' },
  })
  assert.equal(founderBoot.status, 200)
  const founderCookie = founderBoot.cookie

  // 2. Founder configures explicit per-model Credit pricing (`gpt-image-2.5-flare` = 6 算力点/张, `gpt-image-2.6` = 10 算力点/张) + wholesale cost ($0.028/张)
  const savePricing = await api('/api/finops/rates', {
    method: 'POST',
    cookie: founderCookie,
    body: {
      rateOverrides: { 'gpt-image-2.5-flare': 28_000 },
      creditRateOverrides: {
        'gpt-image-2.5-flare': 60_000, // 6 算力点 / 张
        'gpt-image-2.6': 100_000, // 10 算力点 / 张
      },
    },
  })
  assert.equal(savePricing.status, 200)
  assert.equal(savePricing.json.canViewUsd, true)
  assert.equal(savePricing.json.retailRates['gpt-image-2.5-flare'], 60_000)
  assert.equal(savePricing.json.retailRates['gpt-image-2.6'], 100_000)

  // 3. Sign up a customer (`alice@customer.test`) in Standalone iOS WebClip -> syncs installed device -> opens Safari -> sees `installedDevices: ['ios']`
  const otpReq = await api('/api/auth/otp/request', {
    method: 'POST',
    body: { contact: 'alice@customer.test', purpose: 'login' },
  })
  assert.equal(otpReq.status, 200)
  const aliceAuth = await api('/api/auth/otp/verify', {
    method: 'POST',
    body: { contact: 'alice@customer.test', code: otpReq.json.devSandboxCode },
  })
  assert.equal(aliceAuth.status, 200)
  const aliceCookie = aliceAuth.cookie

  const markInstalled = await api('/api/user/installed-device', {
    method: 'POST',
    cookie: aliceCookie,
    body: { os: 'ios' },
  })
  assert.equal(markInstalled.status, 200)
  assert.deepEqual(markInstalled.json.installedDevices, ['ios'])

  // Simulate opening Safari browser (isolated localStorage sandbox, server-synced account state)
  const safariStatus = await api('/api/auth/status', { cookie: aliceCookie })
  assert.deepEqual(safariStatus.json.installedDevices, ['ios'], 'Cross-sandbox Safari session immediately detects iOS Home-Screen app already installed!')
  assert.equal(safariStatus.json.canViewUsd, false)

  // 4. Verify non-Founder strictly receives Credits-only pricing & cannot view or edit wholesale USD rates
  const aliceRates = await api('/api/finops/rates', { cookie: aliceCookie })
  assert.equal(aliceRates.status, 200)
  assert.equal(aliceRates.json.canViewUsd, false)
  assert.equal(aliceRates.json.wholesaleRedacted, true)
  assert.equal(aliceRates.json.canEdit, false)
  assert.deepEqual(aliceRates.json.rateOverrides, {})
  assert.equal(aliceRates.json.effectiveRates['gpt-image-2.5-flare'], 60_000)
  assert.equal(formatCreditsFromMicros(aliceRates.json.effectiveRates['gpt-image-2.5-flare']), '6 算力点')

  const aliceConfig = await api('/api/config', { cookie: aliceCookie })
  assert.equal(aliceConfig.json.canViewUsd, false)

  const aliceEstimate = await api('/api/finops/estimate', {
    method: 'POST',
    cookie: aliceCookie,
    body: { requests: [{ model: 'gpt-image-2.5-flare', size: '1024x1024', quality: 'auto', count: 1 }] },
  })
  assert.equal(aliceEstimate.json.canViewUsd, false)
  assert.equal(aliceEstimate.json.totalMicros, 60_000)

  // 5. Alice generates 1 image -> charged EXACTLY 6 算力点 (`60_000 micros`) while Founder Cockpit records true wholesale cost & positive margin!
  const beforeSummary = await api('/api/finops/today', { cookie: aliceCookie })
  const startBalance = beforeSummary.json.workspaceBalanceMicros
  assert.equal(beforeSummary.json.canViewUsd, false)

  const genRes = await api('/api/images/generate', {
    method: 'POST',
    cookie: aliceCookie,
    body: { prompt: '极简陶瓷咖啡杯柔光摄影', size: '1024x1024', quality: 'auto', n: 1 },
  })
  assert.equal(genRes.status, 200)
  assert.equal(genRes.json.cost.micros, 60_000)
  assert.equal(genRes.json.cost.credits, 6)

  const afterSummary = await api('/api/finops/today', { cookie: aliceCookie })
  assert.equal(startBalance - afterSummary.json.workspaceBalanceMicros, 60_000, 'Customer wallet deducted exact configured 6 Credits!')

  const founderCockpit = await api('/api/admin/cockpit', { cookie: founderCookie })
  assert.equal(founderCockpit.status, 200)
  assert.equal(founderCockpit.json.pricingMatrix.creditRateOverrides['gpt-image-2.5-flare'], 60_000)
  assert.ok(founderCockpit.json.business.ledgerSummary.totalUpstreamCostMicros > 0, 'Founder ledger tracks true upstream wholesale cost')
  assert.ok(founderCockpit.json.business.ledgerSummary.totalUpstreamCostMicros < 60_000, 'Wholesale cost remains lower than 6-credit retail price')
})
