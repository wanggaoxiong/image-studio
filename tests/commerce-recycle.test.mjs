import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyCommerce, newItem, tasks, validateCommerce } from '../web/shared/commerce.mjs'
import { freezeRun, orderId, switchOrder } from '../web/shared/commerce-orders.mjs'
import { manageCommerce, protectedEntries, retention } from '../web/shared/commerce-recycle.mjs'
import { recoverWorkspace } from '../web/shared/project-schema.mjs'
import { reviewChanges } from '../desktop/lib/commerce-approval.mjs'
import { attachmentRefs } from '../desktop/lib/project-files.mjs'
import { buildLibrary } from '../web/shared/asset-library.mjs'
import { createGenerationService } from '../desktop/lib/generation-service.mjs'
import { estimateGeneration, requestQuote } from '../web/src/generationReceipt.mjs'
import { resolveComparisonOptions } from '../web/shared/model-capabilities.mjs'
const admin = { role: 'admin' },
  member = { role: 'creator' }
const photoRef = { hash: 'a'.repeat(64), storage: 'project', bytes: 55 }
const zip = { ...photoRef, hash: 'b'.repeat(64) }
function fixture() {
  const items = ['A', 'B', 'C'].map((sku) => {
    const p = newItem(sku, [{ id: sku, src: `blob://w/${sku}.jpg`, name: sku, view: 'front', original: photoRef }])
    p.results.main = { src: `blob://w/${sku}.png`, state: 'approved', attempt: sku, recipe: 'test' }
    return p
  })
  const order = { ...emptyCommerce(), items }
  order.run = freezeRun(order, tasks(order))
  return order
}
function delivery(c, retain = true) {
  c.deliveries = [
    {
      number: 1,
      revision: 1,
      status: 'exported',
      events: [{ status: 'exported', at: '2026-12-29T08:00:00Z' }],
      delta: false,
      omitted: [],
      ...(retain && { archive: zip }),
      files: [
        {
          itemId: c.items[0].id,
          sku: 'A',
          kind: 'main',
          path: 'A.png',
          role: 'main',
          hash: 'c'.repeat(64),
          attempt: 'A',
          check: 'ok',
          bytes: 40,
        },
      ],
    },
  ]
  return c
}
const ids = (c) => c.recycle.map((e) => e.id)
function save(c, action, selected, options) {
  const next = recoverWorkspace({ commerce: manageCommerce(c, action, selected, options) }).commerce
  reviewChanges(c, next, admin)
  return next
}
test('clearing a failed retry exposes its prior image; restore preserves approval, receipts and older history', () => {
  const c = fixture(),
    p = c.items[0]
  p.results.main = {
    state: 'failed',
    attempt: 'retry',
    recipe: 'r',
    receipt: { chargedMicros: 16000 },
    previous: p.results.main,
    older: [{ state: 'review', recipe: 'r', attempt: 'first', src: 'blob://w/first.png' }],
  }
  const copy = structuredClone(c)
  const cleared = save(c, 'result', [p.id], { k: 'main' })
  assert.deepEqual(c, copy)
  assert.equal(cleared.items[0].results.main.attempt, 'A')
  assert.equal(cleared.items[0].results.main.previous.attempt, 'first')
  assert.equal(
    cleared.run.rows.some((r) => r.id === p.id && r.k === 'main'),
    false,
  )
  assert.deepEqual(save(cleared, 'restore', ids(cleared)).items, c.items)
  const removed = save(cleared, 'result', [p.id], { k: 'main' })
  assert.equal(removed.items[0].results.main.attempt, 'first')
  assert.deepEqual(save(removed, 'restore', ids(removed)).items, c.items)
  assert.throws(() => reviewChanges(cleared, removed, member), { status: 403 })
  const altered = structuredClone(removed)
  altered.recycle[0].data.src = 'blob://w/change.png'
  assert.throws(() => reviewChanges(cleared, altered, admin), { status: 403 })
  assert.throws(() => reviewChanges(removed, altered, admin), { status: 403 })
})
test('slot removal changes only one SKU; switching orders keeps project bin and restores inheritance without overwriting new work', () => {
  const c = fixture(),
    p = c.items[0]
  const moved = save(c, 'slot', [p.id], { k: 'main' })
  assert.equal(tasks(moved).length, 8)
  assert.equal(moved.items[1].results.main.attempt, 'B')
  const other = switchOrder(moved, null, 'other')
  assert.ok(!other.orders[0].recycle)
  const restored = save(other, 'restore', ids(other))
  assert.deepEqual(restored.orders[0].items, c.items)
  const occupied = structuredClone(moved)
  occupied.items[0].results.main = p.results.main
  assert.throws(() => manageCommerce(occupied, 'restore', ids(occupied)), /覆盖/)
  assert.throws(() => manageCommerce({ ...c, kinds: ['main'] }, 'slot', [p.id], { k: 'main' }), /至少/)
  const empty = save(c, 'slot', [p.id], { k: 'alpha' })
  assert.deepEqual(save(empty, 'restore', ids(empty)).items, c.items)
})
test('batch SKU archive, deletion and restore are atomic; pending work and duplicate SKU block changes', () => {
  const c = fixture(),
    [a, b, d] = c.items
  const archived = save(c, 'archive', [a.id, d.id])
  assert.deepEqual(archived.items, [b])
  assert.deepEqual(save(archived, 'restore', ids(archived)).items, c.items)
  const moved = save(archived, 'unarchive-delete', ids(archived))
  assert.equal(
    moved.recycle.every((e) => e.type === 'item'),
    true,
  )
  const conflict = structuredClone(moved)
  conflict.items[0].sku = 'c'
  assert.throws(() => manageCommerce(conflict, 'restore', ids(conflict)), /同名/)
  assert.equal(conflict.items.length, 1)
  for (const state of ['running', 'uncertain']) {
    const pending = structuredClone(c)
    pending.items[1].results.main = { state, attempt: 'busy', recipe: 'r' }
    assert.throws(() => manageCommerce(pending, 'item', [a.id, b.id]), /在途|同步/)
    assert.throws(() => manageCommerce(pending, 'order', ['original']), /在途|同步/)
    assert.equal(pending.items.length, 3)
  }
})
test('whole orders leave active views but keep ZIPs, file authorization and immutable delivery books even after purge', () => {
  const c = switchOrder(delivery(fixture()), null, 'other')
  const moved = save(c, 'order', [orderId(c), 'original'])
  assert.equal(moved.items.length, 0)
  assert.deepEqual(attachmentRefs({ commerce: moved }), attachmentRefs({ commerce: c }))
  assert.equal(buildLibrary({ commerce: moved }).deliveries[0].detached, true)
  const restored = save(moved, 'restore', ids(moved))
  assert.equal(restored.orders.length, 1)
  assert.deepEqual(restored.orders[0].deliveries, c.orders[0].deliveries)
  const renamed = save({ ...moved, orderName: '用户已修改' }, 'restore', ids(moved))
  assert.equal(renamed.orders.length, 2)
  assert.equal(renamed.orders[1].orderName, '用户已修改')
  const gone = save(moved, 'purge', ids(moved))
  const refs = attachmentRefs({ commerce: gone })
  assert.deepEqual([...refs.values()], [zip])
  assert.deepEqual(buildLibrary({ commerce: gone }).deliveries[0].record, c.orders[0].deliveries[0])
  assert.throws(() => reviewChanges(gone, { ...gone, deliveryHistory: [] }, admin), { status: 403 })
  assert.throws(() => reviewChanges(moved, gone, member), { status: 403 })
})
test('no ZIP: protects delivered masters from expiry, manual purge and direct removal', () => {
  const c = delivery(fixture(), false)
  const moved = save(c, 'item', [c.items[0].id], { now: 0 })
  assert.equal(protectedEntries(moved).size, 1)
  assert.throws(() => manageCommerce(moved, 'purge', ids(moved)), /交付母图/)
  assert.throws(() => reviewChanges(moved, { ...moved, recycle: [] }, admin), { status: 403 })
  const archived = save(moved, 'archive', [c.items[1].id], { now: retention })
  assert.equal(archived.recycle.length, 2)
  assert.deepEqual(save(archived, 'restore', ids(archived)).items, c.items)
})
test('expiry is lazy, protects archive and dependencies, blocks malformed or nested snapshots', () => {
  const c = fixture(),
    [a, b, d] = c.items
  const archived = save(c, 'archive', [a.id], { now: 0 })
  const trashed = save(archived, 'item', [b.id], { now: 1 })
  const atLimit = save(trashed, 'slot', [d.id], { k: 'main', now: retention + 1 })
  assert.deepEqual(
    atLimit.recycle.map((e) => e.type),
    ['slot', 'archive'],
  )
  const moved = save(atLimit, 'order', ['original'], { now: retention + 2 })
  assert.throws(() => manageCommerce(moved, 'purge', [moved.recycle[0].id]), /下级/)
  assert.throws(() => validateCommerce({ ...moved, recycle: [...moved.recycle, moved.recycle[0]] }))
  const nested = structuredClone(moved)
  nested.recycle[0].data.recycle = []
  assert.throws(() => validateCommerce(nested))
  const corrupt = structuredClone(moved)
  corrupt.recycle[1].data.src = 'invalid'
  assert.throws(() => validateCommerce(corrupt))
})

test('arena unit prices, per-slot ceilings and combined preflight agree with server and enforce changed rates', () => {
  const overrides = { 'gpt-image-2.6-flare': 70000, 'gpt-image-2.5-flare': 60000 }
  const service = createGenerationService({
    isSaasMode: true,
    studioDb: {
      getSystemSettings: () => ({ platformRetailMultiplier: 1.25, creditRateOverrides: overrides, ratesRevision: 2 }),
      listCustomModels: () => [],
    },
  })
  const pricing = { ...service.computePricingMatrix(), billingSource: 'platform' }
  const requests = Object.keys(overrides).map((model) => ({
    model,
    n: 1,
    ...resolveComparisonOptions(model, { quality: 'high', size: '1024x1024' }),
  }))
  const estimate = estimateGeneration(pricing, requests)
  const contexts = requests.map((r) => ({
    billingSource: 'platform',
    effectiveConfig: { model: r.model },
    payload: { ...r, ...requestQuote(pricing, r) },
  }))
  const body = { expectedMaxTotalMicros: estimate.max, expectedRatesRevision: pricing.ratesRevision }
  const plans = service.prepareComparison(contexts, body)
  assert.deepEqual(
    plans.map((p) => p.reservedMicros),
    [126000, 108000],
  )
  assert.equal(estimate.max, 234000)
  assert.equal(estimateGeneration({ ...pricing, billingSource: 'byok' }, requests).max, 0)
  overrides['gpt-image-2.5-flare'] += 10000
  assert.throws(() => service.prepareComparison(contexts, body), { code: 'RATES_UPDATED' })
})
