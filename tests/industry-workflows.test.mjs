import test from 'node:test'
import assert from 'node:assert/strict'
import { recoverWorkspace, sanitizeWorkspace } from '../web/shared/project-schema.mjs'
import {
  currentJob,
  saveCommercePreset,
  startCommerceOrder,
  workflowAccess,
  workflows,
} from '../web/shared/industry-workflows.mjs'
import {
  cleanRules,
  defaultRules,
  deliverySpecs,
  emptyCommerce,
  newItem,
  recipe,
  reviewKey,
} from '../web/shared/commerce.mjs'
import { mainVisualChecks } from '../web/shared/commerce-delivery.mjs'
import { switchOrder } from '../web/shared/commerce-orders.mjs'
import { plans } from '../web/shared/commerce-plans.mjs'
import { productPolicy } from '../desktop/lib/product-policy.mjs'

const photo = { id: 'ref', name: 'side.png', src: 'data:image/png;base64,AAAA', view: 'side' }

test('Industry registry / only installed presets can start a distinct work order', () => {
  const commerce = workflows.find((w) => w.id === 'commerce')
  assert.deepEqual(
    commerce.presets.map((p) => p.id),
    Object.keys(plans),
  )
  assert.deepEqual(
    workflows.filter((w) => w.stage === 'active').map((w) => w.id),
    ['commerce', 'menu', 'property'],
  )
  for (const w of workflows.filter((w) => w.id !== 'commerce' && w.presets)) {
    for (const p of w.presets) assert.throws(() => startCommerceOrder(null, [], p.id, '其他行业'), /不可用/)
  }
  const c = startCommerceOrder(null, [], 'shoes-core-v1', '旧订单', photo)
  assert.equal(c.items[0].category, 'shoes')
  assert.equal(currentJob(c).total, 3)
  c.archived = true
  c.platforms = ['shopify']
  const next = startCommerceOrder(c, [], 'apparel-v1', '新订单')
  assert.deepEqual(next.items, [])
  assert.equal(next.archived, undefined)
  assert.deepEqual(next.platforms, ['shopify'])
  assert.deepEqual(next.orders, [c])
  assert.equal(switchOrder(next, 'original').items[0].photos[0], photo)
  let full = next
  for (let i = 0; i < 8; i++) full = startCommerceOrder(full, [], 'goods-v1', '家居')
  full = startCommerceOrder(full, [], 'goods-v1', '第十份活跃作业')
  assert.equal(full.orders.length, 10) // archived first order does not consume an active slot
  assert.throws(() => startCommerceOrder(full, [], 'goods-v1', '家居'), /10 单/)
})

test('Industry registry / project templates round-trip settings, not source material or decisions', () => {
  const c = startCommerceOrder(null, [], 'shoes-v1', '旧订单', photo)
  c.kinds = ['still', 'main']
  c.platforms = ['amazon']
  c.style = '早晨户外'
  const list = saveCommercePreset([], c, ' 春季 ')
  const ws = recoverWorkspace({ commerce: c, workflowPresets: list })
  const [saved] = ws.workflowPresets
  assert.equal(saved.name, '春季')
  assert.equal(JSON.stringify(saved).includes(photo.src), false)
  assert.throws(() => saveCommercePreset(list, c, '春季'), /同名/)
  c.kinds.push('wear')
  const next = startCommerceOrder(c, ws.workflowPresets, saved.id, '新订单')
  assert.deepEqual(next.kinds, ['still', 'main'])
  assert.deepEqual(next.platforms, ['amazon'])
  assert.equal(next.style, c.style)
  assert.equal(next.scheme, c.scheme)
  assert.equal(next.items.length, 0)
  assert.throws(() => startCommerceOrder(c, [], saved.id, '新订单'), /不可用/)
  for (const patch of [
    { workflow: 'menu' },
    { scheme: 'constructor' },
    { platforms: [] },
    { kinds: ['main', 'main'] },
    { results: {} },
    { style: 'A'.repeat(241) },
  ]) {
    assert.throws(() => sanitizeWorkspace({ workflowPresets: [{ ...saved, ...patch }] }), /方案无效/)
  }
  assert.throws(() => sanitizeWorkspace({ workflowPresets: [saved, saved] }), /方案无效/)
  assert.equal(sanitizeWorkspace({ commerce: c }).workflowPresets, undefined)
})

test('Industry registry / resume uses first actionable task, not stale results or list position', () => {
  const c = { ...emptyCommerce(), kinds: ['main'], items: ['A', 'B', 'C'].map((s) => newItem(s, [photo], 'shoes')) }
  for (const p of c.items)
    p.results.main = {
      attempt: 'test',
      processing: 'edit',
      state: 'review',
      src: photo.src,
      recipe: recipe(p, 'main', c.style),
    }
  const [a, b, d] = c.items
  Object.assign(a.results.main, { state: 'approved', verified: true, reviewKey: reviewKey(c, a, 'main') })
  b.results.main.recipe = 'outdated'
  const job = currentJob(c)
  assert.equal(job.pending, 1)
  assert.equal(job.approved, 1)
  assert.equal(job.next.id, d.id)
  assert.equal(currentJob({ ...c, archived: true }).next, null)
  assert.equal(currentJob(undefined), null)
})

test('Industry registry / preserve server tier and shared-project approval gates', () => {
  for (const planTier of ['seed', 'pro', 'team', 'enterprise']) {
    const product = productPolicy({
      mode: 'saas',
      auth: { user: {}, activeWorkspace: { id: 'w', status: 'active', planTier, memberRole: 'creator' } },
    })
    assert.equal(workflowAccess(product, false, { shared: true, manager: false }).reviewer, false)
    assert.equal(workflowAccess(product, false).batch, true)
    assert.equal(workflowAccess(product, true).batch, false)
  }
  assert.equal(workflowAccess(productPolicy({ mode: 'desktop' }), false).batch, false)
})

test('Delivery / near-white border and subject estimates are advisory unless explicitly strict', () => {
  const data = new Uint8ClampedArray(100 * 100 * 4).fill(255)
  for (let y = 5; y < 95; y++) for (let x = 35; x < 65; x++) data[(y * 100 + x) * 4] = 0
  assert.deepEqual(mainVisualChecks(data, 100, 100), [])
  data[0] = 252
  assert.match(mainVisualChecks(data, 100, 100)[0], /1 个非纯白像素.*252\/255/)
  data.fill(255)
  assert.match(mainVisualChecks(data, 100, 100)[0], /85%/)
  const defaults = defaultRules()
  const p = newItem('A', [photo])
  const spec = (rules, k = 'main') => deliverySpecs(p, k, ['amazon'], rules)[0]
  assert.equal(spec(defaults).strictVisual, undefined)
  defaults.targets.amazon.strictVisual = true
  assert.equal(spec(cleanRules(defaults)).strictVisual, true)
  assert.equal(spec(cleanRules(defaults), 'detail').strictVisual, undefined)
  defaults.targets.amazon.strictVisual = 'true'
  assert.throws(() => cleanRules(defaults))
})
