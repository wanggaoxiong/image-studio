import { emptyCommerce, newItem, beginAttempt } from '../web/shared/commerce.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Server } from 'node:http'
import { Readable } from 'node:stream'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
import { mergeCloudJob } from '../web/src/jobRecovery.mjs'
import { resultSource } from '../web/shared/workflow.mjs'

// Real server handlers, SQLite, and project blobs, with both transports replaced in memory.
test('SaaS routes: async delivery → reattach → save approval → reload → cancellation', { timeout: 10000 }, async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'studio-route-'))
  const oldEnv = process.env
  process.env = { PATH: oldEnv.PATH, STUDIO_MODE: 'saas', STUDIO_OTP_DEV_SANDBOX: '1',
    DATA_DIR: dir, CONFIG_PATH: path.join(dir, 'config.json'), ALLOW_HTTP_LOOPBACK: '1',
    AZURE_OPENAI_BASE_URL: 'http://127.0.0.1:9/openai/v1', AZURE_OPENAI_API_KEY: 'synthetic',
    IMAGE_STUDIO_MASTER_KEY: 'synthetic-test-only'.repeat(2), MAX_CONCURRENT_JOBS: '1' }
  let app, calls = 0
  const visionCalls = []
  const started = Promise.withResolvers()
  const batchSubmitted = Promise.withResolvers()
  t.after(() => {
    process.env = oldEnv
    app?.emit('close')
    rmSync(dir, { recursive: true, force: true })
  })
  t.mock.method(Server.prototype, 'listen', function () { app = this; return this })
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (new URL(url).hostname === 'vision.invalid') {
      assert.equal(opts.headers['api-key'], 'test-vision-only')
      visionCalls.push(JSON.parse(opts.body).model)
      const content = JSON.stringify({ summary: '示例', evidence: '色块', verdict: 'check', brief:'简单构图' })
      return Response.json({ choices: [{ message: { content } }] })
    }
    assert.equal(new URL(url).port, '9')
    calls++
    if (calls === 4) batchSubmitted.resolve()
    if (calls === 5) {
      assert.equal(opts.body.get('background'), 'transparent')
      assert.match(opts.body.get('prompt'), /真实 Alpha/)
    }
    if (calls !== 2) return Response.json({ data: [{ b64_json: samplePngBase64 }] })
    started.resolve()
    return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(opts.signal.reason), { once: true }))
  })
  await import('../desktop/server.mjs')
  app.address = () => ({ port: 8798 })
  let token, cookie
  const call = (url, body, expected = 200) => new Promise((resolve, reject) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
    Object.assign(req, { url, method: body ? 'POST' : 'GET', socket: { remoteAddress: '127.0.0.1' },
      headers: { host: '127.0.0.1:8798', 'content-type': 'application/json', 'x-image-studio-token': token, cookie } })
    const res = {
      writeHead(status, headers) {
        this.statusCode = status
        if (headers['Set-Cookie']) cookie = headers['Set-Cookie'].split(';')[0]
      },
      end(text) {
        try {
          const data = JSON.parse(text)
          assert.equal(this.statusCode, expected, `${url} ${data.error || ''}`)
          resolve(data)
        } catch (error) { reject(error) }
      },
    }
    app.emit('request', req, res)
  })
  token = (await call('/api/session')).token
  const contact = 'studio@example.test'
  const challenge = await call('/api/auth/otp/request', { contact })
  await call('/api/auth/otp/verify', { contact, code: challenge.devSandboxCode })
  assert.deepEqual(await call('/api/commerce/director'), { available: false })
  await call('/api/commerce/director', { mode: 'review' }, 503) // First sandbox account is the platform admin; vision is not configured.
  const settings = '/api/commerce/director/settings'
  const draft = { auth: 'api-key', endpoint: 'https://vision.invalid', model: 'plan', reviewModel: 'audit', key: 'test-vision-only' }
  const images = Array(2).fill('data:image/jpeg;base64,/9j/AA==')
  await call(settings, { ...draft, action: 'test', review: true, images })
  assert.deepEqual(await call(settings), {available: false})
  const savedVision = await call(settings, { ...draft, action: 'save' })
  assert.equal('key' in savedVision, false)
  assert.deepEqual(await call(settings), savedVision)
  assert.deepEqual(await call('/api/commerce/director'), { available: true, model: 'plan', reviewModel: 'audit' })
  for (const mode of ['plan','review']) await call('/api/commerce/director', {mode, images, description:'商品测试'})
  assert.deepEqual(visionCalls, ['audit','plan','audit'])
  assert.deepEqual(await call(settings, { action: 'clear' }), {available: false})
  const request = { projectId: 'test', idempotencyKey: 'first', prompt: 'sample', n: 2, size: '1024x1024' }
  const submitted = await call('/api/jobs', request, 202)
  let job
  for (let i = 0; i < 100; i++) {
    job = await call(`/api/jobs/${submitted.jobId}`)
    if (['failed','succeeded'].includes(job.status)) break
    await new Promise(r => setTimeout(r, 5))
  }
  assert.equal(job.status, 'succeeded', job.error)
  assert.equal(job.result.delivery.deliveredCount, 1)
  assert.equal((await call('/api/jobs?key=first')).jobs[0].jobId, submitted.jobId)
  assert.deepEqual((await call('/api/jobs?projectId=other')).jobs, [])
  assert.deepEqual((await call('/api/jobs?projectId=test&status=active')).jobs, [])
  const finished = await call('/api/jobs?projectId=test&status=succeeded')
  assert.equal(finished.jobs[0].jobId, submitted.jobId)
  assert.equal(finished.jobs[0].result, undefined)
  assert.equal(finished.more, false)
  assert.equal((await call('/api/jobs', request)).result.images[0].dataUrl, job.result.images[0].dataUrl)
  assert.equal(calls, 1)
  const workspace = await mergeCloudJob({}, 'test', job)
  workspace.history[0].finalSnapshot = { afterUrl: workspace.history[0].afterUrl, layers: [] }
  await call('/api/web-projects', { id: 'test', name: 'test', workspace })
  const readBack = await call('/api/web-projects/test')
  assert.equal(resultSource(readBack.workspace.history[0]), `data:image/png;base64,${samplePngBase64}`)
  await call('/api/web-projects', { id: 'test', name: 'stale change', revision: 0, workspace }, 409)
  const running = await call('/api/jobs', { ...request, idempotencyKey: 'second' }, 202)
  await started.promise
  const queued = await call('/api/jobs', { ...request, idempotencyKey: 'third' }, 202)
  for (const j of [queued, running]) {
    assert.ok((await call(`/api/jobs/${j.jobId}/stop`, {})).stopped)
    assert.equal((await call(`/api/jobs/${j.jobId}`)).errorCode, 'CANCELLED')
  }
  assert.equal((await call(`/api/jobs/${job.jobId}/stop`, {})).stopped, false)
  assert.equal(calls, 2)

  // After the batch acknowledgement, the browser is absent until all slots are processed.
  const { model } = await call('/api/config')
  const item = newItem('SH-1', [{id:'shoe',name:'shoe.png',view:'side',src:`data:image/png;base64,${samplePngBase64}`}], 'shoes')
  item.stillBlend = 'composite'
  let commerce = {...emptyCommerce(), items:[item], kinds:['still','scene','alpha']}
  const rows = commerce.kinds.map(k => {
    const attempt = crypto.randomUUID()
    commerce = beginAttempt(commerce, item.id, k, attempt)
    Object.assign(commerce.items[0].results[k], {state:'uncertain', cloud:true, model})
    return {id:item.id,k,attempt,expectedMaxTotalMicros:1_000_000}
  })
  const projectId = 'batch'
  const payload = {projectId, orderId:'original', model, rows, expectedMaxTotalMicros:3_000_000}
  const batch = '/api/commerce/batches'
  const saved = await call('/api/web-projects', {id:projectId, workspace:{schemaVersion:1,commerce}})
  const {hits}=await call('/api/web-projects/search',{projectId,query:'SH-1'})
  assert.equal(hits.length,1)
  assert.equal(hits[0].sku,'SH-1')
  assert.deepEqual(Object.keys(hits[0]).sort(),['id','order','sku','state','title'])
  await call('/api/web-projects/search',{projectId,query:'  '},400)
  await call('/api/web-projects/mutate',{id:projectId,revision:saved.revision,action:'set-visibility',visibility:'workspace'},403)
  await call(batch, {...payload,expectedMaxTotalMicros:0},409)
  await call(batch, {...payload,rows:[rows[0],rows[0]]},400)
  await call(batch, {...payload,rows:[rows[0],{...rows[1],attempt:'absent'}]},409)
  assert.equal((await call('/api/jobs?projectId=batch')).jobs.length,0)
  const accepted = await call(batch,payload,202)
  assert.equal(accepted.jobs.length,3)
  await batchSubmitted.promise
  for(const {jobId} of accepted.jobs){
    let result
    for (let i = 0; i < 100; i++) {
      result = await call(`/api/jobs/${jobId}`)
      if (['failed','succeeded'].includes(result.status)) break
      await new Promise(r => setTimeout(r, 10))
    }
    assert.equal(result.status,'succeeded',result.error)
    assert.ok(result.result.images[0].dataUrl)
  }
  assert.equal((await call(batch,payload,202)).deduped,true)
  assert.equal(calls,5)
  const other = 'other@example.test'
  const signup = await call('/api/auth/otp/request', { contact: other })
  const member = await call('/api/auth/otp/verify', { contact: other, code: signup.devSandboxCode })
  assert.equal(member.user.isPlatformSuperadmin, false)
  assert.deepEqual(await call('/api/commerce/director'), { available: false, restricted: true })
  await call('/api/commerce/director', { mode: 'review' }, 403)
  await call(settings, undefined, 403)
  await call(settings, { ...draft, action: 'save' }, 403)
})
