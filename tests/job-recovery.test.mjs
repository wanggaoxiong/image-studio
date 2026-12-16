import test from 'node:test'
import assert from 'node:assert/strict'
import { followJob, mergeCloudJob } from '../web/src/jobRecovery.mjs'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
const job = { jobId: 'j', projectId: 'p', idempotencyKey: 'key', status: 'succeeded', mode: 'edit', createdAt: new Date().toISOString(),
  result: { jobId: 'j', images: [{ dataUrl: `data:image/png;base64,${samplePngBase64}`, width: 1, height: 1 }], delivery: { requestedCount: 2, deliveredCount: 1 } } }

test('lost 202 and intermittent polling failures recover by key without a second submission', async t => {
  const { executeCloudflareSafeImageJob } = await import('../web/src/api.js?response-lost')
  let posts = 0, polls = 0
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url === '/api/session') return Response.json({ studioMode: 'saas' })
    if (opts.method === 'POST') { posts++; throw new TypeError('offline') }
    if (url === '/api/jobs?key=key') return Response.json({ jobs: [job] })
    assert.equal(url, '/api/jobs/j')
    if (++polls === 1) return new Response(null, { status: 503 })
    return Response.json(job)
  })
  const recovered = await executeCloudflareSafeImageJob('edit', { idempotencyKey: 'key', projectId: 'p' })
  assert.equal(posts, 1)
  assert.equal(polls, 2)
  assert.deepEqual(recovered, job.result)
})

test('unconfirmed, stopped and successful attempts remain distinct', async () => {
  const opts = { wait: async () => {}, key: 'key', projectId: 'p' }
  await assert.rejects(followJob({ ...opts, read: async () => ({ jobs: [] }) }), { code: 'JOB_UNCONFIRMED' })
  await assert.rejects(followJob({ ...opts, jobId: 'j', read: async () => ({ status: 'failed', errorCode: 'CANCELLED' }) }), { code: 'CANCELLED' })
})

test('project recovery reconciles the matching attempt and never duplicates or resurrects trashed results', async () => {
  const initial = { subjectRuns: { r: { outcomes: { x: { status: 'interrupted', attempts: [{ id: 'key' }] } } } } }
  await assert.rejects(mergeCloudJob(initial, 'different', job))
  const saved = await mergeCloudJob(initial, 'p', job)
  assert.equal(saved.subjectRuns.r.outcomes.x.status, 'succeeded')
  assert.equal(saved.history[0].requestReceipt.partial, true)
  assert.equal(await mergeCloudJob(saved, 'p', job), saved)
  const trash = { history: [], trash: saved.history }
  assert.equal(await mergeCloudJob(trash, 'p', job), trash)
})

test('losing the project progress checkpoint during an outage does not discard accepted work', async () => {
  let reads = 0
  const recovered = await followJob({ jobId: 'j', key: 'key', projectId: 'p', wait: async () => {},
    read: async () => { if (!reads++) throw new TypeError('offline'); return job },
    onStage: async () => { throw new Error('project storage offline') } })
  assert.deepEqual(recovered, job.result)
})

test('unassigned historic receipts require explicit selection, never permit another bound project', async () => {
  const old = { ...job, projectId: '' }
  await assert.rejects(mergeCloudJob({}, 'p', old))
  assert.equal((await mergeCloudJob({}, 'p', old, { allowUnassigned: true })).history.length, 1)
  await assert.rejects(mergeCloudJob({}, 'other', job, { allowUnassigned: true }))
})
