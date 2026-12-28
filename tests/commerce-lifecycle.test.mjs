import test from 'node:test'
import assert from 'node:assert/strict'
import {
  emptyCommerce,
  newItem,
  beginAttempt,
  tasks,
  recipe,
  returnVersion,
  nextReview,
  reviewKey,
  pendingSpecs,
  validateCommerce,
  recoverCommerce,
} from '../web/shared/commerce.mjs'
import { baseline, advanceDelivery, matchesDelivery, validateDeliveries } from '../web/shared/commerce-delivery.mjs'
import { switchOrder, freezeRun, remaining } from '../web/shared/commerce-orders.mjs'
function fixture() {
  const p = newItem('SH-14', [{ id: 'src', view: 'side', name: 'shoe.jpg', src: 'blob://w/shoe.jpg' }], 'shoes')
  delete p.mainBlend // Legacy local white master
  const c = { ...emptyCommerce(), items: [p], kinds: ['main', 'scene', 'wear'], platforms: ['amazon'] }
  for (const k of c.kinds)
    p.results[k] = { state: 'review', attempt: k, recipe: recipe(p, k, c.style), src: 'blob://w/shoe.png' }
  return { p, c }
}
test('Order switch preserves old assets but never inherits decisions, running orders recover', () => {
  const { p, c } = fixture()
  const original = beginAttempt(c, p.id, 'scene', 'try2')
  const second = switchOrder(original, null, '第二批')
  assert.deepEqual(second.items, [])
  validateCommerce(second)
  recoverCommerce(second)
  const loaded = switchOrder(second, 'original')
  assert.equal(loaded.items[0].results.scene.state, 'uncertain')
  assert.equal(loaded.items[0].photos[0].src, p.photos[0].src)
  assert.throws(() => validateCommerce({ ...second, orders: [second] }))
})
test('Rejected edits never leak into bulk jobs; review skips the returned SKU and wraps', () => {
  const { p, c } = fixture()
  p.results.scene = returnVersion(p.results.scene, '中底文字')
  p.sceneBrief = '重新拍摄'
  const list = tasks(c)
  assert.equal(list[1].state, 'rejected')
  assert.equal(nextReview(list, list[0]), list[2])
  assert.equal(nextReview(list, list[2]), list[0])
  assert.equal(beginAttempt(c, p.id, 'scene', 'fix').items[0].results.scene.rework[0].reason, '中底文字')
})
test('Resume includes only untouched unsubmitted rows from last batch and skips changed recipes', () => {
  const { p, c } = fixture()
  p.results = {}
  c.run = freezeRun(c, tasks(c))
  const started = beginAttempt(c, p.id, 'main', 'new')
  started.items[0].sceneBrief = 'changed'
  validateCommerce(started)
  assert.deepEqual(
    remaining(started).map((t) => t.k),
    ['wear'],
  )
})
test('Legacy approval and new approval survive channel changes, files require independent checks', () => {
  const { p, c } = fixture()
  const r = p.results.main
  r.state = 'approved'
  r.reviewKey = JSON.stringify([...JSON.parse(reviewKey(c, p, 'main')), []])
  const first = pendingSpecs(c, [tasks(c)[0]])[0]
  r.checks = [{ signature: JSON.stringify(first.spec) }]
  c.platforms.push('shopify')
  assert.equal(tasks(c)[0].state, 'approved')
  assert.deepEqual(
    pendingSpecs(c, [tasks(c)[0]]).map((t) => t.spec.platform),
    ['shopify'],
  )
  p.color = 'blue'
  assert.equal(tasks(c)[0].state, 'stale')
})
test('Delivery: only unchanged artifacts are omitted in a delta. Returned files can be delivered again', () => {
  const f = { path: 'a', hash: 'f'.repeat(64), attempt: 'run', role: '副图', check: 'confirm', bytes: 4000 }
  const d = {
    number: 1,
    delta: false,
    revision: 1,
    status: 'exported',
    events: [{ status: 'exported', at: 'date' }],
    files: [f],
    omitted: [],
  }
  assert(validateDeliveries([d]))
  assert(!validateDeliveries([{ ...d, status: 'accepted' }]))
  assert.throws(() => advanceDelivery(d, 'accepted'))
  assert(matchesDelivery(baseline([d]).get('a'), f))
  assert(!matchesDelivery(f, { ...f, attempt: 'new' }))
  const returned = advanceDelivery(advanceDelivery(d, 'sent'), 'returned')
  assert(validateDeliveries([returned]))
  assert(!baseline([returned]).has('a'))
  assert.equal(d.events.length, 1)
})
import { plans, planPatch } from '../web/shared/commerce-plans.mjs'
test('Industry plans pin a real detail requirement and exclude inapplicable shots in mixed catalogs', () => {
  for (const [id, plan] of Object.entries(plans)) {
    const { p, c } = fixture()
    Object.assign(c, planPatch(id))
    p.category = plan.category
    p.results = {}
    validateCommerce(c)
    assert.ok(c.kinds.includes(plan.sample))
    if (plan.kinds.includes('detail')) {
      assert.equal(tasks(c).find((t) => t.k === 'detail').issue, '')
      p.detailBlend = 'local'
      assert.match(tasks(c).find((t) => t.k === 'detail').issue, /细节/)
    } else assert.deepEqual(plan.kinds, ['main', 'still', 'wear'])
    const rows = tasks({ ...c, kinds: ['wear', 'sole', 'main'] })
    assert.equal(rows.length, plan.category === 'goods' ? 1 : plan.category === 'apparel' ? 2 : 3)
  }
})
import { reviewChanges, commerceOverview } from '../desktop/lib/commerce-approval.mjs'
import { DatabaseSync } from 'node:sqlite'
test('Shared review is role-bound, independent of order position, and seals the approved assets', () => {
  const { c } = fixture(),
    approved = structuredClone(c)
  const creator = { role: 'creator' },
    manager = { role: 'admin' }
  const product = approved.items[0]
  Object.assign(product.results.main, { state: 'approved', reviewKey: reviewKey(c, product, 'main') })
  assert.throws(() => reviewChanges(c, approved, creator), { status: 403 })
  assert.throws(() => reviewChanges(approved, approved, { ...creator, sharing: true }), { status: 403 })
  assert.deepEqual(reviewChanges(c, approved, manager), [{ type: 'approved', attempt: 'main' }])
  assert.deepEqual(reviewChanges(approved, switchOrder(approved, null, 'B'), creator), [])
  assert.throws(() => reviewChanges(approved, c, creator), { status: 403 })
  for (const change of [
    (p) => (p.photos[0].src = 'blob://w/changed.png'),
    (p) => (p.results.main.src = 'blob://w/new.png'),
    (p) => (p.results.main.attempt = 'new'),
  ]) {
    const next = structuredClone(approved)
    change(next.items[0])
    assert.throws(() => reviewChanges(approved, next, creator), { status: 403 })
  }
  const delivery = {
    number: 1,
    events: [{ status: 'exported', at: 't' }],
    status: 'exported',
    files: [{ hash: 'example' }],
  }
  const book = { ...approved, deliveries: [delivery] }
  assert.throws(() => reviewChanges(approved, book, creator), { status: 403 })
  assert.throws(() => reviewChanges(book, approved, manager), { status: 403 })
  assert.throws(() => reviewChanges(book, { ...approved, deliveries: [{ ...delivery, files: [] }] }, manager), {
    status: 403,
  })
  assert.equal(
    reviewChanges(book, { ...book, deliveries: [advanceDelivery(delivery, 'sent')] }, manager)[0].type,
    'sent',
  )
})
test('Ops reports recent counts without customer records', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(
      `CREATE TABLE telemetry_business_events(event_name TEXT,created_at TEXT,actor_id TEXT);INSERT INTO telemetry_business_events VALUES('commerce_approved','2026-12-27T12:00:00Z','example'),('commerce_batch','2026-12-10T12:00:00Z','example'),('other','2026-12-27T12:00:00Z','example')`,
    )
    assert.deepEqual(commerceOverview(db, Date.parse('2026-12-28')).counts, { commerce_approved: 1 })
  } finally {
    db.close()
  }
})
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStudioDatabases } from '../desktop/lib/db-core.mjs'
import { createAuthRbacController } from '../desktop/lib/auth-rbac.mjs'
import { sanitizeWorkspace } from '../web/shared/project-schema.mjs'

test('Shared workspace handoff persists exactly one decision and checks project revision and workspace', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'commerce-team-'))
  const db = createStudioDatabases(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const store = createAuthRbacController(db)
  const { c, p } = fixture()
  const input = { id: 'shared', workspace: { commerce: c }, visibility: 'workspace' }
  const member = { role: 'creator' }
  const log = []
  const reviewer = { role: 'admin', audit: (project, event) => log.push({ project, ...event }) }
  const saved = store.saveWebProject('maker', input, sanitizeWorkspace, 'team', member)
  input.revision = saved.revision
  Object.assign(p.results.main, { state: 'approved', reviewKey: reviewKey(c, p, 'main') })
  assert.throws(() => store.saveWebProject('maker', { ...input, role: 'owner' }, sanitizeWorkspace, 'team', member), {
    status: 403,
  })
  assert.throws(() => store.saveWebProject('reviewer', input, sanitizeWorkspace, 'other', reviewer), { status: 403 })
  assert.throws(() => store.loadWebProject('reviewer', input.id, 'other'), { status: 404 })
  const approved = store.saveWebProject('reviewer', input, sanitizeWorkspace, 'team', reviewer)
  assert.deepEqual(log, [{ project: input.id, type: 'approved', attempt: 'main' }])
  assert.throws(() => store.saveWebProject('maker', input, sanitizeWorkspace, 'team', member), { status: 409 })
  assert.throws(
    () =>
      store.mutateWebProject(
        'maker',
        { id: input.id, revision: approved.revision, action: 'set-visibility', visibility: 'private' },
        'team',
        member,
      ),
    { status: 403 },
  )
  assert.equal(
    store.loadWebProject('maker', input.id, 'team').workspace.commerce.items[0].results.main.state,
    'approved',
  )
})

test('A scoped full delivery supersedes only its selected SKUs, not the entire delta baseline', () => {
  const file = (sku, kind) => ({
    sku,
    path: `${sku}/${kind}`,
    hash: 'f'.repeat(64),
    attempt: 'run',
    role: '副图',
    check: 'confirm',
    bytes: 4000,
  })
  const d = {
    number: 1,
    delta: false,
    revision: 1,
    status: 'exported',
    events: [{ status: 'exported', at: 'date' }],
    files: [file('A', 'main'), file('A', 'still'), file('B', 'main')],
    omitted: [],
  }
  const next = {
    ...d,
    number: 2,
    skus: ['A'],
    files: [file('A', 'still')],
    omitted: [{ sku: 'A', kind: 'main', platform: 'Shopify', reason: '主图边框不是纯白' }],
  }
  assert.ok(validateDeliveries([d, next]))
  for (const patch of [
    { skus: [] },
    { skus: ['A', 'A'] },
    { skus: ['B'] },
    { files: [file('B', 'main')] },
    { omitted: [{ ...next.omitted[0], sku: 'B' }] },
  ])
    assert.ok(!validateDeliveries([d, { ...next, ...patch }]))
  const last = baseline([d, next])
  assert.ok(last.has('B/main'))
  assert.ok(!last.has('A/main'))
  assert.equal(last.get('A/still'), next.files[0])
  assert.ok(baseline([d, { ...next, delta: true }]).has('A/main'))
})
