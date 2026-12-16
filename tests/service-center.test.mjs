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

import { portableProjects } from '../desktop/lib/portable-projects.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
test('1.6.2: desktop portability excludes connection files, verifies bytes and never overwrites', async t => {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'portable-'))
  t.after(() => fs.rm(d, { recursive: true, force: true }))
  await fs.mkdir(`${d}/data/projects/example`, { recursive: true })
  await fs.writeFile(`${d}/data/projects/example/project.json`, '{}')
  await fs.writeFile(`${d}/data/image-studio.config.json`, '{}')
  assert.equal((await portableProjects('backup', `${d}/data`, `${d}/copy`)).count, 1)
  await portableProjects('restore', `${d}/copy`, `${d}/restored`)
  assert.deepEqual(await fs.readdir(`${d}/restored`), ['projects'])
  await assert.rejects(portableProjects('restore', `${d}/copy`, `${d}/data`))
  await fs.writeFile(`${d}/copy/projects/example/project.json`, '{ }')
  await assert.rejects(portableProjects('verify', `${d}/copy`), /清单/)
})
