import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, mkdir, writeFile, utimes, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {
  createMaskStack,
  pushMaskCommand,
  undoMaskCommand,
  redoMaskCommand,
  invertMaskStack,
  clearMaskStack,
  rasterizeMaskCommands,
  buildMaskRgbaBuffers,
  blendPixelLockRgba,
} from '../web/shared/mask-geometry.mjs'
import {
  compileLayeredSceneSpec,
  buildCleanPlateErasePrompt,
  renderLayersToSvg,
} from '../web/shared/layered-canvas.mjs'
import {
  buildVersionLineageTrees,
  toggleEntryStarred,
  archiveIntermediateVersions,
  splitClearableHistory,
} from '../web/shared/version-lifecycle.mjs'
import {
  estimateTaskCost,
  reconcileUsageCost,
} from '../web/shared/finops-estimator.mjs'
import {
  generateBrandLogoCandidates,
  encodePngBuffersToIco,
  sanitizeCustomBrandSvg,
  deriveBrandAccentCssVars,
  renderDefaultStudioMarkSvg,
} from '../web/shared/brand-logo.mjs'
import { renderQrCodeSvg } from '../web/shared/qr-svg.mjs'
import { renderStudioIconPngBuffer } from '../desktop/lib/png-icon.mjs'
import {
  sealSecret,
  openSecret,
  maskSecret,
  isEncryptedEnvelope,
} from '../desktop/lib/secret-vault.mjs'
import {
  scanOrphanAssets,
  sweepOrphanAssets,
} from '../desktop/lib/asset-gc.mjs'
import {
  executeProviderGenerate,
  probeProviderConnection,
} from '../desktop/providers/index.mjs'

test('mask-geometry: brush, rect, lasso, invert, undo/redo, feather/expand, and pixel-lock preserve non-masked pixels', () => {
  let stack = createMaskStack({ featherPx: 0, expandPx: 0, fusionMode: 'pixel-lock' })
  stack = pushMaskCommand(stack, { type: 'rect', mode: 'add', x: 0.25, y: 0.25, w: 0.5, h: 0.5 })
  const baseMask = rasterizeMaskCommands(40, 40, stack.commands, { featherPx: 0, expandPx: 0 })
  assert.equal(baseMask.hasSelection, true)
  assert.equal(baseMask.alpha[20 * 40 + 20], 255)
  assert.equal(baseMask.alpha[2 * 40 + 2], 0)

  // Undo & Redo
  const undone = undoMaskCommand(stack)
  assert.equal(undone.commands.length, 0)
  assert.equal(undone.redoStack.length, 1)
  const redone = redoMaskCommand(undone)
  assert.equal(redone.commands.length, 1)

  // Invert flips selection, and consecutive invert cancels out cleanly
  const inverted = invertMaskStack(redone)
  const invMask = rasterizeMaskCommands(40, 40, inverted.commands, { featherPx: 0, expandPx: 0 })
  assert.equal(invMask.alpha[20 * 40 + 20], 0)
  assert.equal(invMask.alpha[2 * 40 + 2], 255)
  const doubleInverted = invertMaskStack(inverted)
  assert.equal(doubleInverted.commands.length, 1)

  // Lasso + Clear
  const withLasso = pushMaskCommand(createMaskStack(), {
    type: 'lasso',
    mode: 'add',
    points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.5, y: 0.9 }],
  })
  assert.equal(rasterizeMaskCommands(30, 30, withLasso.commands).hasSelection, true)
  const cleared = clearMaskStack(withLasso)
  assert.equal(rasterizeMaskCommands(30, 30, cleared.commands).hasSelection, false)

  // Morphological expand & feather transition
  const expanded = rasterizeMaskCommands(40, 40, stack.commands, { expandPx: 3, featherPx: 2 })
  assert.ok(expanded.selectedRatio > baseMask.selectedRatio)

  // API Mask RGBA (transparent hole where selected) & Pixel-Lock Compositor
  const { apiMaskRgba } = buildMaskRgbaBuffers(baseMask.alpha, 40, 40, 'tint')
  assert.equal(apiMaskRgba[(20 * 40 + 20) * 4 + 3], 0) // Editable hole is alpha 0
  assert.equal(apiMaskRgba[(2 * 40 + 2) * 4 + 3], 255) // Locked area is opaque

  const orig = new Uint8ClampedArray(40 * 40 * 4).fill(42)
  const refined = new Uint8ClampedArray(40 * 40 * 4).fill(210)
  const locked = blendPixelLockRgba(orig, refined, baseMask.alpha)
  assert.equal(locked[(2 * 40 + 2) * 4], 42) // Unmasked pixel 100% untouched!
  assert.equal(locked[(20 * 40 + 20) * 4], 210) // Masked center uses refined pixel!
})

test('layered-canvas & version-lifecycle: negative-space poster layers, XSS safety, and starred protection', () => {
  const spec = compileLayeredSceneSpec({
    prompt: '无线降噪耳机新品上市 "静享纯粹原音"',
    size: '1024x1536',
    industryScene: 'ecommerce',
    brandName: 'AURORA',
    placement: 'top',
  })
  assert.match(spec.cleanBackgroundPrompt, /严禁生成任何文字/)
  assert.ok(spec.layers.length >= 2)
  const svg = renderLayersToSvg([
    ...spec.layers,
    { id: 'xss', type: 'heading', text: '<script>alert(1)</script>', x: 0.5, y: 0.5, fontSize: 32, visible: true },
  ], 1024, 1536)
  assert.ok(!svg.includes('<script>'))
  assert.ok(svg.includes('&lt;script&gt;'))
  assert.match(buildCleanPlateErasePrompt('补全木纹背景'), /Clean Plate Inpaint/)

  // 4-state DAG lifecycle: root -> mid -> leaf
  const history = [
    { id: 'v3', parentResultId: 'v2', filename: 'final.png', createdAt: '2026-12-06T10:03:00Z' },
    { id: 'v2', parentResultId: 'v1', filename: 'mid.png', createdAt: '2026-12-06T10:02:00Z' },
    { id: 'v1', parentResultId: '', filename: 'root.png', createdAt: '2026-12-06T10:01:00Z' },
  ]
  const trees = buildVersionLineageTrees(history)
  assert.equal(trees.length, 1)
  assert.equal(trees[0].maxDepth, 3)

  const starredHistory = toggleEntryStarred(history, 'v3')
  const { entries: archived, archivedCount } = archiveIntermediateVersions(starredHistory)
  assert.equal(archivedCount, 2)
  assert.equal(archived.find((x) => x.id === 'v2').lifecycleState, 'archived')
  assert.equal(archived.find((x) => x.id === 'v3').lifecycleState, 'starred')

  const { starredKeep, movedToTrash } = splitClearableHistory(archived)
  assert.equal(starredKeep.length, 1)
  assert.equal(starredKeep[0].id, 'v3')
  assert.equal(movedToTrash.length, 2)
})

test('FinOps estimator enforces Maximum single-request peak gate and distinguishes verified_usage vs declared_estimate', () => {
  // 3 cheap calls + 1 expensive 4K max burst: average is modest, but Maximum single-call peak must trigger gate!
  const est = estimateTaskCost({
    requests: [
      { model: 'gpt-image-2.5-flare', size: '1024x1024', quality: 'low', count: 1 },
      { model: 'gpt-image-2.5-flare', size: '1024x1024', quality: 'low', count: 1 },
      { model: 'gpt-image-2.6', size: '4096x4096', quality: 'max', count: 2 },
    ],
    singlePeakWarnMicros: 300_000,
    dailySpentMicros: 850_000,
    dailyBudgetMicros: 1_000_000,
  })
  assert.equal(est.requiresPeakApproval, true)
  assert.ok(est.singlePeakMicros >= 800_000)
  assert.equal(est.dailyHardBlocked, true)
  assert.equal(est.costSource, 'declared_estimate')

  const verified = reconcileUsageCost({
    model: 'gpt-image-2.6',
    upstreamUsage: { input_tokens: 400, output_tokens: 4096, total_tokens: 4496 },
  })
  assert.equal(verified.costSource, 'verified_usage')
  assert.ok(verified.settledMicros > 0)

  const fallback = reconcileUsageCost({
    model: 'mai-image-1',
    size: '1024x1024',
    quality: 'high',
    count: 2,
    upstreamUsage: null,
  })
  assert.equal(fallback.costSource, 'declared_estimate')
  assert.ok(fallback.settledMicros > 0)

  // Custom Rate Card override takes precedence when upstream usage is absent
  const customRateSettled = reconcileUsageCost({
    model: 'gpt-image-2.5-flare',
    size: '1024x1024',
    quality: 'auto',
    count: 1,
    upstreamUsage: null,
    rateOverrides: { 'gpt-image-2.5-flare': 15_000 },
  })
  assert.equal(customRateSettled.settledMicros, 15_000)
})

test('Brand Logo SVG Studio & ICO encoder + AES-256-GCM Secret Vault + Orphan Asset GC protection window', async () => {
  // 1. Brand Logo Studio & ICO binary format
  const logos = generateBrandLogoCandidates({ brandName: 'Image Studio <X>', showMonogram: true })
  assert.equal(logos.length, 6)
  assert.ok(logos.every((item) => item.svg.startsWith('<svg') && !item.svg.includes('<X>')))
  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ico = encodePngBuffersToIco([{ size: 32, bytes: fakePng }, { size: 256, bytes: fakePng }])
  assert.equal(ico[0], 0)
  assert.equal(ico[2], 1) // ICONDIR type = 1
  assert.equal(ico[4], 2) // 2 entries
  assert.equal(ico[6], 32)
  assert.equal(ico[6 + 16], 0) // 256 encoded as 0 in ICO spec

  // Custom enterprise SVG upload sanitizer & dark-mode brand contrast lift
  const dirtySvg = '<svg viewBox="0 0 64 64" onload="alert(1)"><script>evil()</script><foreignObject><div>bad</div></foreignObject><a href="javascript:alert(2)"><circle cx="32" cy="32" r="20"/></a></svg>'
  const cleanSvg = sanitizeCustomBrandSvg(dirtySvg)
  assert.ok(!cleanSvg.includes('<script'))
  assert.ok(!cleanSvg.includes('onload'))
  assert.ok(!cleanSvg.includes('javascript:'))
  assert.ok(!cleanSvg.includes('foreignObject'))
  assert.ok(cleanSvg.includes('<circle'))
  assert.match(renderDefaultStudioMarkSvg('#4B7BF5', 'light'), /#EEF3FC/)
  assert.match(renderDefaultStudioMarkSvg('#4B7BF5', 'dark'), /#1E222D/)
  const liftedDark = deriveBrandAccentCssVars('#18181B', 'dark')
  assert.equal(liftedDark['--brand-accent'], '#5E8BFF')

  // Dynamic PNG App Icon synthesizer & ISO-18004 QR Code SVG generator
  const synthesizedPng = renderStudioIconPngBuffer(192, '#D46B3E')
  assert.deepEqual([...synthesizedPng.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  assert.equal(synthesizedPng.readUInt32BE(16), 192)
  assert.equal(synthesizedPng.readUInt32BE(20), 192)
  const qrSvg = renderQrCodeSvg('http://192.168.1.88:8798')
  assert.match(qrSvg, /^<svg[\s\S]*<path d="M/)

  // 2. AES-256-GCM Secret Envelope Vault
  const masterKey = 'unit-test-master-secret-32-bytes!!'
  const rawApiKey = 'sk-proj-super-secret-token-987654'
  const sealed = sealSecret(rawApiKey, { masterKey })
  assert.equal(isEncryptedEnvelope(sealed), true)
  assert.ok(!sealed.includes(rawApiKey))
  assert.equal(maskSecret(sealed), '') // Encrypted envelope never leaks into masked UI!
  assert.equal(openSecret(sealed, { masterKey }), rawApiKey)
  // Legacy plaintext transparent read
  assert.equal(openSecret('legacy-plain-key', { masterKey }), 'legacy-plain-key')
  // Tampered authTag must fail closed
  assert.throws(() => openSecret(`${sealed.slice(0, -4)}AAAA`, { masterKey }))

  // 3. Orphan Asset GC with Age Protection Window
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'image-studio-gc-test-'))
  const projId = crypto.randomUUID()
  const projDir = path.join(tmpDir, 'projects', projId)
  const assetsDir = path.join(projDir, 'assets')
  await mkdir(assetsDir, { recursive: true })

  const keepHash = 'a'.repeat(64)
  const recentOrphanHash = 'b'.repeat(64)
  const oldOrphanHash = 'c'.repeat(64)

  await writeFile(path.join(projDir, 'project.json'), JSON.stringify({
    hero: { __imageNewAsset: keepHash },
  }))
  await writeFile(path.join(assetsDir, keepHash), 'referenced-bytes')
  await writeFile(path.join(assetsDir, recentOrphanHash), 'fresh-in-flight-bytes')
  const oldPath = path.join(assetsDir, oldOrphanHash)
  await writeFile(oldPath, 'aged-orphan-bytes')
  const twoHoursAgo = new Date(Date.now() - 2 * 3600_000)
  await utimes(oldPath, twoHoursAgo, twoHoursAgo)
  if (process.platform !== 'win32') {
    await symlink(oldPath, path.join(assetsDir, 'd'.repeat(64)))
  }

  const scan = await scanOrphanAssets(tmpDir, { minAgeMs: 3600_000 })
  assert.equal(scan.protectedRecentCount, 1)
  assert.equal(scan.orphanCount, 1)
  assert.equal(scan.orphans[0].sha256, oldOrphanHash)

  const swept = await sweepOrphanAssets(tmpDir, { minAgeMs: 3600_000 })
  assert.equal(swept.deletedCount, 1)
  const rescan = await scanOrphanAssets(tmpDir, { minAgeMs: 3600_000 })
  assert.equal(rescan.orphanCount, 0)
})

test('Multi-model Provider Adapters: GPT-Image 2.6 extraParams, MAI Image, FLUX 202 async polling, and anti-fake-200 probe', async (t) => {
  let fluxPolls = 0
  let capturedBodies = []
  let probeMode = 'valid'

  const upstream = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const url = new URL(req.url, `http://${req.headers.host}`)

    if (url.pathname.endsWith('/models')) {
      if (probeMode === 'fake-html-200') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end('<html><body>SSO Login Gateway</body></html>')
        return
      }
      if (probeMode === 'fake-json-error-200') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'Invalid subscription key' } }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'gpt-image-2.6' }, { id: 'flux-1.1-pro' }] }))
      return
    }

    if (url.pathname.includes('/flux-1.1-pro')) {
      res.writeHead(202, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        id: 'flux-task-1',
        polling_url: `http://${req.headers.host}/flux-poll?id=flux-task-1`,
      }))
      return
    }

    if (url.pathname === '/flux-poll') {
      fluxPolls += 1
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (fluxPolls < 2) {
        res.end(JSON.stringify({ status: 'Pending' }))
      } else {
        res.end(JSON.stringify({
          status: 'Ready',
          result: { sample: 'data:image/png;base64,Zmx1eC1pbWFnZQ==' },
          usage: { cost_usd: 0.04 },
        }))
      }
      return
    }

    capturedBodies.push({ pathname: url.pathname, headers: req.headers, body: JSON.parse(raw || '{}') })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      data: [{ b64_json: 'Z2VuZXJhdGVk', revised_prompt: 'ok' }],
      usage: { input_tokens: 120, output_tokens: 2048, total_tokens: 2168 },
    }))
  })

  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  t.after(() => new Promise((resolve) => upstream.close(resolve)))
  const baseUrl = `http://127.0.0.1:${upstream.address().port}/v1`
  const allowOpts = { allowHttpLoopback: true, pollIntervalMs: 30, maxPollMs: 3000 }

  // 1. GPT-Image 2.6 with extraParams passthrough (reserved keys stripped)
  const gptRes = await executeProviderGenerate({
    provider: 'openai',
    baseUrl,
    apiKey: 'sk-test-1234',
    model: 'gpt-image-2.6',
    capabilityModel: 'gpt-image-2.6',
    extraParams: { moderation: 'low', apiKey: 'must-not-leak' },
  }, { prompt: ' Minimal studio lamp ', size: '1024x1024', quality: 'high', n: 1 }, allowOpts)
  assert.equal(gptRes.images.length, 1)
  assert.equal(capturedBodies[0].body.moderation, 'low')
  assert.equal(capturedBodies[0].body.apiKey, undefined)

  // 2. Microsoft MAI Image adapter
  const maiRes = await executeProviderGenerate({
    provider: 'mai-image',
    baseUrl,
    apiKey: 'mai-key-5678',
    model: 'mai-image-1',
    capabilityModel: 'mai-image-1',
  }, { prompt: 'Architectural render', size: '1024x1024', quality: 'high', n: 1 }, allowOpts)
  assert.equal(maiRes.images.length, 1)

  // 3. Black Forest Labs FLUX HTTP 202 async polling
  const fluxRes = await executeProviderGenerate({
    provider: 'bfl-flux',
    baseUrl,
    apiKey: 'bfl-key-9999',
    model: 'flux-1.1-pro',
    capabilityModel: 'flux-1.1-pro',
  }, { prompt: 'Editorial portrait', size: '1024x1024', quality: 'high' }, allowOpts)
  assert.ok(fluxPolls >= 2)
  assert.equal(fluxRes.images[0].dataUrl, 'data:image/png;base64,Zmx1eC1pbWFnZQ==')

  // 4. Anti-Fake-200 Connection Probe
  probeMode = 'fake-html-200'
  await assert.rejects(() => probeProviderConnection({ provider: 'openai', baseUrl, apiKey: 'sk-1', model: 'gpt-image-2.6' }, allowOpts))

  probeMode = 'fake-json-error-200'
  await assert.rejects(() => probeProviderConnection({ provider: 'openai', baseUrl, apiKey: 'sk-1', model: 'gpt-image-2.6' }, allowOpts))

  probeMode = 'valid'
  const validProbe = await probeProviderConnection({ provider: 'openai', baseUrl, apiKey: 'sk-1', model: 'gpt-image-2.6' }, allowOpts)
  assert.equal(validProbe.ok, true)
})
