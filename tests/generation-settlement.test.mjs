import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { encodeRgbaToPngBuffer } from '../desktop/lib/png-icon.mjs'
import { executeProviderEdit, executeProviderGenerate, normalizeProviderImages } from '../desktop/providers/index.mjs'
import { createGenerationService } from '../desktop/lib/generation-service.mjs'
import { collectDeliverableImages } from '../desktop/lib/deliverable-images.mjs'
import { crc32, deflateSync } from 'node:zlib'

const model = 'gpt-image-2.5-flare'
const account = { userId: 'member', workspaceId: 'synthetic' }
const platform = { ...account, billingSource: 'platform', keyTrack: 'platform_pool', deductWorkspaceWallet: true }
const first = encodeRgbaToPngBuffer(1, 1, Uint8Array.of(200, 0, 0, 255))
const second = encodeRgbaToPngBuffer(1, 1, Uint8Array.of(0, 200, 0, 255))
const png = bytes => ({ b64_json: bytes.toString('base64') })
const good = png(first)
const blank = { b64_json: '' }
const unreachable = { url: 'https://result.invalid/missing' }

function fixture(t, balance = 200_000) {
  const dir = mkdtempSync(path.join(tmpdir(), 'studio-settlement-'))
  const db = createStudioDatabases(dir)
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  const now = new Date().toISOString()
  db.coreDb.prepare(`INSERT INTO workspaces
    (id,slug,name,kind,plan_tier,credit_balance_micros,status,created_at,updated_at)
    VALUES (?, 'test', 'simulation', 'personal', 'pro', 0, 'active', ?, ?)`).run(account.workspaceId, now, now)
  db.grantWorkspaceCredits({ ...account, creditsMicros: balance, bucket: 'topup', note: 'synthetic' })
  return { db, dir }
}

function readBack(db) {
  const { usageRecords, wallet } = db.getCustomerBillingLedger(account)
  const row = db.coreDb.prepare('SELECT * FROM usage_ledger').get()
  const today = db.getTodaySummary(account.userId, account.workspaceId)
  return { wallet, today, bill: usageRecords[0], row }
}

test('settlement never draws additional wallet funds beyond a reservation', t => {
  const { db } = fixture(t, 50_000)
  const ledger = db.reserveLedger({ ...platform, reservedMicros: 35_000 })
  assert.throws(() => db.settleLedger(ledger.id, { settledMicros: 100_000 }), /预留/)
  assert.equal(readBack(db).row.status, 'reserved')
  db.releaseLedger(ledger.id)
  assert.equal(readBack(db).wallet.creditBalanceMicros, 50_000)
})

test('a tracked reservation cannot settle zero deliveries or omit the delivery evidence', t => {
  const { db } = fixture(t)
  const ledger = db.reserveLedger({ ...platform, reservedMicros: 70_000, imageCount: 2, trackDelivery: true })
  assert.throws(() => db.settleLedger(ledger.id, { settledMicros: 70_000 }), /交付/)
  assert.throws(() => db.settleLedger(ledger.id, {
    settledMicros: 70_000,
    delivery: { requestedCount: 2, returnedCount: 1, deliveredCount: 0, billableCount: 0 },
  }), /交付/)
  db.releaseLedger(ledger.id)
  assert.equal(readBack(db).bill.imageCount, 0)
})

test('restarting over a legacy paid job with no result never promises a fictitious refund', t => {
  const { db } = fixture(t)
  const idempotencyKey = 'legacy'
  const { job } = db.createOrReusePersistentJob({ ...account, idempotencyKey })
  db.updatePersistentJob(job.jobId, { status: 'running' })
  const ledger = db.reserveLedger({ ...platform, idempotencyKey, reservedMicros: 35_000 })
  db.settleLedger(ledger.id, { settledMicros: 35_000 })
  assert.equal(db.recoverInterruptedJobsOnBoot().refundedLedgers, 0)
  const recovered = db.getPersistentJob(job.jobId, account.userId)
  assert.match(recovered.stage, /待核对/)
  assert.doesNotMatch(recovered.error, /已.*退回/)
  const { bill, wallet } = readBack(db)
  assert.equal(wallet.creditBalanceMicros, 165_000)
  assert.equal(bill.imageCount, 1)
  assert.equal(bill.requestedCount, null, 'no invented evidence for old rows')
})

function request(mode, n, overrides = {}) {
  return {
    ...platform, mode, traceId: `trace-${mode}`,
    effectiveConfig: { provider: 'azure-openai', model, capabilityModel: model },
    payload: {
      idempotencyKey: `fixture-${mode}`, prompt: 'fixture', n, size: '1024x1024', quality: 'auto',
      expectedRatesRevision: 1, expectedMaxTotalMicros: n * 35_000, ...overrides,
    },
  }
}

async function service(db, data, usage = null, fetchFn = async () => new Response(null, { status: 404 })) {
  const calls = []
  const generation = createGenerationService({
    studioDb: db, isSaasMode: true, fetchFn,
    async executeProvider({ mode, providerPayload }) {
      calls.push({ mode, n: providerPayload.n })
      return { images: normalizeProviderImages({ data }), usage }
    },
  })
  return { ...generation, calls }
}

for (const mode of ['generate', 'edit']) {
  for (const [name, n, returned, delivered] of [
    ['normal pair', 2, [good, png(second)], 2],
    ['empty array', 1, [], 0],
    ['empty image', 1, [blank], 0],
    ['not an image', 1, [png(Buffer.from('not a png'))], 0],
    ['truncated png', 1, [png(first.subarray(0, -12))], 0],
    ['short response', 2, [good], 1],
    ['blank sibling', 2, [blank, good], 1],
    ['unavailable sibling', 2, [good, unreachable], 1],
    ['extra image', 1, [good, png(second)], 1],
    ['bad first slot', 1, [blank, good], 1],
  ]) {
    test(`${mode}: ${name} · saved images, wallet, bill, daily total and trace agree`, async t => {
      const { db } = fixture(t)
      const api = await service(db, returned)
      const ctx = request(mode, n)
      const { job } = db.createOrReusePersistentJob({ ...account, mode, idempotencyKey: ctx.payload.idempotencyKey })
      const run = api.executeTrackedGeneration({ ...ctx, jobId: job.jobId })
      if (delivered) await run
      else await assert.rejects(run, { code: 'NO_VALID_IMAGES' })
      const saved = db.getPersistentJob(job.jobId, account.userId)
      const { wallet, bill, today, row } = readBack(db)
      const charge = 35_000 * delivered
      assert.equal(saved.status, delivered ? 'succeeded' : 'failed')
      assert.equal(saved.result?.images?.length ?? 0, delivered)
      if (delivered) {
        assert.equal(saved.result.images[0].dataUrl, `data:image/png;base64,${good.b64_json}`)
        assert.equal(saved.result.cost.micros, charge)
        assert.equal(saved.result.delivery.partial, delivered < n)
        if (delivered < n) assert.match(saved.stage, /部分.*1\/2/)
      }
      assert.equal(row.status, delivered ? 'settled' : 'released')
      assert.equal(row.wallet_deducted_micros, charge)
      assert.equal(bill.chargedMicros, charge)
      assert.deepEqual([bill.requestedCount, bill.returnedCount, bill.imageCount, bill.billableCount], [n, returned.length, delivered, delivered])
      assert.equal(wallet.creditBalanceMicros, 200_000 - charge)
      assert.equal(wallet.totalConsumedMicros, charge)
      assert.equal(today.imageCount, delivered)
      assert.equal(today.todayMicros, charge)
      const trace = db.queryRequestTraces({}).items[0]
      assert.equal(trace.imageCount, delivered)
      assert.equal(trace.retailChargedMicros, charge)
      assert.deepEqual(api.calls, [{ mode, n }], 'a bad output never triggers a new generation')
    })
  }
}

test('retail is per delivered image, not actual wholesale cost; provider losses stay visible', async t => {
  const { db } = fixture(t, 50_000)
  const api = await service(db, [good], { cost_usd: 0.08 })
  const result = await api.executeTrackedGeneration(request('generate', 1))
  assert.equal(result.cost.micros, 35_000)
  const { row, bill, wallet } = readBack(db)
  assert.equal(row.upstream_cost_micros, 80_000)
  assert.equal(bill.chargedMicros, 35_000)
  assert.equal(bill.upstreamCostMicros, undefined)
  assert.equal(wallet.creditBalanceMicros, 15_000)
  assert.equal(db.getFounderBusinessCockpit().ledgerSummary.totalUpstreamCostMicros, 80_000)
})

test('an invalid response can have real upstream cost and zero customer charge', async t => {
  const { db } = fixture(t)
  const api = await service(db, [], { cost_usd: 0.04 })
  await assert.rejects(api.executeTrackedGeneration(request('generate', 1)), { code: 'NO_VALID_IMAGES' })
  assert.equal(readBack(db).bill.chargedMicros, 0)
  assert.equal(db.getFounderBusinessCockpit().ledgerSummary.totalUpstreamCostMicros, 40_000)
})

test('same-revision, missing-revision, invalid and stale quote ceilings fail before reserve or provider', async t => {
  const { db } = fixture(t)
  const api = await service(db, [good])
  for (const [index, revision] of [1, undefined, 0].entries()) {
    await assert.rejects(api.executeTrackedGeneration(request('generate', 1, {
      idempotencyKey: `cap-${index}`, expectedRatesRevision: revision, expectedMaxTotalMicros: 34_999,
    })), { status: 409, code: 'RATES_UPDATED' })
  }
  await assert.rejects(api.executeTrackedGeneration(request('generate', 1, { expectedMaxTotalMicros: null })), { status: 400 })
  assert.equal(api.calls.length, 0)
  assert.equal(readBack(db).row, undefined)
  const lower = await api.executeTrackedGeneration(request('edit', 1, { expectedRatesRevision: 0, expectedMaxTotalMicros: 80_000 }))
  assert.equal(lower.cost.micros, 35_000)
})

test('an async result write failure rolls back the debit and releases the exact buckets', async t => {
  const { db } = fixture(t, 50_000)
  db.grantWorkspaceCredits({ ...account, creditsMicros: 10_000, bucket: 'promo' })
  db.grantWorkspaceCredits({ ...account, creditsMicros: 15_000, bucket: 'monthly' })
  db.coreDb.exec(`CREATE TRIGGER simulate_write_failure BEFORE UPDATE OF result_json ON generation_jobs
    WHEN NEW.status = 'succeeded' BEGIN SELECT RAISE(ABORT, 'fixture-save-failure'); END;`)
  const api = await service(db, [good])
  await assert.rejects(api.executeTrackedGeneration(request('edit', 2)), { code: 'DELIVERY_SAVE_FAILED' })
  const { row, wallet, bill } = readBack(db)
  assert.equal(row.status, 'released')
  const { job } = db.createOrReusePersistentJob({ ...account, mode: 'edit', idempotencyKey: 'fixture-edit' })
  assert.equal(job.status, 'failed')
  assert.equal(job.result, null)
  assert.equal(job.errorCode, 'DELIVERY_SAVE_FAILED')
  assert.equal(bill.imageCount, 0)
  assert.equal(wallet.totalConsumedMicros, 0)
  assert.deepEqual([wallet.promoCreditsMicros, wallet.monthlyCreditsMicros, wallet.topupCreditsMicros], [10_000, 15_000, 50_000])
})

test('same request survives a real SQLite reopen with one bill and no second model call', async t => {
  const { db, dir } = fixture(t)
  const ctx = request('generate', 2)
  const firstApi = await service(db, [good])
  const result = await firstApi.executeTrackedGeneration(ctx)
  db.close()
  const reopened = createStudioDatabases(dir)
  try {
    assert.equal(reopened.recoverInterruptedJobsOnBoot().refundedLedgers, 0)
    const saved = reopened.getPersistentJob(result.jobId, account.userId)
    assert.deepEqual(saved.result.images, result.images)
    const api = await service(reopened, [png(second)])
    const retry = await api.executeTrackedGeneration(ctx)
    assert.equal(retry.deduped, true)
    assert.deepEqual(retry.images, result.images)
    assert.equal(api.calls.length, 0)
    assert.equal(reopened.getCustomerBillingLedger(account).usageRecords.length, 1)
    assert.equal(readBack(reopened).wallet.creditBalanceMicros, 165_000)
  } finally { reopened.close() }
})

test('download once, retain PNG bytes, discard URLs and skip the excess slot', async t => {
  const { db } = fixture(t)
  const seen = []
  const api = await service(db, [
    { url: 'https://result.invalid/a?time=1' }, good, { url: 'https://result.invalid/excess' },
  ], null, async (url, options) => {
    seen.push([url.pathname, options.method, options.redirect])
    return new Response(second, { headers: { 'content-type': 'image/png' } })
  })
  const result = await api.executeTrackedGeneration(request('generate', 2))
  assert.deepEqual(seen, [['/a', 'GET', 'error']])
  assert.equal(result.images[0].dataUrl, `data:image/png;base64,${png(second).b64_json}`)
  assert.deepEqual(result.images.map(img => img.width), [1, 1])
  const job = db.getPersistentJob(result.jobId, account.userId)
  assert.doesNotMatch(JSON.stringify(job.result), /result\.invalid/)
  assert.equal(JSON.parse(readBack(db).row.usage_json).ignoredCount, 1)
  assert.equal(readBack(db).bill.returnedCount, 3)
})

test('CRC, zlib integrity, scanline size and filter byte are checked, not just PNG magic', async () => {
  function replaceIdat(bytes) {
    const chunk = Buffer.alloc(12 + bytes.length)
    chunk.writeUInt32BE(bytes.length)
    chunk.write('IDAT', 4)
    bytes.copy(chunk, 8)
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), 8 + bytes.length)
    return Buffer.concat([first.subarray(0, 33), chunk, first.subarray(-12)])
  }
  const badCrc = Buffer.from(first)
  badCrc[29] ^= 1
  const bad = [badCrc, replaceIdat(Buffer.from('bad')), replaceIdat(deflateSync(Buffer.of(0, 1))),
    replaceIdat(deflateSync(Buffer.of(5, 10, 30, 40, 255)))]
  const { images, invalidCount } = await collectDeliverableImages(
    normalizeProviderImages({ data: [...bad.map(png), good] }), 1,
  )
  assert.equal(images.length, 1)
  assert.equal(invalidCount, 4)
})

test('preflight holds a single retail snapshot across queue waits and partial reverse-waterfall refunds', async t => {
  const { db } = fixture(t, 50_000)
  db.grantWorkspaceCredits({ ...account, creditsMicros: 20_000, bucket: 'promo' })
  db.grantWorkspaceCredits({ ...account, creditsMicros: 30_000, bucket: 'monthly' })
  db.updateSystemSettings({ creditRateOverrides: { [model]: 40_000 } })
  const api = await service(db, [good], { cost_usd: 0.1 })
  const ctx = request('edit', 2, { expectedMaxTotalMicros: 80_000 })
  const plan = api.prepareGeneration(ctx)
  db.updateSystemSettings({ creditRateOverrides: { [model]: 60_000 } })
  const result = await api.executeTrackedGeneration(ctx, plan)
  assert.equal(result.cost.chargedMicros, 40_000)
  const { wallet, bill, row } = readBack(db)
  assert.deepEqual([wallet.promoCreditsMicros, wallet.monthlyCreditsMicros, wallet.topupCreditsMicros], [0, 10_000, 50_000])
  assert.deepEqual([bill.deductedPromoMicros, bill.deductedMonthlyMicros, bill.deductedTopupMicros], [20_000, 20_000, 0])
  assert.equal(row.upstream_cost_micros, 100_000)
  assert.equal(db.getCustomerBillingLedger({ ...account, isWorkspaceAdmin: true }).usageRecords[0].imageCount, 1)
  assert.match(db.exportUsageLedgerCsv(), /,2,1,1\r\n/)
})

test('arena verifies individual model and total ceilings before the first reservation', async t => {
  const { db } = fixture(t)
  const api = await service(db, [good])
  const one = request('generate', 1)
  const two = request('generate', 1, { idempotencyKey: 'second' })
  assert.throws(() => api.prepareComparison([one, two], { expectedMaxTotalMicros: 69_999 }), { code: 'RATES_UPDATED' })
  two.payload.expectedMaxTotalMicros = 34_999
  assert.throws(() => api.prepareComparison([one, two], { expectedMaxTotalMicros: 80_000 }), { code: 'RATES_UPDATED' })
  assert.equal(api.calls.length, 0)
  assert.equal(readBack(db).row, undefined)
  two.payload.expectedMaxTotalMicros = 35_000
  const plans = api.prepareComparison([one, two], { expectedMaxTotalMicros: 70_000 })
  assert.deepEqual(plans.map(plan => plan.reservedMicros), [35_000, 35_000])
})

test('BYOK and desktop preserve supplier reporting, never charging platform credits', async t => {
  const { db } = fixture(t)
  const api = await service(db, [good], { cost_usd: 0.08 })
  for (const source of ['byok', 'local']) {
    const result = await api.executeTrackedGeneration({
      ...request('generate', 1, { idempotencyKey: source, expectedMaxTotalMicros: 0 }),
      billingSource: source, keyTrack: source, deductWorkspaceWallet: false,
      workspaceId: source === 'local' ? '' : account.workspaceId,
    })
    assert.equal(result.cost.micros, 80_000)
    assert.equal(result.cost.chargedMicros, 0)
    assert.equal(result.delivery.billableCount, 0)
  }
  const { bill, wallet, today } = readBack(db)
  assert.equal(bill.chargedMicros, 0)
  assert.equal(wallet.creditBalanceMicros, 200_000)
  assert.equal(today.todayMicros, 0)
  assert.equal(today.imageCount, 1)
})

test('an explicit zero rate is honored even with paid upstream usage', async t => {
  const { db } = fixture(t)
  db.updateSystemSettings({ creditRateOverrides: { [model]: 0 } })
  const api = await service(db, [good, png(second)], { cost_usd: 0.08 })
  const result = await api.executeTrackedGeneration(request('edit', 1, { expectedMaxTotalMicros: 0 }))
  assert.equal(result.images.length, 1)
  assert.equal(result.cost.chargedMicros, 0)
  assert.equal(readBack(db).bill.billableCount, 0)
  assert.equal(readBack(db).wallet.creditBalanceMicros, 200_000)
})

test('repeated concurrent requests run the provider once and do not report a hold as consumption', async t => {
  const { db } = fixture(t)
  const api = await service(db, [good])
  const ctx = request('generate', 1)
  const a = api.executeTrackedGeneration(ctx)
  const b = api.executeTrackedGeneration(ctx)
  const { bill, today } = readBack(db)
  assert.equal(bill.status, 'reserved')
  assert.equal(bill.chargedMicros, 0)
  assert.equal(today.todayMicros, 0)
  assert.equal(today.reservedMicros, 35_000)
  const [firstResult, secondResult] = await Promise.all([a, b])
  assert.equal(firstResult.jobId, secondResult.jobId)
  assert.equal(api.calls.length, 1)
  assert.equal(readBack(db).wallet.totalConsumedMicros, 35_000)
})

test('telemetry outages cannot turn a saved and paid job into a failed job', async t => {
  const { db } = fixture(t)
  const api = await service(db, [good])
  t.mock.method(db, 'recordRequestTrace', () => { throw new Error('synthetic telemetry failure') })
  const outcome = await api.executeTrackedGeneration(request('generate', 1))
  assert.equal(db.getPersistentJob(outcome.jobId, account.userId).status, 'succeeded')
  assert.equal(readBack(db).wallet.totalConsumedMicros, 35_000)
})

test('real generate and edit adapters plus a synthetic HTTP transport: damaged siblings do not trigger resubmission', async t => {
  const { db } = fixture(t)
  const calls = []
  const api = createGenerationService({
    studioDb: db, isSaasMode: true,
    executeProvider({ mode, effectiveConfig, providerPayload }) {
      const execute = mode === 'generate' ? executeProviderGenerate : executeProviderEdit
      return execute({ ...effectiveConfig, baseUrl: 'https://fixture.invalid/v1', apiKey: 'fixture-only' }, providerPayload, {
        fetchFn: async (url, init) => {
          calls.push(url.pathname)
          assert.equal(init.method, 'POST')
          return Response.json({ data: [good, blank] })
        },
      })
    },
  })
  for (const mode of ['generate', 'edit']) {
    const result = await api.executeTrackedGeneration(request(mode, 2, {
      image: { name: 'fixture.png', dataUrl: `data:image/png;base64,${good.b64_json}` },
    }))
    assert.equal(result.delivery.deliveredCount, 1)
  }
  assert.deepEqual(calls, ['/v1/images/generations', '/v1/images/edits'])
  assert.equal(readBack(db).wallet.totalConsumedMicros, 70_000)
})

test('1.5.2: queued stop survives dequeue; list, lookup and stop isolate both owner and tenant', async t => {
  const { db } = fixture(t)
  const ctx = request('generate', 1, { projectId: 'project' })
  const { job } = db.createOrReusePersistentJob({ ...account, ...ctx.payload })
  const scope = { ...account, projectId: 'project' }
  assert.equal(db.listPersistentJobs(scope).length, 1)
  assert.equal(db.listPersistentJobs({ ...scope, projectId: 'another' }).length, 0)
  for (const other of [{ ...scope, userId: 'other' }, { ...scope, workspaceId: 'other' }]) {
    assert.deepEqual(db.listPersistentJobs({ ...other, key: job.idempotencyKey }), [])
    assert.throws(() => db.cancelPersistentJob(job.jobId, other.userId, other.workspaceId), { status: 404 })
  }
  const svc = createGenerationService({ studioDb: db, isSaasMode: true, executeProvider: () => assert.fail('stopped') })
  assert.equal(svc.cancelGeneration(job.jobId, account.userId, account.workspaceId).stopped, true)
  await assert.rejects(svc.executeTrackedGeneration({ ...ctx, jobId: job.jobId }), { code: 'CANCELLED' })
  assert.equal(db.coreDb.prepare('SELECT COUNT(*) n FROM usage_ledger').get().n, 0)
})

test('1.5.2: stopping a running job releases once, aborts upstream and rejects late success', async t => {
  const { db } = fixture(t)
  const ctx = request('edit', 2, { projectId: 'project' })
  const { promise, resolve } = Promise.withResolvers()
  let signal
  const svc = createGenerationService({ studioDb: db, isSaasMode: true, executeProvider(opts) { signal = opts.signal; return promise } })
  const pending = svc.executeTrackedGeneration(ctx)
  const [job] = db.listPersistentJobs({ ...account, key: ctx.payload.idempotencyKey })
  assert.equal(readBack(db).wallet.creditBalanceMicros, 130_000)
  const stop = () => svc.cancelGeneration(job.jobId, account.userId, account.workspaceId)
  assert.ok(stop().stopped)
  assert.equal(stop().stopped, false)
  assert.equal(signal.aborted, true)
  resolve({ images: [good] })
  await assert.rejects(pending, { code: 'CANCELLED' })
  assert.equal(db.getPersistentJob(job.jobId).result, null)
  assert.equal(readBack(db).wallet.creditBalanceMicros, 200_000)
})

test('1.5.2: late stop cannot undo successful delivery; lists never return image bytes', async t => {
  const { db } = fixture(t)
  const svc = createGenerationService({ studioDb: db, isSaasMode: true, executeProvider: async () => ({ images: normalizeProviderImages({ data: [good] }) }) })
  const result = await svc.executeTrackedGeneration(request('generate', 1, { projectId: 'p' }))
  assert.equal(svc.cancelGeneration(result.jobId, account.userId, account.workspaceId).stopped, false)
  const [job] = db.listPersistentJobs({ ...account, projectId: 'p' })
  assert.equal(job.status, 'succeeded')
  assert.ok(!('result' in job))
  assert.equal(readBack(db).wallet.creditBalanceMicros, 165_000)
})

test('1.6.0: receipts store object references only, replay returns the same bytes with one charge', async t => {
  const { createBlobStore } = await import('../desktop/lib/blob-store.mjs')
  const { db, dir } = fixture(t)
  let calls = 0
  const receiptStore = createBlobStore({ rootDir: dir, r2Endpoint: '' })
  const svc = createGenerationService({ studioDb: db, receiptStore, isSaasMode: true, executeProvider: async () => {
    calls++
    return { images: normalizeProviderImages({ data: [good] }) }
  } })
  const ctx = request('generate', 1)
  const first = await svc.executeTrackedGeneration(ctx)
  assert.match(db.getPersistentJob(first.jobId).result.images[0].dataUrl, /^blob:\/\/synthetic\//)
  const replay = await svc.executeTrackedGeneration(ctx)
  assert.deepEqual(replay.images, first.images)
  assert.equal(calls, 1)
  assert.equal(readBack(db).wallet.creditBalanceMicros, 165_000)
})

test('1.6.0: object write failure releases reserved funds and never marks a result deliverable', async t => {
  const { db } = fixture(t)
  const svc = createGenerationService({ studioDb: db, isSaasMode: true,
    receiptStore: { storeReceipt: async () => { throw new Error('no space') } },
    executeProvider: async () => ({ images: normalizeProviderImages({ data: [good] }) }) })
  await assert.rejects(svc.executeTrackedGeneration(request('generate', 1)), { code: 'DELIVERY_SAVE_FAILED' })
  assert.equal(readBack(db).wallet.creditBalanceMicros, 200_000)
  assert.equal(db.listPersistentJobs(account)[0].status, 'failed')
})

test('Mixed billing audit: timeout, partial delivery, replay and BYOK reconcile to one wallet charge', async t => {
  const { db } = fixture(t)
  let attempts = 0
  const timeout = createGenerationService({
    studioDb: db, isSaasMode: true,
    async executeProvider() {
      attempts++
      throw Object.assign(new Error('fixture timeout'), { name: 'TimeoutError', code: 'TIMEOUT' })
    },
  })
  const timedOut = request('generate', 1, { idempotencyKey: 'timeout-case' })
  await assert.rejects(timeout.executeTrackedGeneration(timedOut))
  await assert.rejects(timeout.executeTrackedGeneration(timedOut))
  assert.equal(attempts, 1)
  assert.equal(readBack(db).wallet.creditBalanceMicros, 200_000)
  const api = await service(db, [good], { cost_usd: 0.019 })
  const pair = request('edit', 2)
  const paid = await api.executeTrackedGeneration(pair)
  assert.equal(paid.cost.chargedMicros, 35_000)
  assert.ok((await api.executeTrackedGeneration(pair)).deduped)
  const self = await api.executeTrackedGeneration({
    ...request('generate', 1, { idempotencyKey: 'my-key', expectedMaxTotalMicros: 0 }),
    billingSource: 'byok', keyTrack: 'byok', deductWorkspaceWallet: false,
  })
  assert.equal(self.cost.chargedMicros, 0)
  const { wallet, usageRecords } = db.getCustomerBillingLedger(account)
  const summary = db.getFounderBusinessCockpit().ledgerSummary
  assert.equal(usageRecords.reduce((sum, r) => sum + r.chargedMicros, 0), 35_000)
  assert.equal(wallet.creditBalanceMicros, 165_000)
  assert.equal(summary.totalConsumedMicros, 35_000)
  assert.equal(summary.totalUpstreamCostMicros, 19_000)
  assert.equal(summary.realizedGrossProfitMicros, 16_000)
  assert.equal(db.coreDb.prepare("SELECT count(*) AS n FROM usage_ledger WHERE status='reserved'").get().n, 0)
})
