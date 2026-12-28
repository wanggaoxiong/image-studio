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
    assert.match(tasks(c).find((t) => t.k === 'detail').issue, /细节/)
    const rows = tasks({ ...c, kinds: ['wear', 'sole', 'main'] })
    assert.equal(rows.length, plan.category === 'goods' ? 1 : plan.category === 'apparel' ? 2 : 3)
  }
})
