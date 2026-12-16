import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLifecycle } from '../desktop/lib/operations.mjs'

test('1.6.1: shutdown waits for detached jobs, checkpoints once and cannot resume', async () => {
  let pending = 1, closed = 0, checkpoints = 0
  const done = Promise.withResolvers()
  const service = createLifecycle({ pending: () => pending, close: cb => { closed++; cb() },
    checkpoint: () => { checkpoints++; return { ok: true } }, exit: done.resolve })
  service.pause(true)
  assert.equal(service.state, 'draining')
  service.shutdown(); service.shutdown(); service.pause(false)
  assert.equal(service.accepting, false)
  assert.equal(checkpoints, 0)
  pending = 0
  assert.equal(await done.promise, 0)
  assert.equal(closed, 1)
  assert.equal(checkpoints, 1)
})

test('1.6.1: bounded shutdown does not claim a successful checkpoint on timeout', () => {
  let code
  createLifecycle({ pending: () => 1, close() {}, timeoutMs: 0, exit: n => { code = n } }).shutdown()
  assert.equal(code, 1)
})
