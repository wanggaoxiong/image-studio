import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { sanitizeWorkspace, recoverWorkspace, connectionMatches } from '../web/shared/project-schema.mjs'
import { selectUnfinishedSubjects, runSubjectTasks } from '../web/src/subjectTasks.mjs'
const { createProjectStore } = createRequire(import.meta.url)('../desktop/project-store.cjs')
const image = 'data:image/png;base64,ZmFrZQ=='
const project = () => ({
  id: randomUUID(), name: '多主体工作项目', revision: 0,
  workspace: {
    schemaVersion: 1, workflow: 'redesign', prompt: '保留主体细节', size: '__custom__',
    customSizeDraft: { width: '1536', height: '864' }, quality: 'max', background: 'transparent',
    batchFiles: [{ id: 'image-1', name: 'original.png', preview: image, width: 1024, height: 1024 }],
    history: [{ id: 'result-1', afterUrl: image, createdAt: '2026-09-17T01:00:00Z' }],
    subjectRegionMap: { 'image-1': { hasAlpha: true, regions: [{ id: 'r1', label: 7, x: 0, y: 0, w: 0.5, h: 1, selected: true }] } },
    subjectRuns: { 'image-1:redesign': { outcomes: { r1: { status: 'running', label: 7, error: '' }, r2: { status: 'succeeded', label: 8 } }, progress: { completed: 1, total: 2, running: 1, failed: 0 } } },
    connection: { model: 'my-sunburst', capabilityModel: 'gpt-image-2.5-sunburst', baseUrl: 'https://example.invalid/openai/v1', apiKey: 'NEVER-STORE' },
    taskStatus: 'running',
  },
})
test('project save / process restart / restore embeds assets, masks and stable region IDs without keys', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'image-new-project-test-'))
  let store = createProjectStore(directory)
  const input = project()
  input.workspace.maskMap = { 'image-1': { maskDataUrl: image } }
  const result = await store.save(input)
  assert.equal(result.revision, 1)
  store = createProjectStore(directory)
  const loaded = await store.load(input.id)
  assert.equal(loaded.workspace.prompt, input.workspace.prompt)
  assert.equal(loaded.workspace.batchFiles[0].preview, image)
  assert.equal(loaded.workspace.maskMap['image-1'].maskDataUrl, image)
  assert.equal(loaded.workspace.subjectRegionMap['image-1'].regions[0].label, 7)
  assert.equal(loaded.workspace.connection.apiKey, undefined)
  const disk = await readFile(path.join(directory, 'projects', input.id, 'project.json'), 'utf8')
  assert.equal(disk.includes('NEVER-STORE'), false)
  assert.equal(disk.includes('data:image'), false)
  assert.equal((await readdir(path.join(directory, 'projects', input.id, 'assets'))).length, 1)
  assert.equal((await store.list())[0].resultCount, 1)
})
test('projects remain isolated and stale writers are rejected', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'image-new-project-test-'))
  const store = createProjectStore(directory)
  const a = project(), b = project()
  b.name = '另一项目'; b.workspace.history = []
  const savedA = await store.save(a)
  await store.save(b)
  await assert.rejects(store.save(a), /已被更新/)
  await store.save({ ...a, revision: savedA.revision, workspace: { ...a.workspace, prompt: '修改' } })
  assert.equal((await store.load(b.id)).workspace.prompt, b.workspace.prompt)
  assert.equal((await store.list()).length, 2)
  await assert.rejects(store.load('../escape'), /ID 无效/)
})
test('corrupt primary can restore backup, corrupt both never overwrite', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'image-new-project-test-'))
  const store = createProjectStore(directory), a = project()
  const first = await store.save(a)
  await store.save({ ...a, revision: first.revision, name: 'newer' })
  const filename = path.join(directory, 'projects', a.id, 'project.json')
  await writeFile(filename, '{broken')
  const recovered = await store.load(a.id)
  assert.equal(recovered.name, a.name)
  await store.save({ ...recovered, name: 'restored' })
  assert.ok((await readdir(path.dirname(filename))).some((name) => name.includes('corrupt')))
  await writeFile(filename, '{broken-again')
  await writeFile(`${filename}.bak`, '{broken-backup')
  await assert.rejects(store.load(a.id), /读取失败/)
  await assert.rejects(store.save({ ...a, revision: 2 }), /读取失败/)
  assert.equal(await readFile(filename, 'utf8'), '{broken-again')
  assert.equal((await store.list()).length, 1)
})
test('restore converts uncertain work to interrupted, never changes saved output parameters', () => {
  const input = project().workspace
  input.subjectRuns['image-1:redesign'].outcomes.r3 = { status: 'pending', label: 9 }
  input.subjectRuns['image-1:redesign'].outcomes.r4 = { status: 'failed', label: 10, error: 'timeout' }
  const workspace = recoverWorkspace(input)
  const outcomes = workspace.subjectRuns['image-1:redesign'].outcomes
  assert.equal(outcomes.r1.status, 'interrupted')
  assert.equal(outcomes.r3.status, 'interrupted')
  assert.equal(outcomes.r2.status, 'succeeded')
  assert.equal(outcomes.r4.error, 'timeout')
  assert.equal(workspace.subjectRuns['image-1:redesign'].progress.running, 0)
  assert.equal(workspace.taskStatus, 'interrupted')
  assert.equal(workspace.quality, 'max')
  assert.equal(workspace.size, '__custom__')
  assert.deepEqual(workspace.customSizeDraft, { width: '1536', height: '864' })
  assert.equal(input.subjectRuns['image-1:redesign'].outcomes.r1.status, 'running')
  assert.deepEqual(selectUnfinishedSubjects(['r1', 'r2', 'r3', 'r4'].map((id) => ({ id })), outcomes).filter((r) => r.selected).map((r) => r.id), ['r1', 'r3', 'r4'])
})
test('schema validation and connection changes fail safely', () => {
  assert.throws(() => sanitizeWorkspace({ schemaVersion: 99 }), /版本/)
  assert.throws(() => sanitizeWorkspace({ batchFiles: {} }), /格式/)
  assert.throws(() => sanitizeWorkspace({ workflow: 'invalid' }), /无效/)
  const saved = project().workspace.connection
  assert.equal(connectionMatches(saved, { ...saved }), true)
  assert.equal(connectionMatches(saved, { ...saved, baseUrl: 'https://other.invalid/openai/v1' }), false)
  assert.equal(connectionMatches(saved, { ...saved, model: 'another-model' }), false)
})
test('durable checkpoint failure prevents cloud work and stops queuing subjects', async () => {
  let called = 0
  await assert.rejects(runSubjectTasks({
    regions: [{ id: 'r1', label: 1 }],
    onUpdate: async () => { throw new Error('磁盘空间不足') },
    processSubject: async () => { called++ },
  }), /空间不足/)
  assert.equal(called, 0)
})
