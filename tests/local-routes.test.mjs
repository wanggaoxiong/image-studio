import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
import { createLocalModels } from '../desktop/providers/local.mjs'

test('BYOM: isolated offline desktop HTTP lifecycle, no key, no charge or fallback', { timeout: 15000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'local-studio-'))
  let calls = 0
  const engine = createServer((req, res) => {
    assert.equal(req.headers.authorization, undefined)
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'custom' }] }))
    assert.equal(req.url, '/v1/images/generations')
    calls++
    res.end(JSON.stringify({ data: [{ url: 'https://example.invalid/ignore.png' }, { b64_json: samplePngBase64 }] }))
  }).listen(0, '127.0.0.1')
  await once(engine, 'listening')
  const child = spawn(process.execPath, ['desktop/server.mjs'], { env: { PATH: process.env.PATH, PORT: '0',
    CONFIG_PATH: path.join(root, 'config.json'), STUDIO_OFFLINE: '1', IMAGE_STUDIO_MASTER_KEY: 'local-fixture'.repeat(4) } })
  t.after(async () => {
    if (child.exitCode == null && !child.signalCode) { child.kill(); await once(child, 'exit') }
    engine.close(); await fs.rm(root, { recursive: true, force: true })
  })
  const [line] = await once(child.stdout, 'data')
  const base = line.toString().match(/http:\/\/127.0.0.1:\d+/)[0]
  const { token } = await (await fetch(`${base}/api/session`)).json()
  async function call(url, body, expected = 200) {
    const res = await fetch(base + '/api/' + url, { headers: { 'Content-Type': 'application/json', 'X-Image-Studio-Token': token },
      ...(body && { method: 'POST', body: JSON.stringify(body) }) })
    const data = await res.json()
    assert.equal(res.status, expected, `${url}: ${JSON.stringify(data).slice(0,300)}`)
    return data
  }
  const status = await call('auth/status')
  assert.equal(status.product.edition, 'Local Free')
  assert.equal(status.user.isPlatformSuperadmin, false)
  for (const route of ['admin/cockpit','admin/build-script','admin/overview','admin/users']) await call(route, null, 403)
  await call('brand', { brandSettings: { brandName:'Not saved' } }, 403)
  await call('admin/settings', { brandSettings: { brandName:'Not saved' } }, 403)
  assert.notEqual((await call('auth/status')).brandSettings?.brandName, 'Not saved')
  await call('finops/rates', { rateOverrides: {} }, 403)
  await call('admin/local-model', { action:'probe', kind:'native' }, 403)
  await call('admin/releases', null, 403)
  await call('images/generate', { prompt: 'test' }, 409)
  const draft = { port: engine.address().port, kind: 'images', model: 'custom' }
  await call('admin/local-model', { ...draft, action: 'enable' })
  const { localModelId } = await call('config')
  assert.ok(localModelId)
  const body = { localModelId, prompt: 'sample', projectId: 'p', size: '1024x1024' }
  for (const route of ['jobs', 'images/generate','images/edit']) await call(route, { ...body, n:2 }, 403)
  assert.equal(calls, 0)
  await call('admin/service', { action: 'pause' })
  await call('jobs', body, 503)
  await call('admin/service', { action: 'resume' })
  const { jobId } = await call('jobs', body, 202)
  let job
  for (let i = 0; i < 100; i++) {
    job = await call(`jobs/${jobId}`)
    if (job.status === 'succeeded' || job.status === 'failed') break
    await wait(20)
  }
  assert.equal(job.status, 'succeeded', job.error)
  assert.equal(job.result.cost.chargedMicros, 0)
  assert.equal(job.result.cost.micros, 0)
  assert.equal(job.result.images.length, 1)
  await call('admin/local-model', { action: 'disable' })
  await call('jobs', body, 409)
  assert.equal(calls, 1)
})

test('1.6.3: SaaS, LAN and locked clients cannot configure loopback', async () => {
  for (const opts of [{ studioMode: 'saas', host: '127.0.0.1' }, { studioMode: 'desktop', host: '0.0.0.0' }, { studioMode: 'desktop', host: '127.0.0.1', locked: true }]) {
    const models = createLocalModels({ dataDir: '.', ...opts })
    await assert.rejects(models.configure({ action: 'enable' }), { status: 403 })
  }
})

import { enterpriseGateway } from '../desktop/providers/enterprise.mjs'
import { requestQuote, estimateGeneration } from '../web/src/generationReceipt.mjs'
test('1.6.6: private gateway binding rejects SaaS or mutable configuration and never exposes its token', () => {
  const env = { STUDIO_MODE: 'web', LOCK_SERVER_CONFIG: '1', ALLOW_SESSION_BYOK: '0',
    STUDIO_ENTERPRISE_IMAGES_URL: 'https://gpu.example.internal/v1', STUDIO_ENTERPRISE_MODEL: 'private', STUDIO_ENTERPRISE_TOKEN: 'fixture' }
  for (const patch of [{ STUDIO_MODE: 'saas' }, { LOCK_SERVER_CONFIG: '0' }, { STUDIO_ENTERPRISE_IMAGES_URL: 'http://example.org/v1' }]) {
    assert.throws(() => enterpriseGateway({ ...env, ...patch }))
  }
  const profile = enterpriseGateway(env)
  assert.doesNotMatch(JSON.stringify(profile), /fixture|example/)
  const pricing = { localModelId: profile.id, ratesRevision: 2, retailRates: {} }
  assert.equal(requestQuote(pricing, {}).expectedMaxTotalMicros, 0)
  assert.equal(estimateGeneration(pricing, [{ n: 1 }]).totalMicros, 0)
})
