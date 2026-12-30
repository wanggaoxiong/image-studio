import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { emptyCommerce, newItem, beginAttempt, validateCommerce } from '../web/shared/commerce.mjs'
import { branchVersion, pastVersions } from '../web/shared/commerce-versions.mjs'
import { buildLibrary } from '../web/shared/asset-library.mjs'
import { assertProjectFileAccess, storeFile, loadFile, collectFile } from '../desktop/lib/project-files.mjs'
import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { createAuthRbacController } from '../desktop/lib/auth-rbac.mjs'
import { reviewChanges } from '../desktop/lib/commerce-approval.mjs'
import { matchesDelivery } from '../web/shared/commerce-delivery.mjs'
import { sanitizeWorkspace } from '../web/shared/project-schema.mjs'
import { productionReport } from '../web/shared/production-report.mjs'
import { createProjectStore } from '../desktop/project-store.cjs'
import { createHash } from 'node:crypto'
import { portableProjects } from '../desktop/lib/portable-projects.mjs'
import { writeFileSync, existsSync } from 'node:fs'

test('Electron retains referenced originals across process restarts, project backup, restore, trash and purge', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-attachments-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'data'),
    backup = join(root, 'snapshot'),
    restored = join(root, 'restore')
  const bytes = Buffer.from('ffd8ff01', 'hex')
  const hash = createHash('sha256').update(bytes).digest('hex')
  const store = createProjectStore(path)
  const id = crypto.randomUUID()
  const p = newItem('shoe-10', [{ id: 'p', name: 'shoe.jpg', view: 'side', src: 'data:image/jpeg;base64,/9j/AQ==' }])
  const input = { id, revision: 0, name: 'shoe', workspace: { commerce: { ...emptyCommerce(), items: [p] } } }
  await store.save(input)
  await assert.rejects(store.file(id, 'original', '../project.json', bytes))
  await assert.rejects(store.file(id, 'original', '0'.repeat(64), bytes))
  const ref = await store.file(id, 'original', hash, bytes)
  assert.deepEqual(ref, await store.file(id, 'original', hash, bytes))
  await assert.rejects(store.file(id, 'original', hash), /未引用/)
  p.photos[0].original = ref
  const saved = await store.save({ ...input, revision: 1 })
  assert.equal((await createProjectStore(path).search(id, 'shoe-10')).length, 1)
  await portableProjects('backup', path, backup)
  await portableProjects('restore', backup, restored)
  const reopened = createProjectStore(restored)
  assert.deepEqual(await reopened.file(id, 'original', hash), bytes)
  const deleted = await reopened.mutate({ ...saved, action: 'trash' })
  assert.deepEqual(await reopened.search(id, 'shoe-10'), [])
  await assert.rejects(reopened.file(id, 'original', hash))
  const active = await reopened.mutate({ ...deleted, action: 'restore' })
  assert.deepEqual(await reopened.file(id, 'original', hash), bytes)
  const file = join(restored, 'projects', id, 'retained', hash)
  writeFileSync(file, Buffer.alloc(4))
  await assert.rejects(reopened.file(id, 'original', hash), /校验失败/)
  const gone = await reopened.mutate({ ...active, action: 'trash' })
  await reopened.mutate({ ...gone, action: 'purge', confirmName: input.name })
  assert.equal(existsSync(file), false)
})

test('legacy compositions, re-approved versions and delivered files keep distinct identities but count charges once', () => {
  const p = newItem('A', [{ id: 'x', name: 'side', src: 'blob://w/x.jpg', view: 'side' }])
  const c = { ...emptyCommerce(), items: [p] }
  const v = { attempt: 'old', recipe: 'r', src: 'blob://w/1.jpg', state: 'approved', receipt: { chargedMicros: 3000 } }
  p.results.main = { ...v, src: 'blob://w/2.jpg', previous: v }
  const file = { hash: 'f'.repeat(64), kind: 'main', sku: 'A', attempt: 'old' }
  assert.ok(matchesDelivery(file, { ...file, versionId: 'old' }))
  assert.ok(!matchesDelivery(file, { ...file, versionId: 'branch' }))
  assert.ok(!matchesDelivery({ ...file, itemId: p.id }, { ...file, itemId: 'other' }))
  validateCommerce(c)
  c.deliveries = [{ number: 1, events: [], files: [file], status: 'accepted' }]
  const initial = buildLibrary({ commerce: c })
  const old = initial.rows.filter((r) => r.record)
  assert.notEqual(old[0].id, old[1].id)
  assert.ok(
    old.every((r) => !r.links.length),
    'do not guess ambiguous 2.6 delivery',
  )
  p.results.main = branchVersion(p.results.main, old[1].record.versionId)
  file.versionId = p.results.main.versionId
  file.itemId = p.id
  p.sku = 'renamed'
  const after = buildLibrary({ commerce: c })
  assert.deepEqual(
    after.rows
      .filter((r) => r.record)
      .slice(1)
      .map((r) => r.id),
    old.map((r) => r.id),
  )
  assert.equal(after.rows.filter((r) => r.links?.length).length, 1)
  const report = productionReport(after)
  assert.equal(report.known, 1)
  assert.equal(report.chargedMicros, 3000)
  assert.equal(report.accepted, 1)
  assert.equal(report.groups[0].versions, 3)
})
test('shared history permits a new attempt, but not deletion or overwriting a prior image', () => {
  const p = newItem('A', [{ id: 'x', name: 'side', src: 'blob://w/x.jpg', view: 'side' }])
  const c = { ...emptyCommerce(), items: [p] }
  p.results.main = { state: 'review', attempt: 'first', src: 'blob://w/1.jpg', recipe: 'r' }
  const retry = beginAttempt(c, p.id, 'main', 'retry')
  assert.deepEqual(reviewChanges(c, retry, { role: 'creator' }), [])
  const changed = structuredClone(retry)
  changed.items[0].results.main.previous.src = 'blob://w/other.jpg'
  for (const role of ['owner', 'creator']) {
    assert.throws(() => reviewChanges(retry, changed, { role }), { status: 403 })
    assert.throws(() => reviewChanges(retry, emptyCommerce(), { role }), { status: 403 })
  }
})
test('migration 11 → 12 keeps legacy workspace bytes, rejects dangling original references and reopens cleanly', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'legacy-archive-'))
  let db = createStudioDatabases(dir)
  t.after(() => {
    db?.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const id = 'legacy',
    workspace = {
      commerce: {
        ...emptyCommerce(),
        items: [newItem('A', [{ id: 'x', name: 'side', src: 'blob://w/x.jpg', view: 'side' }])],
      },
    }
  const saved = createAuthRbacController(db).saveWebProject('user', { id, workspace }, sanitizeWorkspace, 'ws')
  const before = db.coreDb.prepare('SELECT workspace_json FROM web_projects').get().workspace_json
  db.coreDb.exec('DROP TABLE project_files; DELETE FROM schema_migrations WHERE version=12')
  db.close()
  db = createStudioDatabases(dir)
  assert.equal(db.coreDb.prepare('SELECT workspace_json FROM web_projects').get().workspace_json, before)
  const store = createAuthRbacController(db)
  const save = () => store.saveWebProject('user', { ...saved, workspace }, sanitizeWorkspace, 'ws')
  const photo = workspace.commerce.items[0].photos[0]
  photo.original = { hash: 'f'.repeat(64), storage: 'project', bytes: 4 }
  assert.throws(save, { status: 409 })
  photo.original = storeFile(db.coreDb, { id }, 'original', Buffer.from('ffd8ff01', 'hex'))
  save()
  db.close()
  db = createStudioDatabases(dir)
  const loaded = createAuthRbacController(db).loadWebProject('user', id, 'ws')
  assert.equal(Buffer.from(loadFile(db.coreDb, loaded, 'original', photo.original.hash)).toString('hex'), 'ffd8ff01')
  assert.equal(db.coreDb.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})

test('four attempts and a branch round trip without nesting or inheriting approvals', () => {
  const p = newItem('sku', [{ id: 'x', view: 'side', name: 'x', src: 'blob://w/x.png' }])
  let c = { ...emptyCommerce(), items: [p] }
  for (let i = 1; i <= 4; i++) {
    c = beginAttempt(c, p.id, 'main', 'a' + i)
    Object.assign(c.items[0].results.main, {
      state: 'approved',
      approvedAt: 'now',
      verified: true,
      src: `blob://w/${i}.png`,
    })
    validateCommerce(c)
  }
  const o = c.items[0].results.main
  const next = branchVersion(o, 'a1')
  assert.equal(next.src, 'blob://w/1.png')
  assert.equal(next.state, 'review')
  assert.equal(next.approvedAt, undefined)
  assert.equal(next.verified, false)
  c.items[0].results.main = next
  validateCommerce(JSON.parse(JSON.stringify(c)))
  assert.deepEqual(
    pastVersions(next).map((r) => r.attempt),
    ['a4', 'a3', 'a2', 'a1'],
  )
  assert.equal(new Set(buildLibrary({ commerce: c }).rows.map((r) => r.id)).size, 6)
  assert.throws(() => branchVersion({ ...next, state: 'uncertain' }, 'a4'))
  next.older[0].older = []
  assert.throws(() => validateCommerce(c))
})
test('retained project bytes are content checked, quota constrained, authorized and cascade on project deletion', async (t) => {
  const path = mkdtempSync(join(tmpdir(), 'archive-'))
  const db = createStudioDatabases(path)
  const sql = db.coreDb
  t.after(() => {
    db.close()
    rmSync(path, { force: true, recursive: true })
  })
  const a = { id: 'a', visibility: 'workspace', workspace: { commerce: { items: [], deliveries: [] } } }
  for (const id of ['a', 'b'])
    sql
      .prepare(`insert into web_projects(id,owner_user_id,name,workspace_json,updated_at) values (?,?,?,'{}','')`)
      .run(id, 'u', 'n')
  const data = await collectFile([Buffer.from('504b03040000', 'hex')], 'package')
  await assert.rejects(collectFile([data], 'original'))
  await assert.rejects(collectFile([Buffer.alloc(20 * 1024 ** 2 + 1)], 'original'), { status: 413 })
  for (const role of ['creator', 'viewer'])
    assert.throws(() => assertProjectFileAccess(a, role, 'package', true), { status: 403 })
  assert.throws(() => assertProjectFileAccess({ ...a, deletedAt: 'now' }, 'admin', 'package', false), { status: 404 })
  const ref = storeFile(sql, a, 'package', data)
  assert.deepEqual(storeFile(sql, a, 'package', data), ref)
  assert.throws(() => loadFile(sql, a, 'package', ref.hash), { status: 404 })
  a.workspace.commerce.deliveries.push({ archive: ref })
  assert.deepEqual(Buffer.from(loadFile(sql, a, 'package', ref.hash)), data)
  assert.throws(() => loadFile(sql, { ...a, id: 'b' }, 'package', ref.hash), { status: 404 })
  sql.exec("update project_files set payload=x'00'")
  assert.throws(() => loadFile(sql, a, 'package', ref.hash), { status: 409 })
  sql.exec("delete from web_projects where id='a'")
  assert.equal(sql.prepare('select count(*) as n from project_files').get().n, 0)
})
