import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { catalogCommand, catalogRead, listProducts, runCatalogChunk } from '../desktop/lib/sku-catalog.mjs'
import { parseProducts, catalogHeader } from '../web/shared/sku-catalog.mjs'
import { createAuthRbacController } from '../desktop/lib/auth-rbac.mjs'
import { storeFile, loadFile } from '../desktop/lib/project-files.mjs'
import { emptyCommerce, newItem } from '../web/shared/commerce.mjs'
import { sanitizeWorkspace } from '../web/shared/project-schema.mjs'
import { snapshot } from '../deploy/studio-backup.mjs'
import { enforcePeriod } from '../desktop/lib/entitlements.mjs'
import { createBlobStore } from '../desktop/lib/blob-store.mjs'
import { samplePngBase64 } from './fixtures/sample-png.mjs'
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'sku-test-')),
    dir = join(root, 'test')
  let store = createStudioDatabases(dir)
  const db = store.coreDb
  db.exec(`INSERT INTO users (id,username,display_name,password_hash,role,created_at,updated_at) VALUES('actor','user','测试','fixture','admin','','');
 INSERT INTO workspaces (id,slug,name,created_at,updated_at) VALUES ('a','a','A','',''),('b','b','B','','');
 INSERT INTO workspace_members(workspace_id,user_id,role,joined_at,updated_at) VALUES ('a','actor','admin','',''),('b','actor','admin','','');`)
  t.after(() => {
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    root,
    dir,
    get store() {
      return store
    },
    reopen(path = dir) {
      store.close()
      store = createStudioDatabases(path)
    },
    call: (action, patch = {}, ws = 'a', manager = true) =>
      catalogCommand(
        store.coreDb,
        { userId: 'actor', workspaceId: ws, manager },
        { workspaceId: ws, action, ...patch },
      ),
    all: (params = {}, ws = 'a') => catalogRead(store.coreDb, ws, params, true),
    step: () => runCatalogChunk(store.coreDb),
  }
}
const row = { sku: 'SHOE-1', name: '跑鞋', color: '黑', category: 'shoes' }
const batch = {
  id: 'batch-0001',
  rows: Array.from({ length: 230 }, (_, i) => ({ ...row, sku: `S-${String(i).padStart(4, '0')}` })),
}

test('CSV parses BOM, quotes, Chinese categories and refuses ambiguous duplicates, invalid widths and partial rows', () => {
  assert.deepEqual(parseProducts(`\uFEFF${catalogHeader}\r\nSHOE-1,"蓝,黑""鞋",鞋靴,黑,轻巧\r\n`), [
    { ...row, name: '蓝,黑"鞋', feature: '轻巧' },
  ])
  for (const body of ['A,,,蓝,\na,,,红,', 'A,太少', 'A,名字,未知,,', 'A,"合,并,,', 'A,名字,,,' + '长'.repeat(49)])
    assert.throws(() => parseProducts(catalogHeader + '\n' + body))
})

test('Workspace-scoped SKU, stale edit conflict, lifecycle history and production checks', (t) => {
  const f = fixture(t)
  assert.throws(() => f.call('create', { row }, 'a', false), { status: 403 })
  assert.throws(() => f.call('create', { row, workspaceId: 'b' }), { status: 409 })
  assert.throws(() => enforcePeriod({ status: 'read_only' }, 'POST', '/api/commerce/catalog'), { status: 403 })
  f.call('create', { row })
  f.call('create', { row }, 'b')
  assert.throws(() => f.call('create', { row: { ...row, sku: 'shoe-1' } }), { status: 409 })
  const item = f.all({ prefix: 'SHO' }).rows[0]
  const ref = { id: item.id, revision: 1, sku: item.sku, workspaceId: 'a' }
  assert.throws(() => f.all({ product: item.id }, 'b'), { status: 404 })
  assert.equal(f.call('check', { refs: [ref] }, 'a', false).ok, true)
  assert.equal(f.call('match', { skus: ['shoe-1'] }, 'a', false).rows[0].id, item.id)
  f.call('edit', { ...ref, row: { ...row, name: '新款' } })
  assert.throws(() => f.call('check', { refs: [ref] }), { status: 409 })
  assert.throws(() => f.call('edit', { ...ref, row }), { status: 409 })
  f.call('state', { ...ref, revision: 2, state: 'paused' })
  assert.throws(() => f.call('match', { skus: ['SHOE-1'] }), /停售/)
  assert.throws(() => f.call('check', { refs: [{ ...ref, revision: 3 }] }), /停售/)
  f.call('state', { ...ref, revision: 3, state: 'archived' })
  assert.equal(f.all({ state: 'active' }).rows.length, 0)
  f.call('state', { ...ref, revision: 4, state: 'active' })
  assert.equal(f.all({ product: ref.id }).events.length, 5)
  assert.equal(f.all({}, 'b').rows[0].name, '跑鞋')
})

test('Durable chunked CSV: dedupe, rollback, restart, pause on role loss, resume, cancel and cursor paging', (t) => {
  const f = fixture(t),
    id = batch.id
  f.call('create', { row: { ...batch.rows[0], name: '原档案' } })
  assert.equal(f.call('preview', batch).add, 229)
  f.call('import', batch)
  assert.ok(f.call('import', batch).duplicate)
  assert.throws(() => f.call('import', { id, rows: [row] }), { status: 409 })
  assert.throws(() => f.call('cancel', { id }, 'b'), { status: 409 })
  f.step()
  f.call('pause', { id })
  f.reopen()
  assert.equal(f.step(), false)
  assert.equal(f.all().jobs[0].created, 99)
  f.call('resume', { id })
  f.store.coreDb.exec("UPDATE workspace_members SET role='viewer' WHERE workspace_id='a'")
  f.step()
  assert.equal(f.all().jobs[0].state, 'paused')
  f.store.coreDb.exec("UPDATE workspace_members SET role='admin' WHERE workspace_id='a'")
  f.call('resume', { id })
  f.store.coreDb.exec(
    `CREATE TRIGGER stop_chunk BEFORE INSERT ON product_catalog WHEN NEW.sku='S-0104' BEGIN SELECT RAISE(ABORT,'test'); END;`,
  )
  f.step()
  assert.equal(f.all().jobs[0].processed, 100)
  assert.equal(f.all({ prefix: 'S-010' }).rows.length, 0)
  f.store.coreDb.exec('DROP TRIGGER stop_chunk')
  f.call('resume', { id })
  f.step()
  f.reopen()
  f.step()
  const result = f.all()
  assert.equal(result.jobs[0].state, 'done')
  assert.equal(result.jobs[0].created, 229)
  assert.equal(result.rows[0].name, '原档案')
  let after = '',
    seen = new Set()
  do {
    const res = listProducts(f.store.coreDb, 'a', { after, state: 'active', prefix: 'S-' })
    for (const p of res.rows) seen.add(p.id)
    after = res.next
  } while (after)
  assert.equal(seen.size, 230)
  f.call('import', batch, 'b')
  f.step()
  f.call('cancel', { id }, 'b')
  f.reopen()
  assert.equal(f.step(), false)
  assert.equal(f.all({}, 'b').jobs[0].processed, 100)
  assert.equal(f.store.coreDb.prepare('SELECT count(*) n FROM catalog_parts').get().n, 0)
})

test('Offline restore rehearsal: snapshot recovers original, asset, project, wallet, ledger, order, catalog and import checkpoint', async (t) => {
  const f = fixture(t),
    store = f.store,
    account = { workspaceId: 'a', userId: 'actor' }
  f.call('create', { row })
  f.call('import', batch)
  f.step()
  store.grantWorkspaceCredits({ ...account, creditsMicros: 100000, bucket: 'topup', note: 'test' })
  const reservation = store.reserveLedger({
    ...account,
    billingSource: 'platform',
    deductWorkspaceWallet: true,
    reservedMicros: 30000,
  })
  store.settleLedger(reservation.id, { settledMicros: 20000, upstreamCostMicros: 12000 })
  const project = createAuthRbacController(store),
    id = 'project'
  const meta = project.saveWebProject('actor', { id, workspace: {} }, sanitizeWorkspace, 'a')
  const image = 'data:image/png;base64,' + samplePngBase64,
    raw = Buffer.from(samplePngBase64, 'base64')
  const original = storeFile(store.coreDb, { id }, 'original', raw)
  const blobs = createBlobStore({ rootDir: f.dir, r2Endpoint: '' })
  const workspace = {
    commerce: {
      ...emptyCommerce(),
      items: [newItem(row.sku, [{ id: 'photo', view: 'front', name: 'x.png', src: image, original }], 'shoes')],
    },
  }
  const saved = await blobs.externalizeWorkspaceBlobs(workspace, 'a')
  project.saveWebProject('actor', { ...meta, workspace: saved }, sanitizeWorkspace, 'a')
  const before = store.getCustomerBillingLedger(account),
    book = store.getFounderBusinessCockpit().ledgerSummary
  assert.equal(before.wallet.creditBalanceMicros, 80000)
  assert.equal(book.totalConsumedMicros, 20000)
  const backup = join(f.root, 'backup'),
    dest = join(f.root, 'restore')
  store.close()
  await snapshot('backup', f.dir, backup)
  await snapshot('verify', backup)
  f.reopen()
  f.call('state', { ...f.all({ prefix: row.sku }).rows[0], state: 'archived' })
  f.step()
  await snapshot('restore', backup, dest)
  f.reopen(dest)
  assert.equal(f.all({ prefix: row.sku }).rows[0].state, 'active')
  assert.equal(f.all().jobs[0].processed, 100)
  assert.deepEqual(f.store.getCustomerBillingLedger(account).wallet, before.wallet)
  assert.deepEqual(f.store.getFounderBusinessCockpit().ledgerSummary, book)
  const restored = createAuthRbacController(f.store).loadWebProject('actor', id, 'a')
  assert.deepEqual(Buffer.from(loadFile(f.store.coreDb, restored, 'original', original.hash)), raw)
  const loaded = await createBlobStore({ rootDir: dest, r2Endpoint: '' }).hydrateWorkspaceBlobs(restored.workspace)
  assert.equal(loaded.commerce.items[0].photos[0].src, image)
  assert.equal(loaded.commerce.items[0].sku, row.sku)
  assert.equal(f.store.coreDb.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})

test('Bulk lifecycle decisions roll back the whole selection if any record changed', (t) => {
  const f = fixture(t)
  for (const sku of ['A', 'B']) f.call('create', { row: { ...row, sku } })
  const targets = f.all().rows
  f.call('state', { id: targets[1].id, state: 'paused', revision: 1 })
  assert.throws(() => f.call('state', { targets, state: 'archived' }), { status: 409 })
  assert.equal(f.all().rows[0].state, 'active')
  assert.equal(f.call('state', { targets: f.all().rows, state: 'archived' }).changed, 2)
  assert.equal(f.all({ state: 'archived' }).rows.length, 2)
})

test('A full 5,000-SKU import resumes from disk and processes each record once', (t) => {
  const f = fixture(t)
  const id = 'full-import'
  const rows = Array.from({ length: 5000 }, (_, i) => ({ ...row, sku: `FULL-${i}` }))
  assert.throws(() => f.call('import', { id, rows: [...rows, row] }), /5000/)
  assert.equal(f.all().jobs.length, 0)
  f.call('import', { id, rows })
  for (let i = 0; i < 50; i++) {
    if (i === 25) f.reopen()
    assert.ok(f.step())
  }
  assert.equal(f.call('import', { id, rows }).duplicate, true)
  assert.equal(f.step(), false)
  assert.equal(f.all().jobs[0].created, 5000)
  assert.equal(f.store.coreDb.prepare('SELECT count(*) n FROM catalog_events').get().n, 5000)
})
