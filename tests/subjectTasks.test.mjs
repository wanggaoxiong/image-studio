import test from 'node:test'
import assert from 'node:assert/strict'
import { runSubjectTasks, selectFailedSubjects } from '../web/src/subjectTasks.mjs'

const regions = [1, 3, 7, 8].map((label) => ({ id: `r${label}`, label, selected: true }))

test('partial failure retains exact IDs/labels and concurrency remains bounded', async () => {
  let running = 0, maxRunning = 0
  const snapshots = []
  const outcomes = await runSubjectTasks({
    regions,
    onUpdate: (update) => snapshots.push(update),
    processSubject: async (region) => {
      running++; maxRunning = Math.max(maxRunning, running)
      try {
        await new Promise((resolve) => setTimeout(resolve, region.label === 1 ? 15 : 1))
        if (region.label === 3 || region.label === 8) throw new Error(`主体${region.label}模拟失败`)
      } finally { running-- }
    },
  })
  assert.equal(maxRunning, 2)
  assert.equal(outcomes.r3.status, 'failed')
  assert.equal(outcomes.r8.label, 8)
  assert.equal(outcomes.r1.status, 'succeeded')
  assert.equal(outcomes.r7.status, 'succeeded')
  assert.deepEqual(snapshots.at(-1), { outcomes, completed: 2, failed: 2, running: 0, stopped:0, total: 4, startedAt:snapshots[0].startedAt })
  assert.equal(snapshots[0].outcomes.r3.status, 'pending')
})

test('retry selects only failures and preserves original labels and successful outcomes', async () => {
  const previous = { r1: { status: 'succeeded' }, r3: { status: 'failed' }, r7: { status: 'succeeded' }, r8: { status: 'failed' } }
  const selected = selectFailedSubjects(regions, previous)
  assert.deepEqual(selected.filter((r) => r.selected).map((r) => r.label), [3, 8])
  assert.equal(regions.every((r) => r.selected), true)
  const processed = []
  let merged = previous
  await runSubjectTasks({
    regions: selected.filter((r) => r.selected),
    onUpdate: ({ outcomes }) => { merged = { ...merged, ...outcomes } },
    processSubject: async (region) => { processed.push(region.label) },
  })
  assert.deepEqual(processed, [3, 8])
  assert.equal(Object.values(merged).every((r) => r.status === 'succeeded'), true)
  assert.equal(merged.r8.error, '')
})

test('all failures, preparation errors and empty runs remain retryable', async () => {
  const outcomes = await runSubjectTasks({
    regions, onUpdate() {}, processSubject: async () => { throw new Error('裁剪失败') },
  })
  assert.equal(Object.values(outcomes).every((r) => r.status === 'failed' && r.error === '裁剪失败'), true)
  assert.equal(selectFailedSubjects(regions, outcomes).every((r) => r.selected), true)
  assert.deepEqual(await runSubjectTasks({ regions: [], onUpdate() {}, processSubject() {} }), {})
})
