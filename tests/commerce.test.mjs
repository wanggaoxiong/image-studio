import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  groupViews,
  newItem,
  emptyCommerce,
  tasks,
  beginAttempt,
  reviewKey,
  recipe,
  approved,
  skuProblem,
  deliverySpecs,
  cleanRules,
  defaultRules,
} from '../web/shared/commerce.mjs'
import { removeBackdrop } from '../web/shared/commerce-mask.mjs'
import { sanitizeWorkspace, recoverWorkspace } from '../web/shared/project-schema.mjs'
import { checkGeneration } from '../desktop/lib/product-policy.mjs'
import { createProjectStore } from '../desktop/project-store.cjs'

const src =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAOU/wOQAAAABJRU5ErkJggg=='
function scenario() {
  const p = newItem('TEST-01', [{ id: 'front', view: 'front', name: 'shoe.png', src }], 'shoes')
  delete p.mainBlend // Legacy local white master
  const c = { ...emptyCommerce(), items: [p], rules: defaultRules() }
  p.results.main = {
    state: 'approved',
    attempt: 'sample',
    recipe: recipe(p, 'main', c.style),
    src,
    reviewKey: reviewKey(c, p, 'main'),
  }
  return { c, p }
}

test('Commerce / local connected mask retains isolated white details and ignores existing transparent padding', () => {
  const pixels = new Uint8ClampedArray(9 * 9 * 4).fill(255)
  for (let y = 2; y <= 6; y++) for (let x = 2; x <= 6; x++) if (x !== 4 || y !== 4) pixels[4 * (y * 9 + x)] = 0
  assert.equal(removeBackdrop(pixels, 9, 9, 15), 'edge')
  assert.equal(pixels[3], 0)
  assert.equal(pixels[40 * 4 + 3], 255)
  assert.equal(removeBackdrop(pixels, 9, 9, 15), 'alpha')
  assert.throws(() => removeBackdrop(new Uint8Array(400).fill(255), 10, 10, 25))
  const bad = new Uint8Array(400).fill(255)
  bad[0] = 0
  assert.throws(() => removeBackdrop(bad, 10, 10, 25))
})
test('Commerce / rule change invalidates channel checks but not product approval, scene style never invalidates a plain main shot', () => {
  const { c, p } = scenario()
  c.style = 'new scene'
  assert.ok(approved(c, p, 'main'))
  c.rules.targets.amazon.edge = 1600
  assert.equal(tasks(c)[0].state, 'approved')
  assert.ok(approved(c, p, 'main'))
  assert.equal(p.results.main.src, src)
  p.tolerance++
  assert.equal(tasks(c)[0].state, 'stale')
  assert.equal(deliverySpecs(p, 'alpha', c.platforms).length, 1)
  assert.equal(deliverySpecs({ ...p, category: 'apparel' }, 'main', ['amazon'])[0].role, '副图')
})
test('Commerce / reject invalid recipes, non-local images, malformed SKU and conflicting file names', () => {
  for (const mutate of [
    (c) => c.platforms.push('amazon'),
    (c) => (c.kinds = ['not-a-shot']),
    (c) => (c.items[0].photos[0].src = 'https://example.invalid/x.jpg'),
    (c) => (c.items[0].photos = []),
    (c) => (c.items[0].results.main.src = ''),
    (c) => c.items[0].photos.push(c.items[0].photos[0]),
    (c) => (c.items[0].results.main.model = {}),
    (c) => (c.items[0].results.main.previous = { ...c.items[0].results.main, notes: {} }),
    (c) => (c.version = 2),
  ]) {
    const { c } = scenario()
    mutate(c)
    assert.throws(() => sanitizeWorkspace({ commerce: c }))
  }
  const { p } = scenario()
  for (const sku of ['../x', 'a/b', 'NUL', 'con.01', 'abc.', '']) assert.ok(skuProblem([], { ...p, sku }))
  assert.ok(skuProblem([p], { ...p, id: 'two', sku: 'test-01' }))
})
test('Commerce / only bounded vendor settings; no arbitrary rendering options', () => {
  const rules = defaultRules()
  rules.targets.amazon.script = 'extra'
  assert.deepEqual(cleanRules(rules), defaultRules())
  for (const changes of [{ edge: 20000 }, { limit: 10 }, { edge: 1030.1 }, { note: 'x'.repeat(121) }]) {
    const next = defaultRules()
    Object.assign(next.targets.amazon, changes)
    assert.throws(() => cleanRules(next))
  }
})
test('Commerce / interrupted AI must reconcile original attempt; local failures retain old approved result', () => {
  const { c, p } = scenario()
  let workspace = beginAttempt(c, p.id, 'main', 'local-2')
  workspace = beginAttempt(workspace, p.id, 'scene', 'scene-1')
  const restored = recoverWorkspace({ commerce: workspace }).commerce
  const { main, scene } = restored.items[0].results
  assert.equal(main.state, 'failed')
  assert.equal(main.previous.state, 'approved')
  assert.equal(main.previous.src, src)
  assert.equal(scene.state, 'uncertain')
  assert.equal(scene.attempt, 'scene-1')
  assert.throws(() => beginAttempt(restored, p.id, 'scene', 'second'))
  assert.equal(workspace.items[0].results.main.state, 'running')
})
test('Commerce / individual requests in an automated batch obey server plan', () => {
  assert.throws(() => checkGeneration({ batch: false }, { commerceBatch: true, n: 1 }, '/api/jobs'), { status: 403 })
  checkGeneration({ batch: false }, { commerceBatch: false, n: 1 }, '/api/jobs')
  checkGeneration({ batch: true }, { commerceBatch: true, n: 1 }, '/api/jobs')
})
test('Commerce / local project round trip and catalog counts', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'commerce-store-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const store = createProjectStore(dir),
    { c } = scenario()
  const project = await store.save({ id: crypto.randomUUID(), revision: 0, name: '商品', workspace: { commerce: c } })
  assert.equal(project.assetCount, 1)
  assert.equal(project.resultCount, 1)
  const loaded = await store.load(project.id)
  assert.deepEqual(loaded.workspace.commerce, c)
})

test('Commerce / grouped import sorts front first and never merges colour SKUs or duplicate angles', () => {
  const photos = ['A-Red__side.jpg', 'A-Blue__front.jpg', 'A-Red__front.jpg'].map((name, i) => ({
    name,
    id: String(i),
    src,
  }))
  const rows = groupViews(photos, [], 'shoes')
  assert.equal(rows.length, 2)
  assert.deepEqual(
    rows[0].photos.map((f) => f.view),
    ['front', 'side'],
  )
  assert.throws(() => groupViews([...photos, photos[0]], [], 'shoes'))
  assert.throws(() => groupViews(photos, rows, 'shoes'))
  assert.throws(() => groupViews([{ name: 'shoe.jpg' }], [], 'shoes'))
})
