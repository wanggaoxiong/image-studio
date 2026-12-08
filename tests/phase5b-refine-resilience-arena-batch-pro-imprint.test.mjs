import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import {
  buildInSceneTextPrompt,
  IN_SCENE_FONT_STYLES,
  IN_SCENE_INK_COLORS,
  parseSmartImprintInput,
} from '../web/shared/layered-canvas.mjs'
import {
  buildPinSelectionCommands,
  rasterizeMaskCommands,
} from '../web/shared/mask-geometry.mjs'

const root = process.cwd()

test('Smart Imprint Command Parser accurately strips carrier/action phrasing (including exact user screenshot "陶罐是印biubiubox") while preserving pure literals', () => {
  // 1. Exact user screenshot case!
  const jarCase = parseSmartImprintInput('陶罐是印biubiubox')
  assert.equal(jarCase.targetText, 'biubiubox')
  assert.equal(jarCase.carrierHint, '陶罐')
  assert.equal(jarCase.wasParsedCommand, true)

  // 2. Quoted brand phrase with carrier
  const quotedCase = parseSmartImprintInput('请在磨砂香薰瓶身印上“SLOW LIVING”')
  assert.equal(quotedCase.targetText, 'SLOW LIVING')
  assert.match(quotedCase.carrierHint, /磨砂香薰瓶身/)
  assert.equal(quotedCase.wasParsedCommand, true)

  // 3. Replacement phrasing
  const replaceCase = parseSmartImprintInput('把瓶子上的旧字改成 AURORA 2026')
  assert.equal(replaceCase.targetText, 'AURORA 2026')
  assert.equal(replaceCase.wasParsedCommand, true)

  // 4. Pure literal text remains untouched
  const literalCase = parseSmartImprintInput('SLOW LIVING')
  assert.equal(literalCase.targetText, 'SLOW LIVING')
  assert.equal(literalCase.carrierHint, '')
  assert.equal(literalCase.wasParsedCommand, false)

  // 5. Pro prompt compiler includes clean-plate old-text removal, font style, ink color, and exact spelling lock
  assert.ok(IN_SCENE_FONT_STYLES.length >= 5)
  assert.ok(IN_SCENE_INK_COLORS.length >= 5)
  const compiled = buildInSceneTextPrompt({
    targetText: '陶罐是印biubiubox',
    materialId: 'silkscreen',
    fontStyleId: 'serif_luxury',
    inkColorId: 'champagne_gold',
    replaceExisting: true,
    mode: 'imprint',
  })
  assert.match(compiled, /"biubiubox"/)
  assert.ok(!compiled.includes('"陶罐是印biubiubox"'), 'Must NEVER imprint the carrier/command prefix onto the object!')
  assert.match(compiled, /无痕净底除旧字/)
  assert.match(compiled, /Luxury Editorial/)
  assert.match(compiled, /Champagne Metallic Gold/)
})

test('Pin-to-Horizontal-Band Mask Expansion & 1:1 Resolution Alignment prevent tiny spot clipping and non-1024 edit rejections', () => {
  // Simulate exact user screenshot pins: @1 (0.359, 0.642) & @2 (0.371, 0.582) for 9-letter "biubiubox"
  const pins = [
    { id: 'p1', x: 0.359, y: 0.642, radiusNorm: 0.06 },
    { id: 'p2', x: 0.371, y: 0.582, radiusNorm: 0.06 },
  ]
  const imprintCmds = buildPinSelectionCommands(pins, { hasManualStrokes: false, imprintTextLength: 9 })
  assert.equal(imprintCmds.length, 1)
  assert.equal(imprintCmds[0].type, 'rect')
  assert.ok(imprintCmds[0].w >= 0.40, `Expected wide horizontal label band (>=0.40), got ${imprintCmds[0].w}`)

  // Rasterize at exact 1536x1024 without any 1280px downscaling
  const { alpha, hasSelection } = rasterizeMaskCommands(1536, 1024, imprintCmds, { expandPx: 4, featherPx: 12 })
  assert.equal(hasSelection, true)
  assert.equal(alpha.length, 1536 * 1024)
})

test('Static Gates: 1:1 mask dimensions, Arena full-batch history sync, and Lean Blob Pointer deduplication', async () => {
  const [maskCanvasSrc, arenaSrc, appSrc, workspaceSrc, providerSrc] = await Promise.all([
    readFile(path.join(root, 'web/src/components/workflow/StudioMaskCanvas.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/workflow/CompareArenaModal.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/App.jsx'), 'utf8'),
    readFile(path.join(root, 'web/src/components/ProjectWorkspace.jsx'), 'utf8'),
    readFile(path.join(root, 'desktop/providers/index.mjs'), 'utf8'),
  ])

  // 1. StudioMaskCanvas synthesizes PNG masks at 1:1 targetWidth x targetHeight (no 1280 downscale!)
  assert.ok(!maskCanvasSrc.includes('1280 / Math.max(targetWidth'))
  assert.match(maskCanvasSrc, /refine-inline-error/)
  assert.match(maskCanvasSrc, /imprint-pro-strip/)

  // 2. CompareArenaModal syncs full candidate batch into history immediately on completion & score/star changes
  assert.match(arenaSrc, /onSyncArenaBatch/)
  assert.match(appSrc, /const handleSyncArenaBatch = async/)
  assert.match(appSrc, /arena-stage-switcher/)

  // 3. ProjectWorkspace deflates already-uploaded images to compact `blob://` pointers on save
  assert.match(workspaceSrc, /deflateKnownServerBlobs/)
  assert.match(providerSrc, /const maxRetries = runtimeConfig\.capabilityModel === 'gpt-image-2' \? 2 : 1/)
})

test('End-to-End Web Project Blob-Pointer Deduplication & Tenant Isolation Guard', async (t) => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'studio-5b-blob-'))
  t.after(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  const child = spawn(process.execPath, ['desktop/server.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      STUDIO_MODE: 'saas',
      STUDIO_OTP_DEV_SANDBOX: '1',
      ALLOW_HTTP_LOOPBACK: '1',
      IMAGE_STUDIO_MASTER_KEY: 'phase5b-blob-dedup-master-key32!',
      DATA_DIR: path.join(tmpDir, 'data'),
      CONFIG_PATH: path.join(tmpDir, 'config.json'),
      AZURE_OPENAI_BASE_URL: 'http://127.0.0.1:9/openai/v1',
      AZURE_OPENAI_API_KEY: 'sk-test-key',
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
    child.on('exit', (code) => reject(new Error(`Exited (${code}): ${buf}`)))
  })

  const sess = await (await fetch(`${baseUrl}/api/session`)).json()
  async function api(pathname, { method = 'GET', cookie = '', body } = {}) {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: {
        Origin: baseUrl,
        'X-Image-Studio-Token': sess.token,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const setCookie = res.headers.get('set-cookie') || ''
    const json = await res.json().catch(() => ({}))
    return { status: res.status, json, cookie: setCookie.split(';')[0] || cookie }
  }

  // Sign up Alice & Eve in isolated workspaces
  const otpA = await api('/api/auth/otp/request', { method: 'POST', body: { contact: 'alice@test.io' } })
  const alice = await api('/api/auth/otp/verify', { method: 'POST', body: { contact: 'alice@test.io', code: otpA.json.devSandboxCode } })
  const otpE = await api('/api/auth/otp/request', { method: 'POST', body: { contact: 'eve@test.io' } })
  const eve = await api('/api/auth/otp/verify', { method: 'POST', body: { contact: 'eve@test.io', code: otpE.json.devSandboxCode } })

  const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

  // 1. Alice saves project with Base64 PNG -> server externalizes to `blob://<alice_ws>/<sha256>.png` and returns `blobPointers`
  const save1 = await api('/api/web-projects', {
    method: 'POST',
    cookie: alice.cookie,
    body: {
      id: 'proj-alice-1',
      name: 'Ceramic Jar Imprint',
      revision: 0,
      workspace: {
        schemaVersion: 1,
        history: [{ id: 'h1', afterUrl: samplePng }],
      },
    },
  })
  assert.equal(save1.status, 200)
  assert.equal(save1.json.blobPointers.length, 1)
  const aliceBlobUri = save1.json.blobPointers[0].blobUri
  assert.ok(aliceBlobUri.startsWith('blob://'))

  // 2. Subsequent save sends compact `blob://` pointer instead of re-uploading multi-MB Base64 -> succeeds & hydrates back to full dataUrl!
  const save2 = await api('/api/web-projects', {
    method: 'POST',
    cookie: alice.cookie,
    body: {
      id: 'proj-alice-1',
      name: 'Ceramic Jar Imprint',
      revision: save1.json.revision,
      workspace: {
        schemaVersion: 1,
        prompt: '陶罐是印biubiubox',
        history: [{ id: 'h1', afterUrl: aliceBlobUri }],
      },
    },
  })
  assert.equal(save2.status, 200)

  const loaded = await api('/api/web-projects/proj-alice-1', { cookie: alice.cookie })
  assert.equal(loaded.status, 200)
  assert.equal(loaded.json.workspace.history[0].afterUrl, samplePng)
  assert.equal(loaded.json.blobPointers[0].blobUri, aliceBlobUri)

  // 3. AppSec Tenant Isolation: Eve CANNOT reference Alice's `blob://<alice_ws>/...` pointer in Eve's project!
  const eveSpoof = await api('/api/web-projects', {
    method: 'POST',
    cookie: eve.cookie,
    body: {
      id: 'proj-eve-steal',
      name: 'Spoof Attempt',
      revision: 0,
      workspace: {
        schemaVersion: 1,
        history: [{ id: 'h_steal', afterUrl: aliceBlobUri }],
      },
    },
  })
  assert.equal(eveSpoof.status, 403)
})
