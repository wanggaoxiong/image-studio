import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import {
  analyzeNegativeSpaceZones,
  buildInSceneTextPrompt,
  compileLayeredSceneSpec,
  drawLayersOnCanvas2d,
  evaluateInSceneTextGuardrail,
  IN_SCENE_TEXT_MATERIALS,
  LAYER_FONT_PRESETS,
  renderLayersToSvg,
} from '../web/shared/layered-canvas.mjs'

const root = process.cwd()

test('Typography Engine Mode A: $0 negative-space WCAG contrast analyzer + multiline/vertical/rotated/tracked SVG & Canvas 1:1 renderer', () => {
  assert.ok(LAYER_FONT_PRESETS.length >= 6)

  // 1. Synthetic 48x48 RGBA image: Left side calm dark (#181818), Right/Top/Bottom noisy checkerboard
  const w = 48
  const h = 48
  const darkLeftPixels = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      if (x < 20) {
        darkLeftPixels[i] = 24
        darkLeftPixels[i + 1] = 26
        darkLeftPixels[i + 2] = 30
        darkLeftPixels[i + 3] = 255
      } else {
        const checker = ((x + y) % 2 === 0) ? 245 : 20
        darkLeftPixels[i] = checker
        darkLeftPixels[i + 1] = checker
        darkLeftPixels[i + 2] = checker
        darkLeftPixels[i + 3] = 255
      }
    }
  }
  const leftResult = analyzeNegativeSpaceZones(darkLeftPixels, w, h)
  assert.equal(leftResult.placement, 'left')
  assert.equal(leftResult.isDarkBg, true)
  assert.equal(leftResult.palette.headingColor, '#F8FAFC')

  // 2. Synthetic 48x48 RGBA image: Top band calm bright (#F5F5F4), lower 2/3 busy dark subject
  const brightTopPixels = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      if (y < 18) {
        brightTopPixels[i] = 245
        brightTopPixels[i + 1] = 245
        brightTopPixels[i + 2] = 242
        brightTopPixels[i + 3] = 255
      } else {
        const checker = ((x * 3 + y) % 2 === 0) ? 220 : 15
        brightTopPixels[i] = checker
        brightTopPixels[i + 1] = checker
        brightTopPixels[i + 2] = checker
        brightTopPixels[i + 3] = 255
      }
    }
  }
  const topResult = analyzeNegativeSpaceZones(brightTopPixels, w, h)
  assert.equal(topResult.placement, 'top')
  assert.equal(topResult.isDarkBg, false)
  assert.equal(topResult.palette.headingColor, '#18181B')

  // 3. Compile unquoted natural-language copy + render rich designer typography to SVG & mock Canvas2D
  const spec = compileLayeredSceneSpec({
    prompt: '桂花乌龙冷萃新茶上市，秋日清爽回甘，0糖0脂轻负担',
    size: '1024x1536',
    brandName: 'TEA LAB',
    placement: topResult.placement,
    contrastPalette: topResult.palette,
  })
  assert.equal(spec.layers[1].textAlign, 'center')
  assert.equal(spec.layers[1].color, '#18181B')

  const customLayers = [
    {
      id: 'v_poem',
      type: 'heading',
      fontId: 'serif',
      text: '秋山晚翠\n桂子飘香',
      x: 0.82,
      y: 0.16,
      fontSize: 44,
      fontWeight: 600,
      textAlign: 'center',
      letterSpacing: 4,
      lineHeight: 1.45,
      writingMode: 'vertical',
      rotation: -8,
      opacity: 0.88,
      color: '#F8FAFC',
      strokeColor: '#0F172A',
      visible: true,
    },
  ]
  const svg = renderLayersToSvg(customLayers, 1024, 1536)
  assert.match(svg, /writing-mode="tb"/)
  assert.match(svg, /rotate\(-8\.0\)/)
  assert.match(svg, /opacity="0\.88"/)
  assert.match(svg, /letter-spacing="4"/)

  // Verify Canvas2D 1:1 renderer executes all branches without throwing
  const drawnOps = []
  const mockCtx = {
    save() { drawnOps.push('save') },
    restore() { drawnOps.push('restore') },
    translate(x, y) { drawnOps.push(['translate', x, y]) },
    rotate(r) { drawnOps.push(['rotate', r]) },
    beginPath() {},
    roundRect() { drawnOps.push('roundRect') },
    fill() { drawnOps.push('fill') },
    measureText(str) { return { width: str.length * 24 } },
    strokeText(t) { drawnOps.push(['stroke', t]) },
    fillText(t) { drawnOps.push(['fillText', t]) },
  }
  drawLayersOnCanvas2d(mockCtx, [...spec.layers, ...customLayers], 1024, 1536)
  assert.ok(drawnOps.some((op) => Array.isArray(op) && op[0] === 'fillText'))
  assert.ok(drawnOps.includes('roundRect'))
})

test('Typography Engine Mode B: AI In-Scene Material Text presets, prompt compiler, and CJK length guardrail', () => {
  assert.equal(IN_SCENE_TEXT_MATERIALS.length, 6)

  const shortGuard = evaluateInSceneTextGuardrail('SLOW LIVING')
  assert.equal(shortGuard.level, 'ok')
  assert.equal(shortGuard.suggestOverlay, false)

  const shortCjk = evaluateInSceneTextGuardrail('桂花乌龙')
  assert.equal(shortCjk.level, 'ok')

  const longPromoCjk = evaluateInSceneTextGuardrail('双十二年终盛典全场满三百减五十限时包邮抢购')
  assert.equal(longPromoCjk.level, 'warn')
  assert.equal(longPromoCjk.suggestOverlay, true)
  assert.match(longPromoCjk.message, /悬浮排版字/)

  const genPrompt = buildInSceneTextPrompt({
    basePrompt: '磨砂陶瓷香薰瓶置于洞石台面',
    targetText: 'SLOW LIVING',
    materialId: 'silkscreen',
    mode: 'generate',
  })
  assert.match(genPrompt, /"SLOW LIVING"/)
  assert.match(genPrompt, /丝网印刷/)

  const imprintPrompt = buildInSceneTextPrompt({
    targetText: 'AURORA 2026',
    materialId: 'gold_foil',
    mode: 'imprint',
    placementHint: '印在礼盒正中央偏上',
  })
  assert.match(imprintPrompt, /"AURORA 2026"/)
  assert.match(imprintPrompt, /Gold Foil/)
  assert.match(imprintPrompt, /100% 原样不动/)
})

test('Static Gates: Service Worker PURGE_AND_ACTIVATE + Foreground Wake OTA Sync + Dual-Mode Typography UI', async () => {
  const [swSrc, wsSrc, overlaySrc, maskSrc, appSrc, mobileSrc] = await Promise.all([
    readFile(path.join(root, 'web/public/sw.js'), 'utf8'),
    readFile(path.join(root, 'web/src/components/ProjectWorkspace.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/LayeredPosterOverlay.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/StudioMaskCanvas.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/App.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/MobileLiteStudio.jsx'), 'utf8'),
  ])

  assert.match(swSrc, /PURGE_AND_ACTIVATE/)
  assert.match(wsSrc, /\/api\/system\/pulse/)
  assert.match(wsSrc, /visibilitychange/)
  assert.match(wsSrc, /studio:rates-updated/)
  assert.match(wsSrc, /ota-update-pill/)

  assert.match(overlaySrc, /handleSmartAutoLayout/)
  assert.match(overlaySrc, /drawLayersOnCanvas2d/)
  assert.match(maskSrc, /imprint_text/)
  assert.match(appSrc, /AI 材质印字/)
  assert.match(mobileSrc, /加字排版/)
})

test('End-to-End OTA Pulse & Rate-Hike Guard: /api/system/pulse tracks buildId & ratesRevision, and blocks stale-price overcharge with 409 RATES_UPDATED', async (t) => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'studio-5a-ota-'))
  t.after(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }],
      usage: { input_tokens: 80, output_tokens: 400, total_tokens: 480 },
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
      BUILD_INFO_PATH: path.join(tmpDir, 'no-existing-build-info.json'),
      STUDIO_OTP_DEV_SANDBOX: '1',
      ALLOW_HTTP_LOOPBACK: '1',
      IMAGE_STUDIO_MASTER_KEY: 'phase5a-ota-pulse-master-key-32b!',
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
    child.on('exit', (code) => reject(new Error(`Server exited (${code}): ${buf}`)))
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

  // 1. Bootstrap Founder & sign up customer
  const founder = await api('/api/auth/bootstrap-owner', {
    method: 'POST',
    body: { username: 'founder', password: 'FounderStrongPassword#2026', displayName: 'Founder' },
  })
  assert.equal(founder.status, 200)

  const otpReq = await api('/api/auth/otp/request', {
    method: 'POST',
    body: { contact: 'bob@customer.test', purpose: 'login' },
  })
  const bob = await api('/api/auth/otp/verify', {
    method: 'POST',
    body: { contact: 'bob@customer.test', code: otpReq.json.devSandboxCode },
  })
  assert.equal(bob.status, 200)

  // 2. Bob reads initial `/api/system/pulse` (`ratesRevision = 1`, price = 4.375 -> 43,750 micros)
  const pulse1 = await api('/api/system/pulse', { cookie: bob.cookie })
  assert.equal(pulse1.status, 200)
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
  assert.ok(pulse1.json.appBuildId.includes(pkg.version))
  const rev1 = pulse1.json.ratesRevision
  assert.equal(rev1, 1)

  // 3. Founder updates `gpt-image-2.5-flare` retail price to 8 Credits (`80_000` micros) in `/ops`
  const updateRates = await api('/api/finops/rates', {
    method: 'POST',
    cookie: founder.cookie,
    body: { creditRateOverrides: { 'gpt-image-2.5-flare': 80_000 } },
  })
  assert.equal(updateRates.status, 200)
  assert.ok(updateRates.json.ratesRevision > rev1)

  // 4. Bob's backgrounded app wakes up -> `/api/system/pulse` immediately reports incremented `ratesRevision`!
  const pulse2 = await api('/api/system/pulse', { cookie: bob.cookie })
  assert.equal(pulse2.json.ratesRevision, updateRates.json.ratesRevision)

  // 5. If Bob somehow submits with stale `expectedRatesRevision: rev1` and `expectedMaxTotalMicros: 50_000`, server protects Bob with 409 `RATES_UPDATED`!
  const staleGen = await api('/api/images/generate', {
    method: 'POST',
    cookie: bob.cookie,
    body: {
      prompt: '陶瓷香薰瓶丝印 "SLOW LIVING"',
      size: '1024x1024',
      quality: 'auto',
      n: 1,
      expectedRatesRevision: rev1,
      expectedMaxTotalMicros: 50_000,
    },
  })
  assert.equal(staleGen.status, 409)
  assert.equal(staleGen.json.latestReservedMicros === undefined, true) // sendJson error payload check
  assert.match(staleGen.json.error, /单价.*更新/)

  // 6. Resubmitting with synced `expectedRatesRevision: pulse2.json.ratesRevision` succeeds and deducts 8 Credits!
  const freshGen = await api('/api/images/generate', {
    method: 'POST',
    cookie: bob.cookie,
    body: {
      prompt: '陶瓷香薰瓶丝印 "SLOW LIVING"',
      size: '1024x1024',
      quality: 'auto',
      n: 1,
      expectedRatesRevision: pulse2.json.ratesRevision,
      expectedMaxTotalMicros: 80_000,
    },
  })
  assert.equal(freshGen.status, 200)
  assert.equal(freshGen.json.cost.credits, 8)
})
