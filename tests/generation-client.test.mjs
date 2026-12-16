import test from 'node:test'
import assert from 'node:assert/strict'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
import {
  billingDescription, confirmedCharges, describeDelivery, estimateGeneration, prepareHistoryResults, requestQuote,
} from '../web/src/generationReceipt.mjs'
import { runSubjectTasks, selectUnfinishedSubjects } from '../web/src/subjectTasks.mjs'
import { recoverWorkspace } from '../web/shared/project-schema.mjs'
import { resolveComparisonOptions } from '../web/shared/model-capabilities.mjs'
import { formatCreditsFromMicros, reconcileUsageCost } from '../web/shared/finops-estimator.mjs'

const model = 'gpt-image-2.5-flare'
const pricing = {
  billingSource: 'platform', ratesRevision: 7, model, capabilityModel: model,
  retailRates: { [model]: 35_000, 'gpt-image-2': 43_750 },
  defaultRetailMicros: 43_750,
}
const image = { dataUrl: `data:image/png;base64,${samplePngBase64}` }
const partial = {
  jobId: 'test-job', images: [image],
  delivery: { requestedCount: 2, deliveredCount: 1, billableCount: 1, partial: true },
  cost: { billingSource: 'platform', chargedMicros: 35_000 },
}
const makeEntry = async (img, index) => ({ id: `history-${index}`, afterUrl: img.dataUrl })

test('preflight totals equal the individual submitted ceilings for edited, mobile, alias and arena requests', () => {
  const requests = [
    { size: '1024x1024', quality: 'auto', n: 1 },
    { model: 'deployment', capabilityModel: model, size: '2048x2048', quality: 'high', n: 2 },
    { model: 'gpt-image-2', capabilityModel: 'gpt-image-2', ...resolveComparisonOptions('gpt-image-2', {
      size: '3840x2160', quality: 'max', background: 'transparent',
    }) },
  ]
  const estimate = estimateGeneration(pricing, requests)
  const individual = requests.map(req => requestQuote(pricing, req))
  assert.equal(estimate.max, individual.reduce((sum, q) => sum + q.expectedMaxTotalMicros, 0))
  assert.equal(estimate.singlePeakMicros, Math.max(...individual.map(q => q.expectedMaxTotalMicros)))
  assert.equal(individual[0].expectedMaxTotalMicros, 35_000)
  assert.equal(individual[1].expectedMaxTotalMicros, 302_400)
  assert.equal(individual[2].expectedRatesRevision, 7)
  assert.equal(requests[2].background, 'opaque')
  assert.equal(formatCreditsFromMicros(43_750), '4.375 算力点')
  assert.equal(formatCreditsFromMicros(1), '0.0001 算力点')
  assert.deepEqual(requestQuote(null, requests[0]), {})
  assert.equal(requestQuote({ ...pricing, billingSource: 'byok' }, requests[0]).expectedMaxTotalMicros, 0)
  assert.equal(estimateGeneration(pricing, []).max, 0, 'local crop has no paid requests')
  assert.equal(estimateGeneration({}, requests), null)
  assert.throws(() => requestQuote({}, requests[0]), /报价/)
})

test('a 202 + poll result keeps the submitted cap and its partial receipt across project recovery', async t => {
  const { executeCloudflareSafeImageJob } = await import('../web/src/api.js?delivery-async')
  const posts = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === '/api/session') return Response.json({ studioMode: 'saas', token: 'synthetic' })
    if (url === '/api/jobs') {
      posts.push(JSON.parse(options.body))
      return Response.json({ jobId: 'test-job', status: 'queued' }, { status: 202 })
    }
    assert.equal(url, '/api/jobs/test-job')
    return Response.json({ status: 'succeeded', stage: '部分完成', result: partial })
  })
  const regions = [{ id: 'generate', label: '文生图' }]
  let history = []
  const outcomes = await runSubjectTasks({
    regions, onUpdate: async () => {},
    processSubject: async (_, index, onStage, idempotencyKey) => {
      const request = { n: 2, quality: 'auto', size: '1024x1024', idempotencyKey }
      const result = await executeCloudflareSafeImageJob('generate', {
        ...request, ...requestQuote(pricing, request),
      }, { onStage })
      const output = await prepareHistoryResults(result, 2, makeEntry)
      history = output.results
      return output
    },
  })
  assert.equal(posts.length, 1)
  assert.equal(posts[0].expectedMaxTotalMicros, 70_000)
  assert.equal(posts[0].expectedRatesRevision, 7)
  const opened = recoverWorkspace(JSON.parse(JSON.stringify({ history, subjectRuns: { test: { outcomes } } })))
  assert.equal(opened.history.length, 1)
  assert.equal(opened.history[0].afterUrl, image.dataUrl)
  assert.equal(opened.history[0].batchCount, 1)
  const task = opened.subjectRuns.test.outcomes.generate
  assert.equal(task.status, 'succeeded')
  assert.match(task.stage, /部分完成/)
  assert.equal(describeDelivery(task.receipt), '已交付 1/2 张 · 实扣 3.5 点')
  assert.equal(confirmedCharges({ ...outcomes, unsubmitted: { status: 'stopped' } }), ' · 成功项实扣 3.5 点')
  assert.deepEqual(task.attempts[0].resultIds, [opened.history[0].id])
  assert.deepEqual(opened.history[0].requestReceipt, task.receipt)
  assert.equal(selectUnfinishedSubjects(regions, outcomes)[0].selected, false)
})

test('synchronous edit forwards the ceiling, reports a price change and never resubmits automatically', async t => {
  const { executeCloudflareSafeImageJob } = await import('../web/src/api.js?delivery-sync')
  let sent = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === '/api/session') return Response.json({ studioMode: 'web', token: 'synthetic' })
    assert.equal(url, '/api/images/edit')
    assert.equal(JSON.parse(options.body).expectedMaxTotalMicros, 35_000)
    sent++
    return Response.json({ error: '价格已调整', errorCode: 'RATES_UPDATED' }, { status: 409 })
  })
  await assert.rejects(executeCloudflareSafeImageJob('edit', requestQuote(pricing, { n: 1 })), { code: 'RATES_UPDATED' })
  assert.equal(sent, 1)
})

test('history retains good siblings after a local decode failure and does not claim a server refund', async () => {
  const response = {
    ...partial, images: [image, image], delivery: { requestedCount: 2, deliveredCount: 2 },
    cost: { billingSource: 'platform', chargedMicros: 70_000 },
  }
  const saved = await prepareHistoryResults(response, 2, async (img, i) => {
    if (i === 0) throw new Error('synthetic local failure')
    return makeEntry(img, i)
  })
  assert.equal(saved.actualCount, 1)
  assert.equal(saved.results[0].batchIndex, 1)
  assert.equal(saved.receipt.partial, true)
  assert.match(describeDelivery(saved.receipt), /已交付 2\/2 张 · 实扣 7 点 · 本机仅保存 1 张/)
  const normal = await prepareHistoryResults(response, 2, makeEntry)
  assert.equal(normal.results.filter(r => r.requestReceipt).length, 1)
  await assert.rejects(prepareHistoryResults({ images: [{ dataUrl: 'data:image/png;base64,' }] }, 1, makeEntry))
})

test('account screens distinguish reserved, released, BYOK and unknown legacy quantities', () => {
  const bill = { status: 'settled', requestedCount: 2, imageCount: 1, chargedMicros: 35_000, reservedMicros: 70_000 }
  assert.deepEqual(billingDescription(bill), { amount: '-3.5 算力点', quantity: '已交付 1/2 张', charged: true })
  assert.equal(billingDescription({ ...bill, status: 'reserved' }).amount, '预留 7 算力点')
  assert.equal(billingDescription({ ...bill, status: 'released' }).amount, '已释放 · 0 算力点')
  assert.equal(billingDescription({ ...bill, billingSource: 'byok' }).charged, false)
  assert.match(billingDescription({ ...bill, requestedCount: null }).quantity, /交付数未知/)
})

test('a missing supplier cost is not a zero charge, and zero output tokens do not count input twice', () => {
  assert.equal(reconcileUsageCost({ model, upstreamUsage: { cost_usd: null } }).settledMicros, 28_000)
  assert.equal(reconcileUsageCost({ model, upstreamUsage: { cost_usd: 0 } }).settledMicros, 0)
  assert.equal(reconcileUsageCost({ model, upstreamUsage: { input_tokens: 1000, output_tokens: 0 } }).settledMicros, 5000)
})
